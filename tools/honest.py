import pandas as pd, numpy as np, lightgbm as lgb, json, gzip, subprocess, sys
REPO = '/home/claude/jarvis-2.0'
show = lambda p: subprocess.run(['git', '-C', REPO, 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
man = json.loads(show('elis/daily/full-v1.json')); recs = []
for k, n in enumerate(man['chunks']):
    j = json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-v1-c{k}.part{i}') for i in range(n))))
    for s, rows in j.items():
        for r in rows: recs.append((s, *r))
F = pd.DataFrame(recs, columns=['s', 'd', 'o', 'h', 'l', 'c', 'v']); del recs
# the v1 pull stored summer-time days one day early (UTC midnight-ET minus 5 h); shift those back
ud = pd.Series(pd.to_datetime(F.d.unique())); nxt = ud + pd.Timedelta(days=1)
dst = nxt.dt.tz_localize('America/New_York', ambiguous=False, nonexistent='shift_forward').map(lambda t: bool(t.dst()))
fix = dict(zip(ud.dt.strftime('%Y-%m-%d'), np.where(dst, nxt.dt.strftime('%Y-%m-%d'), ud.dt.strftime('%Y-%m-%d'))))
F['d'] = F.d.map(fix)
F = F.drop_duplicates(['s', 'd']).sort_values(['s', 'd']).reset_index(drop=True); g = F.groupby('s')
print('full rows', len(F), flush=True)
F['o1'] = g['o'].shift(-1)
for H in [10, 20]:
    F[f'c{H}'] = g['c'].shift(-H)
    F[f'lo{H}'] = pd.concat([g['l'].shift(-k) for k in range(1, H + 1)], axis=1).min(axis=1)
    F[f'hi{H}'] = pd.concat([g['h'].shift(-k) for k in range(1, H + 1)], axis=1).max(axis=1)
    # delisted inside the window: exit at the last close we have
    last = g['c'].transform('last'); n_after = g.cumcount(ascending=False)
    gone = g['d'].transform('last') < '2026-11-13'
    F[f'c{H}'] = F[f'c{H}'].where(n_after >= H, np.where((n_after > 0) & gone, last, np.nan))
F['cnow'] = F.c
X, D, TT, raw = pd.read_pickle('daily-built.pkl')
J = D[['d', 's']].merge(F[['d', 's', 'cnow', 'o1', 'c10', 'lo10', 'hi10', 'c20', 'lo20', 'hi20']], on=['d', 's'], how='left'); J.index = D.index
print('matched', round(J.o1.notna().mean() * 100, 1), '%', flush=True)
# honest label: close 20 trading days later (or last close if delisted) above today's close
lab = (J.c20 > J.cnow).astype(float).where(J.c20.notna())
old = TT.up20; both = lab.notna() & old.notna(); print('labels agree with the old ones', round((lab[both] == old[both]).mean() * 100, 1), '%; new labels', int(lab.notna().sum()), 'old', int(old.notna().sum()), flush=True)
P = dict(objective='binary', learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2)
out = {}
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d')
    tr = lab.notna() & (D.d < cut); te = (D.y == y) & J.o1.notna()
    m = lgb.train(P, lgb.Dataset(X[tr], lab[tr]), 300)
    q = D[te].copy(); q['p'] = m.predict(X[te]); q['vol20'] = X.vol20[te].values; q['range'] = X.range[te].values; q = q.join(J[['o1', 'c10', 'lo10', 'hi10', 'c20', 'lo20', 'hi20']])
    for uni in ['all', 'money']:
        for H in [10, 20]:
            for stop in [0.15, 0.25]:
                for K in [1, 3]:
                    t = q[q.p >= .5]
                    if uni == 'money': t = t[(t.vol20 >= .02) & (t.range >= .015)]
                    t = t.sort_values(['d', 'p'], ascending=[True, False]).groupby('d').head(K).dropna(subset=[f'c{H}'])
                    ret = np.where(t[f'lo{H}'] <= t.o1 * (1 - stop), -stop, t[f'c{H}'] / t.o1 - 1) - 0.002
                    eq = 3000.0
                    for r in ret: eq += eq / (H * K) * r
                    key = f'{uni} hold{H} stop{int(stop*100)} top{K}'
                    out.setdefault(key, {})[y] = dict(n=len(t), right=round((ret > 0).mean() * 100, 1), avg=round(float(ret.mean()) * 100, 2), med=round(float(np.median(ret)) * 100, 2), ret=round((eq / 3000 - 1) * 100), end=round(eq))
    print(y, 'done', flush=True)
json.dump(out, open('honest.json', 'w'), indent=1)
rows = sorted(out.items(), key=lambda kv: -min(v['ret'] for v in kv[1].values()))
for k, v in rows: print(f"{k:32}", ' | '.join(f"{y}: {v[y]['right']}% right, avg {v[y]['avg']}%, {v[y]['ret']:+}% (${v[y]['end']})" for y in sorted(v)))
