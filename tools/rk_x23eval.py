import pandas as pd, numpy as np, sys
sets = sys.argv[1].split(',')
M = pd.read_pickle('rk_U9.pkl')[['s','d','x2_3']]
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o','h','l','c']].values) for s, x in PX.groupby('s')}; del PX
def tr(s, d):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i+3]
    if len(P) < 3: return np.nan
    e = P[0,0]
    if e <= 0: return np.nan
    for o,h,l,c in P:
        if h >= 2*e: return 1.0
    return P[-1,3]/e - 1
for st in sets:
  for ty in ('2024','2025','2026'):
    Z = pd.read_pickle(f'rk_gbm15_x2_3_{st}_{ty}.pkl').merge(M, on=['s','d'])
    days = sorted(Z.d.unique()); q = {}
    hist = []
    for d in days:   # causal gate: 99.8th / 99.95th pct of previous 60 days of scores
        x = Z.sc[Z.d == d].values
        q[d] = (np.quantile(np.concatenate(hist[-60:]), [0.998, 0.9995]) if len(hist) >= 20 else (np.inf, np.inf)); hist.append(x)
    Z['g1'] = Z.sc >= Z.d.map(lambda d: q[d][0]); Z['g2'] = Z.sc >= Z.d.map(lambda d: q[d][1])
    for g in ('g1', 'g2'):
        A = Z[Z[g]].sort_values('sc', ascending=False).drop_duplicates('d')   # best alert per day
        r = np.array([tr(s, d) for s, d in zip(A.s, A.d)]) - 0.04
        print(f'set{st} {ty} {g}: {len(A):4d} days w/ alert | doubled {np.nanmean(A.x2_3)*100:5.1f}% | trade avg {np.nanmean(r)*100:+6.1f}% med {np.nanmedian(r)*100:+6.1f}% win {np.nanmean(r>0)*100:3.0f}% | w/o best {np.nanmean(np.sort(r[~np.isnan(r)])[:-1])*100:+6.1f}%')
