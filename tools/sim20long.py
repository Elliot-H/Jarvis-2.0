import pandas as pd, numpy as np, lightgbm as lgb, json
X, D, TT, raw = pd.read_pickle('daily-built.pkl')
raw = raw.sort_values(['s','d']).reset_index(drop=True); g = raw.groupby('s')
raw['o1'] = g['o'].shift(-1); raw['c20'] = g['c'].shift(-20); raw['d20'] = g['d'].shift(-20)
raw['lo20'] = pd.concat([g['l'].shift(-k) for k in range(1,21)], axis=1).min(axis=1)
R = raw.set_index(['d','s'])[['o1','c20','d20','lo20']]
P = dict(objective='binary', learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2)
out = {}
for y in ['2024','2025','2026']:
    lab = TT.up20; cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d')
    tr = lab.notna() & (D.d < cut); te = (D.y == y)
    m = lgb.train(P, lgb.Dataset(X[tr], lab[tr]), 300)
    q = D[te].copy(); q['p'] = m.predict(X[te]); q['cert'] = (q.p-.5).abs()
    top = q[q.p >= .5].sort_values(['d','p'], ascending=[True,False]).groupby('d').head(1).join(R, on=['d','s']).dropna(subset=['o1','c20'])
    top['side'] = np.where(top.p >= .5, 1, -1)
    top['ret'] = np.where(top.lo20 <= top.o1 * 0.85, -0.15, top.c20 / top.o1 - 1) - 0.001
    # ladder: every trading day put 1/20 of the account into that day's pick, held 20 days (no leverage)
    eq = 3000.0; curve = []
    for _, r in top.iterrows(): eq += eq / 20 * r.ret; curve.append(eq)
    c = np.array(curve); dd = float(np.max(1 - c / np.maximum.accumulate(c))) * 100
    out[y] = dict(picks=len(top), right=round((top.ret > 0).mean()*100,1), longShare=round((top.side>0).mean()*100), avgRet=round(top.ret.mean()*100,2), end=round(eq), ret=round((eq/3000-1)*100,1), maxDD=round(dd,1), worstPick=round(top.ret.min()*100,1), bestPick=round(top.ret.max()*100,1))
    print(y, out[y], flush=True)
    if y == '2026': top[['d','s','side','o1','c20','ret']].to_csv('picks-2026-long.csv', index=False)
json.dump(out, open('sim20-long.json','w'), indent=1)
