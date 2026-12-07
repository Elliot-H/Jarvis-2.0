# OWNER'S SETUP: news after yesterday's close or premarket -> stock runs premarket -> BUY PREMARKET -> sell into the open run.
# All sampled stock-days 2024-26 (pm1 pops, pm2 random, pm3 every gap-up day; weighted back to all days). News: Massive (news.pkl)
# for 2024-26 plus Alpaca real-time feed (an2) for 2026. Buy at time T premarket (last price + 1.5% for wide premarket spreads).
# Sell: target / stop from entry, else at 10:30; 2% cost. Then a walk-forward model ranks the setups (premarket data up to T only).
import pandas as pd, numpy as np, pickle, lightgbm as lgb, sys
MB = pickle.load(open('pm1_arr.pkl', 'rb')); MB.update(pickle.load(open('pm2_arr.pkl', 'rb'))); MB.update(pickle.load(open('pm3_arr.pkl', 'rb')))
P = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']); P['pc'] = P.groupby('s').c.shift(1); P['g'] = P.o / P.pc
P['r5'] = P.groupby('s').c.shift(1) / P.groupby('s').c.shift(6) - 1
PC = {(s, d): (pc, r5) for s, d, pc, r5 in zip(P.s, P.d, P.pc, P.r5)}; GAP = set(zip(P.s[P.g >= 1.08], P.d[P.g >= 1.08])); del P
W = {}
for f in ('rk_pop_ctrl.pkl', 'rk_pop_items.pkl'):
    z = pd.read_pickle(f); W.update({(s, d): w for s, d, w in zip(z.s, z.d, z.w)})
