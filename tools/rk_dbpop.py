# WHY #3: does the order flow in the 5 minutes before the trigger (Nasdaq ITCH trades + top of book) separate the
# 1-in-4 winners from the losers among the top-scored pop triggers? Walk-forward: train 2024 -> test 2025; 2024-25 -> 2026.
import pandas as pd, numpy as np, json, gzip, subprocess, lightgbm as lgb
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-db1.json')); D = {}
for k, n in enumerate(m['chunks']): D.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-db1-c{k}.part{i}') for i in range(n)))))
T = pd.read_pickle('rk_dbpop_items.pkl')
F = pd.DataFrame([dict(s=k.split('|')[0], d=k.split('|')[1], **v) for k, v in D.items() if v])
T = T.merge(F, on=['s', 'd'], how='inner'); print('triggers with Nasdaq order flow', len(T), T.y.value_counts().to_dict(), 'spent', m.get('spent'))
T['lab'] = (T.peak >= 0.5).astype(float); T['lab2'] = (T.peak >= 1.0).astype(float)
for c in ('v1', 'v5', 'askdepth', 'biddepth'): T[c] = np.log1p(T[c].astype(float))
T['accel'] = T.n1 / (T.n5 / 5 + 1e-9); T['fdiff'] = T.f1 - T.f5
FE0 = ['tmin', 'gap', 'fromopen', 'px', 'rvol', 'prevol', 'pretr', 'trades', 'tr5', 'vacc', 'vwap', 'mom5', 'mom15', 'prehi', 'nhigh10', 'r20', 'ldv', 'news_min', 'news24', 'news7d', 'sc']
FL = ['n1', 'n5', 'v1', 'v5', 'f1', 'f5', 'fbig', 'nbig', 'odd', 'avgsz', 'ofi30', 'ofi120', 'book1', 'spread', 'accel', 'fdiff', 'askdepth', 'biddepth']
EXS = [c for c in T.columns if (c.startswith('x') and '_' in c and c[1].isdigit()) or c in ('t10', 't20')]
print('base rate in this set (+50%):', T.groupby('y').lab.mean().round(3).to_dict())
for LBL, FE in (('no flow', FE0), ('with order flow', FE0 + FL)):
    for LAB in ('lab', 'lab2'):
        for ty in ('2025', '2026'):
            tr = T[T.y < ty]; te = T[T.y == ty].copy(); sc = 0
            for sd in (1, 2, 3, 4, 5):
                mm = lgb.train(dict(objective='binary', learning_rate=.03, num_leaves=7, min_child_samples=30, feature_fraction=.7, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1), lgb.Dataset(tr[FE], tr[LAB]), 250)
                sc = sc + mm.predict(te[FE]) / 5
            te['s2'] = sc; te = te.sort_values('s2', ascending=False); out = []
            for top in (0.05, 0.1, 0.25):
                q = te.head(max(int(len(te) * top), 10)); r = {e: (q[e] - 0.02).mean() * 100 for e in EXS}; b = max(r.items(), key=lambda kv: kv[1])
                out.append(f'top{top:.0%} n{len(q)} ({len(q)/12:.1f}/mo): hit {q[LAB].mean()*100:4.1f}% best {b[0]} {b[1]:+.1f}%')
            print(f'{LBL:16s} {"+50%" if LAB=="lab" else "+100%"} {ty} |', ' | '.join(out))
            if LBL != 'no flow' and ty == '2026' and LAB == 'lab': print('   top features', pd.Series(mm.feature_importance('gain'), FE).sort_values(ascending=False).head(10).round().to_dict())
