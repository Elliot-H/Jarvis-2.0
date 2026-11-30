import pandas as pd, numpy as np, lightgbm as lgb, pickle
src = open('honest.py').read().split("P = dict(")[0]; exec(src)
X2 = X.copy(); _g = X.assign(d=D.d).groupby('d')
X2['mkt_vol20'] = _g['vol20'].transform('mean').astype('float32'); X2['mkt_range'] = _g['range'].transform('mean').astype('float32')
X2['mkt_vol_chg'] = (X2.mkt_range / X2.mkt_vol20).astype('float32'); X2['rel_vol'] = (X.vol20 / X2.mkt_vol20).astype('float32')
K = X2.assign(ratio=X2.mkt_vol20)
print('regime coverage rows', round(K.ratio.notna().mean() * 100, 1), '%', flush=True)
F = F.reset_index(drop=True); pos = pd.Series(np.arange(len(F)), index=F.set_index(['d', 's']).index)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
ret20 = (J.c20 / J.o1 - 1); labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7, objective='binary')
def trade_one(p, tp=.04, sl=.35):
    ent = p[0, 0]
    if np.isnan(ent): return np.nan
    for k in range(20):
        o, h, l, c = p[k]
        if np.isnan(c): return (p[k - 1, 3] / ent - 1 if k else 0) - .002
        if k and o <= ent * (1 - sl): return o / ent - 1 - .002
        if k and o >= ent * (1 + tp): return o / ent - 1 - .002
        if l <= ent * (1 - sl): return -sl - .002
        if h >= ent * (1 + tp): return tp - .002
    return p[19, 3] / ent - 1 - .002
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna()
    for tag, XX in [('without short data', X), ('with market mood', X2)]:
        q = D[te][['d', 's']].copy()
        for name, l in labs.items():
            tr = l.notna() & (D.d < cut); q[name] = lgb.train(P, lgb.Dataset(XX[tr], l[tr]), 300).predict(XX[te])
        q['vol20'] = X.vol20[te].values; q['range'] = X.range[te].values
        c = pd.concat([q.sort_values(['d', k], ascending=[True, False]).groupby('d').head(40) for k in ['up', 'big']]).drop_duplicates(['d', 's'])
        c['combo'] = c.groupby('d')['up'].rank(pct=True) + c.groupby('d')['big'].rank(pct=True)
        pk = c[(c.up >= .6) & (c.vol20 >= .02) & (c.range >= .015)].sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1)
        rs = []
        for r in pk.itertuples():
            i0 = pos.get((r.d, r.s));
            if i0 is None: continue
            p = np.full((21, 4), np.nan)
            for k in range(1, 22):
                if i0 + k < len(F) and S[i0 + k] == r.s: p[k - 1] = [O[i0 + k], Hh[i0 + k], Lw[i0 + k], C[i0 + k]]
            rs.append(trade_one(p))
        rs = np.array([x for x in rs if not np.isnan(x)]); eq = 3000.
        for x in rs: eq += eq / 20 * x
        print(y, f'{tag:20}', 'trades', len(rs), 'right', round((rs > 0).mean() * 100, 1), '% avg', round(rs.mean() * 100, 2), '% year', round((eq / 3000 - 1) * 100, 1), '%', flush=True)
