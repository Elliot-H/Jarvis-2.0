# Zoom in: ONLY stocks already in the setup (top 2% that day). What separates the ones that tripled from the ones that didn't, in the last 1-10 days?
import pandas as pd, numpy as np
S = pd.read_pickle('rk_setup.pkl'); S = S[S.sp >= .98][['s', 'd', 'y', 'sp', 'x3', 'lab', 'ret', 'offath', 'logdv']]
PX = pd.read_pickle('rk_PX.pkl'); PX = PX[PX.s.isin(S.s.unique()) & (PX.d >= '2022-06-01')].sort_values(['s', 'd']); g = PX.groupby('s')
c, o, h, l = PX.c, PX.o, PX.h, PX.l
v = pd.read_pickle('rk_U3.pkl')[['s', 'd']].merge(pd.DataFrame(), how='left') if False else None
PX['r1'] = g.c.pct_change(); PX['clv'] = ((c - l) / (h - l).replace(0, np.nan)); PX['rng'] = (h - l) / c
PX['up3'] = g.r1.transform(lambda z: (z > 0).rolling(3).sum()); PX['clv3'] = g.clv.transform(lambda z: z.rolling(3).mean())
PX['rng3_20'] = g.rng.transform(lambda z: z.rolling(3).mean() / z.rolling(20).mean())
PX['hl3'] = g.l.transform(lambda z: (z.diff() > 0).rolling(3).sum())
PX['gap1'] = o / g.c.shift(1) - 1; PX['r3'] = g.c.pct_change(3); PX['r10'] = g.c.pct_change(10)
PX['near5h'] = c / g.h.transform(lambda z: z.rolling(5).max()); PX['dist20h'] = c / g.h.transform(lambda z: z.shift(1).rolling(20).max())
PX['inside'] = ((h < g.h.shift(1)) & (l > g.l.shift(1))).astype(float); PX['tight5'] = g.rng.transform(lambda z: z.rolling(5).mean()) 
PX['red3'] = g.r1.transform(lambda z: (z < 0).rolling(3).sum())
VV = pd.read_pickle('rk_PX2.pkl') if False else None
Z = S.merge(PX, on=['s', 'd'], how='left')
U3 = pd.read_pickle('rk_U3.pkl')[['s', 'd', 'vsurge', 'vsurge5', 'vacc', 'vup', 'si_float', 'turn20', 'o424_90', 'shelf3y', 'age', 'logp', 'gap', 'brk20', 'squeeze']]
Z = Z.merge(U3, on=['s', 'd'], how='left')
F = ['r1', 'clv', 'clv3', 'up3', 'red3', 'rng3_20', 'hl3', 'gap1', 'r3', 'r10', 'near5h', 'dist20h', 'inside', 'tight5', 'vsurge', 'vsurge5', 'vacc', 'vup', 'si_float', 'turn20', 'o424_90', 'shelf3y', 'age', 'logp', 'brk20', 'squeeze', 'offath', 'logdv']
rows = {}
for f in F:
    r = Z.groupby('d')[f].rank(pct=True)
    t = pd.DataFrame({'y': Z.y, 'x': Z.x3, 'r': r}).dropna()
    rows[f] = t.groupby(['y', 'x']).r.mean().unstack('x').pipe(lambda m: m[True] - m[False])
R = pd.DataFrame(rows).T * 100
R['stable'] = R.apply(lambda x: x.abs().min() if (np.sign(x) == np.sign(x.iloc[0])).all() else 0, axis=1)
print('inside the setup: 3x movers minus non-movers (percentile points)'); print(R.sort_values('stable', ascending=False).round(1).to_string())
print('rows', len(Z), 'movers', int(Z.x3.sum()))
Z.to_pickle('rk_zoom.pkl')
