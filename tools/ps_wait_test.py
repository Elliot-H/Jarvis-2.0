# Perfect Storm buy-back wait test (Owner 2026-12-23: CD hit +25% in 2 days, re-alerted, blocked by the 30-day no-buy-back rule).
# 1) labels: mult = max high over the next 60 trading days / next open (big3 target = mult >= 3), from the bars in U.
# 2) walk-forward: for test year Y, train 3 big3 models (rocket_train.py settings) on labelled rows before Y (60-day embargo), score Y.
# 3) alerts = score >= the 99.92% quantile of the previous 60 trading days' scores (the live 'buy' rule).
# 4) simulate the live plan: $3,000, 25% of the book per slice, <= 4 buys/week, <= 4 open, add-on-repeat (max 2 slices),
#    sell at +25% (or the open if it gaps above), 4% round-trip cost, 250-day limit, no stop; buy-back wait W days after a sale.
import pandas as pd, numpy as np, lightgbm as lgb, json, sys
U = pd.read_pickle('/home/claude/ps/U.pkl')
COLS = json.load(open('/home/claude/jarvis-2.0/tools/rocket_model_cols.json'))
U = U.sort_values(['s', 'd']).reset_index(drop=True)
# price paths from the full bar table the dump carries (o,h,l,c per stock-day in U are enough: U holds every universe day)
B = pd.read_pickle('/home/claude/ps/bars.pkl')  # s,d,o,h,l,c for all stocks/days
B = B.sort_values(['s', 'd']).reset_index(drop=True)
idx = {}
for s, g in B.groupby('s', sort=False): idx[s] = (g.d.values, g[['o', 'h', 'l', 'c']].values.astype('float64'))
def label(s, d):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i + 60]
    if len(P) < 60: return np.nan
    o = P[0, 0]; r = P[1:, 0] / P[:-1, 3]
    if (r > 2.5).any() or (r < 0.4).any(): return np.nan   # split-like jump: no clean label
    return P[:, 1].max() / o
U['mult'] = [label(s, d) for s, d in zip(U.s.values, U.d.values)]
print('labelled', int(U.mult.notna().sum()), 'of', len(U), flush=True)
days = np.array(sorted(U.d.unique()))
SC = []
for Y in ('2024', '2025', '2026'):
    start = days[np.searchsorted(days, f'{Y}-01-01')]; cut = days[max(0, np.searchsorted(days, start) - 60)]
    TR = U[(U.d < cut) & U.mult.notna()]; TE = U[(U.d >= start) & (U.d < f'{int(Y) + 1}-01-01')]
    X = TR[COLS].values.astype('float32'); y = (TR.mult >= 3).astype(float).values; p = np.zeros(len(TE))
    for sd in (1, 2, 3):
        prm = dict(objective='binary', learning_rate=.03, num_leaves=31, min_child_samples=500, feature_fraction=.7, bagging_fraction=.7, bagging_freq=1, seed=sd, verbose=-1, num_threads=2)
        p += lgb.train(prm, lgb.Dataset(X, y), 400).predict(TE[COLS].values.astype('float32'))
    SC.append(TE[['s', 'd', 'c']].assign(score=p / 3)); print(Y, 'scored', len(TE), 'trained on', len(TR), flush=True)
S = pd.concat(SC).sort_values(['d', 'score'], ascending=[True, False])
# causal threshold: 99.92% quantile of scores over the previous 60 trading days
sd_ = np.array(sorted(S.d.unique())); thr = {}
for k, d in enumerate(sd_):
    if k < 60: continue
    w = S[S.d.isin(sd_[k - 60:k])].score.values; thr[d] = np.quantile(w, .9992)
S['thr'] = S.d.map(thr); AL = S[S.score >= S.thr].copy()
AL.to_pickle('/home/claude/ps/alerts.pkl'); print('alerts', len(AL), AL.groupby(AL.d.str[:4]).size().to_dict(), flush=True)
def sim(year, W, tgt=.25, cost=.04, frac=.25):
    Z = AL[AL.d.str[:4] == year]; cash = 3000.; pos = []; wk = {}; last_sale = {}; n = w = 0; rebuys = []
    for s_, d in zip(Z.s, Z.d):
        keep = []
        for p in pos:
            if p['xd'] <= d:
                cash += p['v'] * (1 + p['r']); n += 1; w += p['r'] > 0
                if p['hit']: last_sale[p['s']] = p['xd']
                if p['rb']: rebuys.append(p['r'])
            else: keep.append(p)
        pos = keep; eq = cash + sum(p['v'] for p in pos)
        k_ = pd.Timestamp(d).isocalendar()[:2]
        if wk.get(k_, 0) >= 4 or len(pos) >= 4: continue
        held = [p for p in pos if p['s'] == s_]
        if len(held) >= 2: continue
        rb = False
        if not held and s_ in last_sale:
            D, _ = idx[s_]; gap = np.searchsorted(D, d) - np.searchsorted(D, last_sale[s_])
            if gap < W: continue
            rb = gap < 30
        D, A = idx[s_]; i = np.searchsorted(D, d, side='right'); P = A[i:i + 250]
        if len(P) < 2: continue
        v = min(frac * eq, cash)
        if v < 50: continue
        e = P[0, 0]; kk = np.where(P[:, 1] >= e * (1 + tgt))[0]
        if len(kk): j = kk[0]; r = (max(tgt, P[j, 0] / e - 1) if j else tgt) - cost; hit = True
        else: j = len(P) - 1; r = P[-1, 3] / e - 1 - cost; hit = False
        cash -= v; wk[k_] = wk.get(k_, 0) + 1
        pos.append(dict(s=s_, v=v, r=r, xd=D[min(i + j, len(D) - 1)], hit=hit, rb=rb))
    for p in pos: cash += p['v'] * (1 + p['r']); n += 1; w += p['r'] > 0; (rebuys.append(p['r']) if p['rb'] else None)
    return cash, n, w, rebuys
for W in (0, 5, 10, 20, 30):
    out = []
    for Y in ('2024', '2025'):
        c, n, w, rb = sim(Y, W); out.append((c, n, w, rb))
    allrb = sum([o[3] for o in out], [])
    print(f'wait {W:>2}d: ' + ' | '.join(f'{Y} ${o[0]:,.0f} ({o[2]}/{o[1]} won)' for Y, o in zip(('2024', '2025'), out)) +
          f' | avg ${np.mean([o[0] for o in out]):,.0f} | buy-backs {len(allrb)}, won {sum(x > 0 for x in allrb)}, avg {np.mean(allrb) * 100 if allrb else 0:+.1f}%', flush=True)
