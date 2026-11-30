# Combined models: current LightGBM + a second, differently built LightGBM (small trees, more rounds) averaged; Prime-80 rule fixed
import pandas as pd, numpy as np, lightgbm as lgb
SRCSV = open('research_sv.py').read(); exec(SRCSV.split("SV = pd.read_pickle")[0])
F = F.reset_index(drop=True); pos = pd.Series(np.arange(len(F)), index=F.set_index(['d', 's']).index)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
ret20 = (J.c20 / J.o1 - 1); labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
P1 = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=4, seed=7, objective='binary')
P2 = dict(learning_rate=0.03, num_leaves=15, min_data_in_leaf=2000, feature_fraction=0.5, bagging_fraction=0.5, bagging_freq=1, lambda_l2=50.0, verbose=-1, num_threads=4, seed=11, objective='binary', extra_trees=True)
exec("def trade_one" + SRCSV.split("def trade_one")[1].split("for y in ['2025', '2026']:")[0])
def evaluate(q):
    c = pd.concat([q.sort_values(['d', k], ascending=[True, False]).groupby('d').head(40) for k in ['up', 'big']]).drop_duplicates(['d', 's'])
    c['combo'] = c.groupby('d')['up'].rank(pct=True) + c.groupby('d')['big'].rank(pct=True)
    pk = c[(c.up >= .6) & (c.vol20 >= .02) & (c.range >= .015)].sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1); rs = []
    for r in pk.itertuples():
        i0 = pos.get((r.d, r.s))
        if i0 is None: continue
        p = np.full((21, 4), np.nan)
        for k in range(1, 22):
            if i0 + k < len(F) and S[i0 + k] == r.s: p[k - 1] = [O[i0 + k], Hh[i0 + k], Lw[i0 + k], C[i0 + k]]
        rs.append(trade_one(p))
    rs = np.array([x for x in rs if not np.isnan(x)]); eq = 3000.
    for x in rs: eq += eq / 20 * x
    return len(rs), round((rs > 0).mean() * 100, 1), round(rs.mean() * 100, 2), round((eq / 3000 - 1) * 100, 1)
def evaluate2(q):
    c = pd.concat([q.sort_values(['d', k], ascending=[True, False]).groupby('d').head(40) for k in ['up', 'big']]).drop_duplicates(['d', 's'])
    c['combo'] = c.groupby('d')['up'].rank(pct=True) + c.groupby('d')['big'].rank(pct=True)
    pk = c[(c.up >= .6) & (c.vol20 >= .02) & (c.range >= .015)].sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1); rs = []
    for r in pk.itertuples():
        i0 = pos.get((r.d, r.s))
        if i0 is None: continue
        p = np.full((21, 4), np.nan)
        for k in range(1, 22):
            if i0 + k < len(F) and S[i0 + k] == r.s: p[k - 1] = [O[i0 + k], Hh[i0 + k], Lw[i0 + k], C[i0 + k]]
        tp = float(np.clip(r.vol20, .02, .12)); ent = p[0, 0]
        if np.isnan(ent): continue
        ex = None
        for k in range(20):
            o, h, l, cc = p[k]
            if np.isnan(cc): ex = p[k - 1, 3] if k else ent; break
            if k and o <= ent * .65: ex = o; break
            if k and o >= ent * (1 + tp): ex = o; break
            if l <= ent * .65: ex = ent * .65; break
            if h >= ent * (1 + tp): ex = ent * (1 + tp); break
        if ex is None: ex = p[19, 3]
        rs.append(ex / ent - 1 - .002)
    rs = np.array(rs); eq = 3000.
    for x in rs: eq += eq / 20 * x
    return len(rs), round((rs > 0).mean() * 100, 1), round((eq / 3000 - 1) * 100, 1)
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna()
    for seeds in [[1, 2, 3, 4, 5], [11, 12, 13, 14, 15]]:
        q = D[te][['d', 's']].copy()
        for name, l in labs.items():
            tr = l.notna() & (D.d < cut)
            q[name] = np.mean([lgb.train({**P1, 'seed': sd}, lgb.Dataset(X[tr], l[tr]), 300).predict(X[te]) for sd in seeds], axis=0)
        q['vol20'] = X.vol20[te].values; q['range'] = X.range[te].values
        print(y, 'avg of seeds', seeds, '(trades, right%, year%)', evaluate2(q), flush=True)
