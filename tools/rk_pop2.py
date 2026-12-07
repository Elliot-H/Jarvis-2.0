# WHY #2: why do 3 of 4 top picks fail? Add yesterday's daily context (float/short interest, dilution filings, share growth,
# hot-theme runs, trend) to the minute-trigger model and check precision and trade results again (walk-forward 2025, 2026).
import pandas as pd, numpy as np, lightgbm as lgb, sys
TR = sys.argv[1] if len(sys.argv) > 1 else '15'
X = pd.read_pickle(f'rk_pop_X_{TR}.pkl')
C3 = ['si_float', 'si_dtc', 'si_chg', 'age', 'turn20', 'offath', 'ret20', 'ret60', 'hi252', 'lo252', 'vsurge5', 'n_dilute20', 'n_fda20', 'n_deal20', 'n_all20', 'o424_30', 'o424_90', 'shelf3y', 's1_180', 'off_any_90', 'shg3', 'shg12']
C4 = ['g_run', 'g_run5', 'g_runfrac', 'mkt_run', 'g_run_10d']
U = pd.read_pickle('rk_U3.pkl')[['s', 'd'] + C3].merge(pd.read_pickle('rk_U4.pkl')[['s', 'd'] + C4], on=['s', 'd']).sort_values(['s', 'd'])
U[C3 + C4] = U.groupby('s')[C3 + C4].shift(1)                        # yesterday's values only
td = np.array(sorted(U.d.unique())); nxt = dict(zip(td[:-1], td[1:])); U['d'] = U.d.map(nxt)   # (shift already applied; keep same-day key)
U['d'] = U.d  # no-op for clarity
X = X.merge(pd.read_pickle('rk_U3.pkl')[['s', 'd']].assign(k=1).head(0), how='left', on=['s', 'd']) if False else X
U2 = pd.read_pickle('rk_U3.pkl')[['s', 'd'] + C3].merge(pd.read_pickle('rk_U4.pkl')[['s', 'd'] + C4], on=['s', 'd']).sort_values(['s', 'd'])
U2[C3 + C4] = U2.groupby('s')[C3 + C4].shift(1)
X = X.merge(U2, on=['s', 'd'], how='left')
# halts: gaps >= 5 minutes inside the session before the trigger are not in X; use what we have
FE0 = ['tmin', 'gap', 'fromopen', 'px', 'rvol', 'prevol', 'pretr', 'trades', 'tr5', 'vacc', 'vwap', 'mom5', 'mom15', 'prehi', 'nhigh10', 'r20', 'ldv', 'news_min', 'news24', 'news7d']
EXS = [c for c in X.columns if (c.startswith('x') and '_' in c and c[1].isdigit()) or c in ('t10', 't20')]
for LBL, FE in (('minute only', FE0), ('minute + context', FE0 + C3 + C4)):
    for TG in (0.5, 1.0):
        X['lab'] = (X.peak >= TG).astype(float)
        for ty in ('2025', '2026'):
            tr = X[X.y < ty]; te = X[X.y == ty].copy(); sc = 0
            for sd in (1, 2, 3):
                m = lgb.train(dict(objective='binary', learning_rate=.03, num_leaves=15, min_child_samples=40, feature_fraction=.8, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1), lgb.Dataset(tr[FE], tr.lab, weight=tr.w), 400)
                sc = sc + m.predict(te[FE]) / 3
            te['sc'] = sc; te = te.sort_values('sc', ascending=False); out = []
            for top in (0.005, 0.01, 0.03):
                T = te[te.w.cumsum() <= te.w.sum() * top]
                r = {e: np.average(T[e] - 0.02, weights=T.w) * 100 for e in EXS}; b = max(r.items(), key=lambda kv: kv[1])
                out.append(f'top{top*100:.1f}% n{len(T)}: hit {np.average(T.lab, weights=T.w)*100:4.1f}% best {b[0]} {b[1]:+.1f}%')
            print(f'{LBL:17s} +{int(TG*100)}% {ty} |', ' | '.join(out))
            if LBL != 'minute only' and ty == '2026' and TG == 0.5: print('   top features:', pd.Series(m.feature_importance('gain'), FE).sort_values(ascending=False).head(10).round().to_dict())
