# Model 2 review: honest features only (known by 9:35), ORB entry. Filters chosen on 2024 only; 2025/26 blind.
import pandas as pd, numpy as np, itertools
P = pd.read_pickle('PX.pkl')[['s','d','h','c','v','ret']]; g = P.groupby('s')
P['oa_p'] = g.h.transform(lambda z: z.cummax()).groupby(P.s).shift(1); P['oa_p'] = g.c.shift(1) / P.oa_p
P['ret_p'] = g.ret.shift(1); P['r20_p'] = g.c.shift(1) / g.c.shift(21) - 1
X = pd.read_pickle('orbx2.pkl').drop(columns=['offath','ath']).merge(P[['s','d','oa_p','ret_p','r20_p']], on=['s','d'])
X['opm'] = X.o / X.pc / (1 + X.pmhi)        # open vs premarket high
X['orr'] = X.orh / X.orl - 1                 # opening range size
X['late'] = X.et >= 600
X['Rc'] = X.R
X.to_pickle('m2x.pkl')
F = {'pc<=': [5, 10, 20, 1e9], 'pc>=': [1, 2, 5], 'dv50<=': [2e6, 5.4e6, 20e6, 1e12], 'rvol>=': [0, 1, 2, 5, 10], 'gap>=': [0.08, 0.15, 0.25],
     'gap<=': [0.3, 0.6, 9e9], 'oa_p>=': [0, 0.1, 0.3], 'orv>=': [0, 0.1, 0.3], 'opm>=': [0, 0.9], 'risk<=': [0.05, 0.1, 0.2]}
keys = list(F); res = []
cols = {k: X[k.rstrip('<=>')].values for k in keys}; R = X.R.values; Y = X.y.values
for combo in itertools.product(*F.values()):
    m = np.ones(len(X), bool)
    for k, v in zip(keys, combo):
        c = cols[k]; m &= (c <= v) if k.endswith('<=') else (c >= v)
    r = {}
    for y in ('2024', '2025', '2026'):
        z = R[m & (Y == y)]; r[y] = (len(z), z.mean() if len(z) else np.nan, np.sort(z)[:-1].mean() if len(z) > 1 else np.nan)
    if min(v[0] for v in r.values()) < 25: continue
    res.append(dict(zip(keys, combo), **{f'n{y[2:]}': r[y][0] for y in r}, **{f'R{y[2:]}': r[y][1] for y in r}, **{f'W{y[2:]}': r[y][2] for y in r}))
Z = pd.DataFrame(res); Z.to_pickle('m2grid.pkl')
print('variants', len(Z), ' positive all 3 yrs:', ((Z.R24 > 0) & (Z.R25 > 0) & (Z.R26 > 0)).sum(), ' robust (w/o best >0 all):', ((Z.W24 > 0) & (Z.W25 > 0) & (Z.W26 > 0)).sum())
pd.set_option('display.width', 250)
print('TOP 10 PICKED ON 2024 (w/o best):'); print(Z.sort_values('W24', ascending=False).head(10).round(2).to_string(index=False))
