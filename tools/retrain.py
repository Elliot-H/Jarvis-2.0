# Does retraining more often help? Prime-80 rule fixed; models refreshed yearly vs quarterly (training data up to 35 days before each period)
import pandas as pd, numpy as np, lightgbm as lgb
SRCSV = open('research_sv.py').read(); exec(SRCSV.split("SV = pd.read_pickle")[0])
F = F.reset_index(drop=True); pos = pd.Series(np.arange(len(F)), index=F.set_index(['d', 's']).index)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
ret20 = (J.c20 / J.o1 - 1); labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7, objective='binary')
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
    return len(rs), round((rs > 0).mean() * 100, 1), round((eq / 3000 - 1) * 100, 1)
for y in ['2024', '2025', '2026']:
    for mode, periods in [('yearly', [(f'{y}-01-01', f'{y}-12-31')]), ('quarterly', [(f'{y}-01-01', f'{y}-03-31'), (f'{y}-04-01', f'{y}-06-30'), (f'{y}-07-01', f'{y}-09-30'), (f'{y}-10-01', f'{y}-12-31')])]:
        qs = []
        for a, b in periods:
            cut = (pd.Timestamp(a) - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.d >= a) & (D.d <= b) & J.o1.notna()
            if not te.any(): continue
            q = D[te][['d', 's']].copy()
            for name, l in labs.items():
                tr = l.notna() & (D.d < cut); q[name] = lgb.train(P, lgb.Dataset(X[tr], l[tr]), 300).predict(X[te])
            q['vol20'] = X.vol20[te].values; q['range'] = X.range[te].values; qs.append(q)
        print(y, f'{mode:10}', '(trades, right%, year%)', evaluate(pd.concat(qs)), flush=True)
