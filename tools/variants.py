import pandas as pd, numpy as np, lightgbm as lgb
X, D, TT, raw = pd.read_pickle('daily-built.pkl')
raw = raw.sort_values(['s','d']).reset_index(drop=True); g = raw.groupby('s')
raw['o1'] = g['o'].shift(-1)
for H in [10, 20, 40]:
    raw[f'c{H}'] = g['c'].shift(-H)
    raw[f'lo{H}'] = pd.concat([g['l'].shift(-k) for k in range(1, H + 1)], axis=1).min(axis=1)
    raw[f'hi{H}'] = pd.concat([g['h'].shift(-k) for k in range(1, H + 1)], axis=1).max(axis=1)
R = raw.set_index(['d','s'])[['o1'] + [f'{a}{H}' for H in [10, 20, 40] for a in ['c', 'lo', 'hi']]]
P = dict(objective='binary', learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2)
def run(q, side, H, stop, moving, K=1):
    t = q[(q.p >= .5) if side == 'L' else (q.p < .5)]
    if moving: t = t[(t.vol20 >= .02) & (t.range >= .015)]
    t = t.sort_values(['d','p'], ascending=[True, side != 'L']).groupby('d').head(K).join(R, on=['d','s']).dropna(subset=['o1', f'c{H}'])
    if side == 'L': ret = np.where(t[f'lo{H}'] <= t.o1 * (1 - stop), -stop, t[f'c{H}'] / t.o1 - 1)
    else: ret = np.where(t[f'hi{H}'] >= t.o1 * (1 + stop), -stop, 1 - t[f'c{H}'] / t.o1)
    ret = ret - 0.001; eq = 3000.0; slot = H * K * (2 if side == 'B' else 1)
    for r in ret: eq += eq / (H * K) * r
    return len(t), round((ret > 0).mean() * 100, 1), round(ret.mean() * 100, 2), round((eq / 3000 - 1) * 100)
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); lab = TT.up20
    tr = lab.notna() & (D.d < cut); te = D.y == y
    m = lgb.train(P, lgb.Dataset(X[tr], lab[tr]), 300)
    q = D[te].copy(); q['p'] = m.predict(X[te]); q['vol20'] = X.vol20[te].values; q['range'] = X.range[te].values
    for moving in [False, True]:
        for side in ['L', 'S']:
            for H in [10, 20, 40]:
                for stop in [0.10, 0.15, 0.25]:
                    for K in [1, 3]:
                        n, win, avg, ret = run(q, side, H, stop, moving, K)
                        print(f"{y} {'money' if moving else 'all  '} {side} hold{H:>2} stop{int(stop*100):>2} top{K} picks {n:>4} right {win:>5} avg/trade {avg:>6}% year {ret:>6}%", flush=True)
