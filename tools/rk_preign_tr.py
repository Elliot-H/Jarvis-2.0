# WHY #4: runs start premarket. Trigger = first PREMARKET minute (4:00-9:29 ET) the price is >= +10% over the prior close.
# Buy the next minute (+1.5% for premarket spreads). Exits: target/stop until 10:30, or sell at 10:30. Flags at that moment,
# single and stacked (chosen on 2024), blind 2025/2026; accuracy among FLAGGED = share with +50% more upside by 10:30.
import pandas as pd, numpy as np, pickle
MB = pickle.load(open('pm1_arr.pkl', 'rb')); MB.update(pickle.load(open('pm2_arr.pkl', 'rb'))); MB.update(pickle.load(open('pm3_arr.pkl', 'rb')))
P = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']); P['pc'] = P.groupby('s').c.shift(1); P['g'] = P.o / P.pc
PC = {(s, d): pc for s, d, pc in zip(P.s, P.d, P.pc)}; GAP = set(zip(P.s[P.g >= 1.08], P.d[P.g >= 1.08])); del P
W = {}
for f in ('rk_pop_ctrl.pkl', 'rk_pop_items.pkl'):
    z = pd.read_pickle(f); W.update({(s, d): w for s, d, w in zip(z.s, z.d, z.w)})
