# Honest Rocket census on v1 daily (cleaned of split-like jumps). Signal at day d close (info known at d), buy d+1 open +1%.
import pandas as pd, numpy as np
P = pd.read_pickle('PX.pkl')[['s','d','o','h','l','c','v','pc','dv50','v50','ret']]
P = P[P.d >= '2022-01-01'].reset_index(drop=True)
g = P.groupby('s')
P['jr'] = P.o / P.pc; P['bad'] = ((P.jr >= 2.5) | (P.jr <= 0.4) | (P.c / P.pc >= 4) | (P.c / P.pc <= 0.25)).astype(np.int8)
P['vs'] = P.v / P.v50; P['r5'] = P.c / g.c.shift(5) - 1; P['r20'] = P.c / g.c.shift(20) - 1
P['oa'] = P.c / g.h.cummax(); P['cir'] = (P.c - P.l) / (P.h - P.l).replace(0, np.nan)
P['hi20'] = P.c / g.h.transform(lambda z: z.shift(1).rolling(20, min_periods=5).max())
cand = P[(P.c >= 1) & (P.dv50 >= 2e5) & ((P.vs >= 3) | (P.ret >= 0.15))].index.values
print('candidates', len(cand), flush=True)
O, H, L, C, B, S = (P[k].values for k in ('o','h','l','c','bad','s'))
start = P.groupby('s').cumcount().values; n_by = P.groupby('s').s.transform('size').values
res = {k: np.full(len(cand), np.nan) for k in ('r3x20','r3x60','r2x60','hit3','hit2','dirty')}
for j, i in enumerate(cand):
    left = n_by[i] - start[i] - 1
    if left < 2: continue
    k1, k2 = i + 1, i + 1 + min(60, left)
    res['dirty'][j] = 1 if B[k1:k2].any() else 0
    e = O[k1] * 1.01; st = e * 0.7
    for tgt, hold, key in ((3, 20, 'r3x20'), (3, 60, 'r3x60'), (2, 60, 'r2x60')):
        out = None
        for t in range(k1, min(k1 + hold, k2)):
            if O[t] <= st and t > k1: out = O[t]; break
            if L[t] <= st: out = st; break
            if H[t] >= tgt * e: out = max(O[t], tgt * e) if t > k1 else tgt * e; break
        if out is None: out = C[min(k1 + hold, k2) - 1]
        res[key][j] = out / e - 1 - 0.02
    res['hit3'][j] = H[k1:k2].max() >= 3 * e; res['hit2'][j] = H[k1:k2].max() >= 2 * e
X = P.loc[cand, ['s','d','c','dv50','vs','ret','r5','r20','oa','cir','hi20']].copy()
for k, v in res.items(): X[k] = v
X['y'] = X.d.str[:4]; X.to_pickle('census2.pkl'); print(X.dirty.value_counts(dropna=False).to_dict())
