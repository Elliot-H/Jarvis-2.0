# Precision of Rocket alerts at stricter, causal gates. Per year: alerts, 3x-hit, 2x-hit, median days to 3x, median worst drop before the peak.
import pandas as pd, numpy as np, sys
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o','h','l','c']].values) for s, x in PX.groupby('s')}; del PX
M = pd.read_pickle('rk_U3.pkl')[['s','d','mult']]
def path(s, d, N=60):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i+N]
    if len(P) < 2: return np.nan, np.nan
    e = P[0, 0]; hit = np.where(P[:, 1] >= 3 * e)[0]; k = int(np.argmax(P[:, 1]))
    return (hit[0] + 1 if len(hit) else np.nan), P[:k + 1, 2].min() / e - 1
pre = sys.argv[1]; sets = [int(x) for x in sys.argv[2].split(',')]
for sd in sets:
    Z = pd.concat([pd.read_pickle(f'{pre}_{sd}_{ty}.pkl').assign(y=ty) for ty in ('2024', '2025', '2026')]).merge(M, on=['s', 'd']).sort_values('d')
    Z = Z.drop_duplicates(['s', 'd'])
    # causal stricter gate: score must beat the q-quantile of all earlier alert scores (expanding)
    for nm, q in (('all alerts', None), ('top 50% of past alerts', .5), ('top 20%', .8), ('top 10%', .9), ('top 5%', .95)):
        if q is None: G = Z
        else:
            thr = Z.sc.expanding(200).quantile(q).shift(1); G = Z[Z.sc >= thr]
        G = G.drop_duplicates('s', keep='first') if False else G
        rows = []
        for ty, g in G.groupby('y'):
            dd = [path(s, d) for s, d in zip(g.s, g.d)]; days = np.array([x[0] for x in dd]); drop = np.array([x[1] for x in dd])
            rows.append(f'{ty}: n{len(g)} 3x {np.mean(g.mult >= 3)*100:4.1f}% 2x {np.mean(g.mult >= 2)*100:4.1f}% days-to-3x {np.nanmedian(days):.0f} drop-first {np.nanmedian(drop[g.mult.values >= 3])*100 if (g.mult >= 3).any() else np.nan:+.0f}%')
        print(f'{pre} set {sd} {nm:24s} ' + ' | '.join(rows), flush=True)
    # per-day top-1 only
    T = Z.sort_values(['d', 'sc'], ascending=[True, False]).groupby('d').head(1)
    print(f'{pre} set {sd} per-day best only       ' + ' | '.join(f'{ty}: n{len(g)} 3x {np.mean(g.mult >= 3)*100:4.1f}% 2x {np.mean(g.mult >= 2)*100:4.1f}%' for ty, g in T.groupby('y')), flush=True)
