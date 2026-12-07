# Rocket formula search on the complete ignition scan. Everything (flags, model, exit rule, size of the pick list) is chosen on 2024
# only; 2025 and 2026 are scored blind. Reports, among the stocks WE flag: profitable %, ran +20/+50/+100/+200 %, avg win/loss, avg per trade.
import pandas as pd, numpy as np, lightgbm as lgb, sys
ID = sys.argv[1] if len(sys.argv) > 1 else 'ig1'; MODE = sys.argv[2] if len(sys.argv) > 2 else 'm'   # 'm' minute entry, 's0' second entry
X = pd.read_pickle(f'rk_ign_X_{ID}.pkl')
if MODE != 'm': X = X[X[f'peak_{MODE}'].notna()].copy()
PK = 'peak_m' if MODE == 'm' else f'peak_{MODE}'; PRE = 'm' if MODE == 'm' else f'{MODE}_'
EXS = [c for c in X.columns if c.startswith(PRE) and c[len(PRE):len(PRE) + 1].isdigit()]
FE = ['cut', 'jump', 'nbars', 'vol', 'dv', 'trades', 'tr5', 'v5', 'px', 'r20', 'ldv', 'utcmin', 'news_min', 'news16', 'news7d']
if MODE != 'm': FE += ['s_n60', 's_v60', 's_ret60', 's_maxv', 's_tr60']
COST = 0.02
def report(z, ex, tag):
    r = z[ex] - COST
    if not len(z): return f'{tag}: none'
    return (f'{tag}: n {len(z)} ({len(z)/12:.1f}/mo) | profitable {np.mean(r > 0)*100:3.0f}% | ran +20% {np.mean(z[PK] >= .2)*100:3.0f}% +50% {np.mean(z[PK] >= .5)*100:3.0f}% '
            f'2x {np.mean(z[PK] >= 1)*100:3.0f}% 3x {np.mean(z[PK] >= 2)*100:3.0f}% | avg win {r[r > 0].mean()*100 if (r > 0).any() else 0:+.0f}% avg loss {r[r <= 0].mean()*100 if (r <= 0).any() else 0:+.0f}% | avg/trade {r.mean()*100:+.1f}%')
print('ALL ignitions, by year:', X.groupby('y').size().to_dict())
# model per target label, walk-forward scores for every year (2024 scored by a model trained on 2025-26, used only to pick 2024 settings)
best = None
for LAB in ('p20', 'p50', 'p100'):
    th = {'p20': .2, 'p50': .5, 'p100': 1.0}[LAB]; X[LAB] = (X[PK] >= th).astype(float); X[f'sc_{LAB}'] = np.nan
    for ty in ('2024', '2025', '2026'):
        tr = X[X.y > ty] if ty == '2024' else X[X.y < ty]; te = X.y == ty; sc = 0
        for sd in (1, 2, 3):
            m = lgb.train(dict(objective='binary', learning_rate=.03, num_leaves=15, min_child_samples=40, feature_fraction=.8, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1), lgb.Dataset(tr[FE], tr[LAB]), 400)
            sc = sc + m.predict(X.loc[te, FE]) / 3
        X.loc[te, f'sc_{LAB}'] = sc
    # pick list size and exit on 2024 only
    for top in (0.005, 0.01, 0.02, 0.05):
        z = X[X.y == '2024']; z = z[z[f'sc_{LAB}'] >= z[f'sc_{LAB}'].quantile(1 - top)]
        for ex in EXS:
            v = (z[ex] - COST).mean()
            if best is None or v > best[0]: best = (v, LAB, top, ex)
v, LAB, top, ex = best
print(f'\nCHOSEN ON 2024: model target {LAB}, top {top:.1%} of ignitions, exit {ex} (2024 avg {v*100:+.1f}%)')
for y in ('2024', '2025', '2026'):
    z = X[X.y == y]; z = z[z[f'sc_{LAB}'] >= z[f'sc_{LAB}'].quantile(1 - top)]
    print('  ' + report(z, ex, y + (' (chosen on)' if y == '2024' else ' BLIND')))
# the same pick list with every exit, to show the trade-off accuracy vs size
print('\nsame picks, other exits (2025 | 2026 blind): profitable% / avg per trade')
for e2 in EXS:
    out = []
    for y in ('2025', '2026'):
        z = X[X.y == y]; z = z[z[f'sc_{LAB}'] >= z[f'sc_{LAB}'].quantile(1 - top)]; r = z[e2] - COST; out.append(f'{np.mean(r > 0)*100:3.0f}% {r.mean()*100:+5.1f}%')
    print(f'  {e2:10s} ' + ' | '.join(out))
print('top features', pd.Series(m.feature_importance('gain'), FE).sort_values(ascending=False).head(8).round().to_dict())
X.to_pickle(f'rk_ign_scored_{ID}_{MODE}.pkl')
