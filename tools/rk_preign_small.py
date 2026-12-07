# Owner 2026-12-06 23:09: "pretty much all wins, even 10% on a failed 2x attempt; losses minimal". Premarket ignition (first minute
# >= +10% premarket), buy the next minute (+1.5%). For each target/stop pair: a walk-forward model ranks the ignitions by the chance
# that the trade ends in profit; report win rate and average per trade (after 2% more cost) for the top picks per month, 2025/2026 blind.
import pandas as pd, numpy as np, lightgbm as lgb
X = pd.read_pickle('rk_preign_X.pkl')
FE = ['tmin', 'cut', 'vol', 'v5', 'trades', 'tr5', 'jump', 'nbars', 'px', 'r20', 'ldv', 'news_min', 'news16', 'news7d']
EX = [c for c in X.columns if c.startswith('s') and '_' in c and c[1].isdigit()] + ['x100_900', 'tr30']
res = []
for ex in EX:
    X['lab'] = ((X[ex] - 0.02) > 0).astype(float)
    for ty in ('2025', '2026'):
        tr = X[X.y < ty]; te = X[X.y == ty].copy(); sc = 0
        for sd in (1, 2, 3):
            m = lgb.train(dict(objective='binary', learning_rate=.05, num_leaves=15, min_child_samples=40, feature_fraction=.8, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1), lgb.Dataset(tr[FE], tr.lab, weight=tr.w), 200)
            sc = sc + m.predict(te[FE]) / 3
        te['sc'] = sc; te = te.sort_values('sc', ascending=False)
        for n_mo in (2, 4, 8):
            T = te[(te.w.cumsum() - te.w) < n_mo * 12]
            if T.w.sum() < 6: continue
            r = T[ex] - 0.02
            res.append(dict(exit=ex, y=ty, per_mo=n_mo, n=len(T), win=np.average(r > 0, weights=T.w) * 100, avg=np.average(r, weights=T.w) * 100,
                            worst=r.min() * 100, heavy=int((T.w > 2).sum())))
R = pd.DataFrame(res); P = R.pivot_table(index=['exit', 'per_mo'], columns='y', values=['win', 'avg']).round(1)
P.columns = [f'{a}_{b}' for a, b in P.columns]; P['minavg'] = P[['avg_2025', 'avg_2026']].min(axis=1); P['minwin'] = P[['win_2025', 'win_2026']].min(axis=1)
print(P.sort_values('minwin', ascending=False).head(12).to_string()); print(); print(P.sort_values('minavg', ascending=False).head(12).to_string())