for k in GAP: W[k] = 1.0
UU = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20', 'logdv']].sort_values(['s', 'd'])
UU[['r20', 'ldv']] = UU.groupby('s')[['range20', 'logdv']].shift(1); INFO = {(s, d): (r, l) for s, d, r, l in zip(UU.s, UU.d, UU.r20, UU.ldv)}; del UU
N = pd.concat([pd.read_pickle('news.pkl')[['s', 't']], pd.read_pickle('an2_news.pkl')[['s', 't']]])
N['u'] = pd.to_datetime(N.t, utc=True).dt.as_unit('s').astype('int64'); NT = {s: np.sort(g.u.values) for s, g in N.groupby('s')}; del N
OFF = {}
rows = []
for key, b in MB.items():
    s, d = key.split('|'); pc = PC.get((s, d)); w = W.get((s, d))
    if not pc or pc <= 0 or w is None: continue
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    a = b.astype(float); a[:, 0] += OFF[d]; a = a[np.argsort(a[:, 0])]
    pre = a[(a[:, 0] >= 240) & (a[:, 0] < 570)]
    up = np.where(pre[:, 4] >= pc * 1.10)[0]
    if not len(up): continue
    i = up[0]; t = pre[i, 0]
    nxt = a[(a[:, 0] > t) & (a[:, 0] < 630)]
    if not len(nxt): continue
    e = nxt[0, 1] * 1.015; ex = {}
    for tg in (0.2, 0.5, 1.0):
        for st in (0.1, 0.2, 9):
            at = np.where(nxt[:, 2] >= e * (1 + tg))[0]; as_ = np.where(nxt[:, 3] <= e * (1 - st))[0]
            a_t = at[0] if len(at) else 10**6; a_s = as_[0] if len(as_) else 10**6
            ex[f'x{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**6 else nxt[-1, 4] / e - 1)
    full = a[(a[:, 0] > t) & (a[:, 0] < 960)]
    for tg in (0.05, 0.1, 0.15, 0.2, 0.3):      # small targets with tight stops, first touch wins (stop first if same minute), else 10:30
        for st in (0.03, 0.05, 0.07, 0.1, 0.15):
            at = np.where(nxt[:, 2] >= e * (1 + tg))[0]; as_ = np.where(nxt[:, 3] <= e * (1 - st))[0]
            a_t = at[0] if len(at) else 10**6; a_s = as_[0] if len(as_) else 10**6
            ex[f's{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**6 else nxt[-1, 4] / e - 1)
    for tg in (1.0, 2.0):          # hold to the 16:00 close for the 2x / 3x target (no stop, or a 25% / 40% stop)
        for st in (0.25, 0.4, 9):
            at = np.where(full[:, 2] >= e * (1 + tg))[0]; as_ = np.where(full[:, 3] <= e * (1 - st))[0]
            a_t = at[0] if len(at) else 10**6; a_s = as_[0] if len(as_) else 10**6
            ex[f'c{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**6 else full[-1, 4] / e - 1)
        ex[f'cpk{int(tg*100)}'] = full[:, 2].max() / e - 1
    for trl in (0.1, 0.15, 0.2, 0.3):   # trailing stop from the highest price since the buy, held up to the 16:00 close
        pk = np.maximum.accumulate(full[:, 2]); hs = np.where(full[:, 3] <= pk * (1 - trl))[0]
        ex[f'tr{int(trl*100)}'] = (pk[hs[0]] * (1 - trl) / e - 1) if len(hs) else full[-1, 4] / e - 1
    h = pre[:i + 1]; v = h[:, 5]; r20, ldv = INFO.get((s, d), (np.nan, np.nan)); v50 = np.expm1(ldv) / pc if ldv == ldv else np.nan
    ut = int(pd.Timestamp(d, tz='America/New_York').value // 10**9) + int(t) * 60; nt = NT.get(s, np.array([])); k = np.searchsorted(nt, ut)
    rows.append(dict(**ex, s=s, d=d, y=d[:4], w=w, tmin=t, peak=nxt[:, 2].max() / e - 1, cut=pre[i, 4] / pc - 1,
        vol=v.sum() / v50 if v50 == v50 and v50 > 0 else np.nan, v5=v[-5:].sum() / max(v.sum(), 1), trades=h[:, 6].sum(), tr5=h[-5:, 6].sum(),
        jump=pre[i, 4] / pre[max(i - 5, 0), 1] - 1, nbars=i + 1, px=pc, r20=r20, ldv=ldv,
        news_min=(ut - nt[k - 1]) / 60 if k else 1e5, news16=int(k - np.searchsorted(nt, ut - int((t - 240 + 8 * 60) * 60))), news7d=int(k - np.searchsorted(nt, ut - 7 * 86400))))
X = pd.DataFrame(rows); X.to_pickle('rk_preign_X.pkl'); import sys; sys.exit(0); X['big'] = (X.peak >= 0.5).astype(float)
A = lambda z, c: np.average(z[c], weights=z.w) if len(z) and z.w.sum() > 0 else np.nan
EXS = [c for c in X.columns if c.startswith('x') and '_' in c and c[1].isdigit()]
print('premarket +10% ignitions:', {y: round(z.w.sum()) for y, z in X.groupby('y')})
for y, z in X.groupby('y'):
    r = {e: A(z, e) * 100 - 2 for e in EXS}; b = max(r.items(), key=lambda kv: kv[1])
    print(y, f'base: +50% more by 10:30 {A(z, "big")*100:.1f}% | median minutes ET {z.tmin.median():.0f} | best exit {b[0]} {b[1]:+.1f}%')
FE = ['tmin', 'cut', 'vol', 'v5', 'trades', 'tr5', 'jump', 'nbars', 'px', 'r20', 'ldv', 'news_min', 'news16', 'news7d']
T24 = X[X.y == '2024']; flags = {}
for f in FE:
    v = T24[f].dropna()
    for q in (0.1, 0.25, 0.75, 0.9):
        th = v.quantile(q); flags[f'{f}{"<=" if q < .5 else ">="}{th:.3g}'] = (lambda z, f=f, th=th, lo=q < .5: (z[f] <= th) if lo else (z[f] >= th))
fam = lambda n: n.split('<')[0].split('>')[0]
chosen = []; cur = T24
for step in range(5):
    best = None
    for nm, fn in flags.items():
        if any(fam(nm) == fam(c) for c in chosen): continue
        z = cur[fn(cur)]
        if z.w.sum() < 40: continue
        p = A(z, 'big')
        if best is None or p > best[1]: best = (nm, p)
    if best is None or best[1] <= A(cur, 'big') + 0.005: break
    chosen.append(best[0]); cur = cur[flags[best[0]](cur)]; line = []
    for y in ('2024', '2025', '2026'):
        z = X[X.y == y]
        for c in chosen: z = z[flags[c](z)]
        r = {e: A(z, e) * 100 - 2 for e in EXS}; b = max(r.items(), key=lambda kv: kv[1]) if len(z) else ('-', np.nan)
        line.append(f'{y}: {z.w.sum()/12:5.1f}/mo hit {A(z, "big")*100:4.1f}% best exit {b[0]} {b[1]:+.1f}% (x50_900 {A(z, "x50_900")*100-2:+.1f}%)')
    print(f'STACK {len(chosen)}: {" & ".join(chosen)}\n    ' + '\n    '.join(line))
