# Find the "tell": on the day before a 3x+ move starts, how do movers differ from same-day, same-price stocks that did NOT move? Stable across every year = a real tell.
import pandas as pd, numpy as np, gc
U = pd.read_pickle('rk_U3.pkl'); U['y'] = U.d.str[:4]
U = U[U.y >= '2023'].copy()
FE = [c for c in U.columns if c not in ('s','d','c','mult','lab','ret','y','big','dil')]
U['pb'] = U.groupby('d').logp.rank(pct=True).mul(5).astype(int).clip(0, 4)
U['grp'] = np.where(U.mult >= 3, 'mover', np.where(U.mult < 1.3, 'flat', 'mid'))
out = {}
for c in FE:
    r = U.groupby('d')[c].rank(pct=True).astype('float32')
    t = pd.DataFrame({'y': U.y, 'g': U.grp, 'pb': U.pb, 'r': r})
    # mover minus flat, within price bucket and year, then averaged across price buckets
    m = t[t.g != 'mid'].groupby(['y', 'pb', 'g']).r.mean().unstack('g'); d = (m.mover - m.flat).groupby('y').mean()
    out[c] = d
R = pd.DataFrame(out).T; R['min_abs'] = R.apply(lambda x: x.abs().min() if (np.sign(x) == np.sign(x.iloc[0])).all() else 0, axis=1)
R['avg'] = R[[y for y in ('2023','2024','2025','2026') if y in R]].mean(axis=1)
print('movers vs flat (percentile points, + = movers higher), stable-sign features first:')
print((R.sort_values('min_abs', ascending=False) * 100).round(1).head(30).to_string())
print('\nmovers per year:', U[U.grp == 'mover'].groupby('y').s.nunique().to_dict(), 'mover rows', (U.grp == 'mover').sum())
R.to_pickle('rk_tell.pkl')
