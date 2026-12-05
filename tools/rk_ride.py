# Exit methods that don't sell the big runs too early. Alerts = big3 model picks (seed sets 1, 11), blind 2024-26.
import pandas as pd, numpy as np
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o','h','l','c']].values) for s, x in PX.groupby('s')}; del PX
M = pd.read_pickle('rk_U3.pkl')[['s','d','mult']]
def ride(s, d, mode, N=120):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i+N]
    if len(P) < 2: return np.nan
    e = P[0, 0]; pk = e; half = False; got = 0.; w = 1.
    for k, (o, h, l, c) in enumerate(P):
        if mode == 'fixed':   # +100% / -30% / 60d
            if k >= 60: return P[59, 3] / e - 1
            if l <= e * .7: return -.3
            if h >= e * 2: return 1.
            continue
        if mode == 'trail40': stop = max(e * .6, pk * .6)
        elif mode == 'stairs':  # Owner's ceiling->floor: once up 50%, stop = lowest low of the last 10 days (the new floor), never below -40%
            lo10 = A[max(i, i + k - 10):i + k, 2].min() if k > 0 else e * .6
            stop = max(e * .6, lo10 * .97) if pk >= e * 1.5 else e * .6
        elif mode == 'half2x':  # sell half at +100%, trail the rest 40% from the peak
            stop = max(e * .6, pk * .6) if half else e * .6
            if not half and h >= e * 2: got += .5 * 1.0; w = .5; half = True; stop = max(e * .6, pk * .6)
        if (o if k else l) <= stop or l <= stop:
            px = min(o, stop) if k and o <= stop else stop
            return got + w * (px / e - 1)
        pk = max(pk, h)
    return got + w * (P[-1, 3] / e - 1)
rows = []
for sd in (1, 11):
    for ty in ('2024', '2025', '2026'):
        Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').merge(M, on=['s','d']).sort_values('sc', ascending=False).drop_duplicates('s').head(150)
        for mode in ('fixed', 'trail40', 'stairs', 'half2x'):
            r = np.array([ride(s, d, mode) for s, d in zip(Z.s, Z.d)]); big = (Z.mult >= 3).values
            rows.append(dict(set=sd, y=ty, mode=mode, n=len(r), avg=np.nanmean(r) * 100, win=np.nanmean(r > 0) * 100,
                             caught=np.nanmean(r[big] >= 1.5) * 100 if big.any() else np.nan, n3x=int(big.sum())))
R = pd.DataFrame(rows)
print(R.pivot_table(index=['mode'], columns=['y', 'set'], values=['avg', 'caught']).round(0).to_string())
print(R.groupby(['y','set']).n3x.first().to_dict())
