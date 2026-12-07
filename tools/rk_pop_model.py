# Walk-forward model on pop triggers (rk_pop_X_<trig>.pkl). Train on earlier years, test the next; 3 seeds averaged.
# Reports, per test year: hit rate (+50% / +100% after entry) and trade result (sell at target, else the close; 2% cost) for top-scored triggers.
import pandas as pd, numpy as np, lightgbm as lgb, sys
TR = sys.argv[1] if len(sys.argv) > 1 else '15'; TGT = float(sys.argv[2]) if len(sys.argv) > 2 else 0.5
X = pd.read_pickle(f'rk_pop_X_{TR}.pkl'); X['lab'] = (X.peak >= TGT).astype(float)
FE = ['tmin', 'gap', 'fromopen', 'px', 'rvol', 'prevol', 'pretr', 'trades', 'tr5', 'vacc', 'vwap', 'mom5', 'mom15', 'prehi', 'nhigh10', 'r20', 'ldv', 'news_min', 'news24', 'news7d']
EX = sys.argv[3] if len(sys.argv) > 3 else None
X['res'] = (X[EX] if EX else np.where(X.peak >= TGT, TGT, X.close_ret)) - 0.02
OUT = []
for ty in ('2025', '2026'):
    tr = X[X.y < ty]; te = X[X.y == ty].copy(); sc = np.zeros(len(te))
    for sd in (1, 2, 3):
        m = lgb.train(dict(objective='binary', learning_rate=.03, num_leaves=15, min_child_samples=40, feature_fraction=.8, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1),
                      lgb.Dataset(tr[FE], tr.lab, weight=tr.w), 400)
        sc += m.predict(te[FE]) / 3
    te['sc'] = sc; OUT.append(te)
    te = te.sort_values('sc', ascending=False); months = te.d.str[:7].nunique()
    for top in (0.01, 0.02, 0.05, 0.10):
        T = te[te.w.cumsum() <= max(te.w.sum() * top, 5)]; A = lambda v: np.average(v, weights=T.w)
        wob = np.average(T.res.values[np.argsort(T.res.values)][:-1], weights=T.w.values[np.argsort(T.res.values)][:-1])
        print(f'{ty} trig+{TR}% tgt+{TGT:.0%} top {top:4.0%} ({T.w.sum()/months:5.1f}/mo): hit {A(T.lab)*100:5.1f}% (base {np.average(te.lab, weights=te.w)*100:.1f}%) '
              f'| trade avg {A(T.res)*100:+5.1f}% win {A(T.res>0)*100:3.0f}% w/o best {wob*100:+5.1f}%')
    if ty == '2026':
        imp = pd.Series(m.feature_importance('gain'), FE).sort_values(ascending=False); print('top features:', imp.head(8).round(0).to_dict())
pd.concat(OUT).to_pickle(f'rk_pop_sc_{TR}_{int(TGT*100)}.pkl')
