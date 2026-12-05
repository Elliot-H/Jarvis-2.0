import pandas as pd, numpy as np
M = pd.read_pickle('rk_U3.pkl')[['s','d','mult']]
for sd in (1, 11):
    out = []
    for ty in ('2024','2025','2026'):
        Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').merge(M, on=['s','d']).sort_values('d')
        Z['dt'] = pd.to_datetime(Z.d); keep = []; last = {}
        for i, (s, t) in enumerate(zip(Z.s, Z.dt)):
            if s in last and (t - last[s]).days < 30: keep.append(False); continue
            last[s] = t; keep.append(True)
        F = Z[np.array(keep)]
        out.append(f'{ty}: stocks-runs {len(F)} 3x {np.mean(F.mult >= 3)*100:.1f}% 2x {np.mean(F.mult >= 2)*100:.1f}% (all-days {np.mean(Z.mult >= 3)*100:.1f}%)')
    print('set', sd, ' | '.join(out))
