# Elis rule research: honest data (full history incl. crashes), walk-forward models, rules chosen on 2024-2025, 2026 blind.
import pandas as pd, numpy as np, lightgbm as lgb, json, pickle
src = open('honest.py').read().split("P = dict(")[0]; exec(src)
F = F.reset_index(drop=True); Fi = F.set_index(['d', 's']).index
pos = pd.Series(np.arange(len(F)), index=Fi)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
ret20 = (J.c20 / J.o1 - 1)
labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna()), 'reg': ret20.clip(-0.5, 1.0)}
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7)
preds = []
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna()
    q = D[te][['d', 's', 'y']].copy()
    for name, l in labs.items():
        tr = l.notna() & (D.d < cut)
        m = lgb.train({**P, 'objective': 'regression' if name == 'reg' else 'binary'}, lgb.Dataset(X[tr], l[tr]), 300)
        q[name] = m.predict(X[te])
    for k in ['vol20', 'range', 'breadth50', 'mkt_ret20', 'mkt_ret5', 'ret5', 'ret20', 'hi52', 'news_day', 'days_since_event']: q[k] = X[k][te].values
    preds.append(q); print(y, 'models done', flush=True)
Q = pd.concat(preds)
# candidates: top 40 per day by any score; their next-21-row price paths from the full history
cand = pd.concat([Q.sort_values(['d', c], ascending=[True, False]).groupby('d').head(40) for c in ['up', 'big', 'reg']]).drop_duplicates(['d', 's'])
p0 = pos.reindex(pd.MultiIndex.from_frame(cand[['d', 's']])).values
paths = np.full((len(cand), 21, 4), np.nan, dtype=np.float32)
for k in range(1, 22):
    idx = p0 + k; ok = (idx < len(F)); idx2 = np.where(ok, idx, 0); same = ok & (S[idx2] == cand.s.values)
    for j, A in enumerate([O, Hh, Lw, C]): paths[:, k - 1, j] = np.where(same, A[idx2], np.nan)
cand = cand.reset_index(drop=True)
pickle.dump((cand, paths), open('research.pkl', 'wb')); print('candidates', len(cand))
