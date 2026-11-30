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
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna()
    q1 = D[te][['d', 's']].copy(); q2 = q1.copy()
    for name, l in labs.items():
        tr = l.notna() & (D.d < cut)
        q1[name] = lgb.train(P1, lgb.Dataset(X[tr], l[tr]), 300).predict(X[te])
        q2[name] = lgb.train(P2, lgb.Dataset(X[tr], l[tr]), 800).predict(X[te])
    for q in (q1, q2): q['vol20'] = X.vol20[te].values; q['range'] = X.range[te].values
    qa = q1.copy(); qa['up'] = (q1.up + q2.up) / 2; qa['big'] = (q1.big + q2.big) / 2
    for tag, q in [('current', q1), ('second model', q2), ('combined', qa)]: print(y, f'{tag:13}', '(trades, right%, avg%, year%)', evaluate(q), flush=True)