for k in GAP: W[k] = 1.0
UU = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20', 'logdv']].sort_values(['s', 'd'])
UU[['r20', 'ldv']] = UU.groupby('s')[['range20', 'logdv']].shift(1); INFO = {(s, d): (r, l) for s, d, r, l in zip(UU.s, UU.d, UU.r20, UU.ldv)}; del UU
N = pd.concat([pd.read_pickle('news.pkl')[['s', 't', 'title']], pd.read_pickle('an2_news.pkl')[['s', 't', 'title']]])
N['u'] = N.t.astype('int64') // 10**9 if N.t.dtype != object else N.t.map(lambda x: x.value // 10**9)
NT = {s: np.sort(g.u.values) for s, g in N.groupby('s')}; del N
td = sorted({k.split('|')[1] for k in MB}); prevday = {d: td[i - 1] for i, d in enumerate(td) if i}
OFF = {}
def off(d):
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    return OFF[d]
rows = []
for key, b in MB.items():
    s, d = key.split('|'); x = PC.get((s, d)); w = W.get((s, d))
    if not x or not x[0] or x[0] <= 0 or w is None or d not in prevday: continue
    pc, r5 = x; a = b.astype(float); a[:, 0] += off(d); a = a[np.argsort(a[:, 0])]
    reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]
    if len(reg) < 5: continue
    day0 = int(pd.Timestamp(d, tz='America/New_York').value // 10**9); nt = NT.get(s, np.array([]))
    since = day0 - 8 * 3600   # yesterday 16:00 ET
    r20, ldv = INFO.get((s, d), (np.nan, np.nan)); v50 = np.expm1(ldv) / pc if ldv == ldv else np.nan
    for T in (420, 480, 540, 560):   # 7:00, 8:00, 9:00, 9:20 ET
        pre = a[(a[:, 0] >= 240) & (a[:, 0] < T)]
        if len(pre) < 3: continue
        ut = day0 + T * 60; k1 = np.searchsorted(nt, ut); k0 = np.searchsorted(nt, since); nn = k1 - k0
        lp = pre[-1, 4]; g = lp / pc - 1
        if nn < 1 or g < 0.10: continue          # setup: overnight/premarket news AND already up >= 10% premarket
        e = lp * 1.015
        after = a[(a[:, 0] >= T) & (a[:, 0] < 630)]             # T .. 10:30
        if not len(after): continue
        ex = {}
        for tg in (0.2, 0.5, 1.0):
            for st in (0.1, 0.2, 9):
                at = np.where(after[:, 2] >= e * (1 + tg))[0]; as_ = np.where(after[:, 3] <= e * (1 - st))[0]
                a_t = at[0] if len(at) else 10**6; a_s = as_[0] if len(as_) else 10**6
                ex[f'x{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**6 else after[-1, 4] / e - 1)
        pv = pre[:, 5].sum(); l30 = pre[pre[:, 0] >= T - 30]
        rows.append(dict(**ex, s=s, d=d, y=d[:4], w=w, T=T, peak=after[:, 2].max() / e - 1, at1030=after[-1, 4] / e - 1,
            g=g, prehi=pre[:, 2].max() / pc - 1, fade=lp / pre[:, 2].max() - 1, prevol=pv / v50 if v50 == v50 and v50 > 0 else np.nan,
            pdv=np.log1p(pv * lp), trades=pre[:, 6].sum(), l30v=l30[:, 5].sum() / max(pv, 1), l30r=(lp / l30[0, 1] - 1) if len(l30) else 0,
            firstmin=pre[0, 0], nn=nn, newsage=(ut - nt[k1 - 1]) / 60, px=pc, r20=r20, ldv=ldv, r5=r5))
X = pd.DataFrame(rows); X.to_pickle('rk_on_X.pkl')
EXS = [c for c in X.columns if c.startswith('x') and '_' in c]
A = lambda z, c: np.average(z[c], weights=z.w)
print('setups (news + up >= 10% premarket):', len(X))
for (T, y), z in X.groupby(['T', 'y']):
    best = max(((e, A(z, e) * 100 - 2) for e in EXS), key=lambda kv: kv[1])
    print(f'{T//60}:{T%60:02d} {y} n={len(z):4d} ({z.w.sum()/12:4.0f}/mo) | ran +50% by 10:30 {np.average(z.peak >= .5, weights=z.w)*100:4.1f}%  +100% {np.average(z.peak >= 1, weights=z.w)*100:4.1f}% '
          f'| sell 10:30 {A(z, "at1030")*100-2:+5.1f}% | best exit {best[0]} {best[1]:+5.1f}%')
FE = ['T', 'g', 'prehi', 'fade', 'prevol', 'pdv', 'trades', 'l30v', 'l30r', 'firstmin', 'nn', 'newsage', 'px', 'r20', 'ldv', 'r5']
X['lab'] = (X.peak >= 0.5).astype(float)
for ty in ('2025', '2026'):
    tr = X[X.y < ty]; te = X[X.y == ty].copy(); sc = 0
    for sd in (1, 2, 3):
        m = lgb.train(dict(objective='binary', learning_rate=.03, num_leaves=15, min_child_samples=30, feature_fraction=.8, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1), lgb.Dataset(tr[FE], tr.lab, weight=tr.w), 300)
        sc = sc + m.predict(te[FE]) / 3
    te['sc'] = sc; te = te.sort_values('sc', ascending=False).drop_duplicates(['s', 'd'])   # one buy per stock-day (earliest best time)
    for n_mo in (2, 4, 8, 15):
        Tt = te.head(n_mo * 12)
        r = {e: np.average(Tt[e], weights=Tt.w) * 100 - 2 for e in EXS}; best = max(r.items(), key=lambda kv: kv[1])
        print(f'MODEL {ty} best {n_mo:2d}/mo: ran +50% {np.average(Tt.lab, weights=Tt.w)*100:4.1f}% | sell 10:30 {np.average(Tt.at1030, weights=Tt.w)*100-2:+5.1f}% '
              f'| best exit {best[0]} {best[1]:+5.1f}% | w/o best trade {np.sort(Tt[best[0]].values)[:-1].mean()*100-2:+5.1f}%')
    print('top features', pd.Series(m.feature_importance('gain'), FE).sort_values(ascending=False).head(6).round().to_dict())
