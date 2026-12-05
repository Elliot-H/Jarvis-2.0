# Train the Rocket big3 models for tools/rocket_live.py from rk_U.pkl (tools/rk_build.py output): target = stock triples within
# 60 trading days of the next open; rows with a full, split-clean 60-day window; 3 seeds. Same settings as the walk-forward tests (rk_gbm2.py).
import pandas as pd, numpy as np, lightgbm as lgb, json, sys, os
U = pd.read_pickle(sys.argv[1] if len(sys.argv) > 1 else 'rk_U.pkl'); out = sys.argv[2] if len(sys.argv) > 2 else os.path.dirname(os.path.abspath(__file__))
FE = [c for c in U.columns if c not in ('s', 'd', 'c', 'mult', 'lab', 'ret', 'y', 'm', 'big')]
for c in ('logp', 'logdv', 'si_v', 'si_float', 'vsurge', 'ret20', 'lo252', 'age', 'si_dtc'): U['p_' + c] = U.groupby('d')[c].rank(pct=True).astype('float32'); FE.append('p_' + c)
TR = U[U.lab.notna()]; y = (TR.mult >= 3).astype(float).values; X = TR[FE].values.astype('float32')
print('rows', len(TR), 'triples', int(y.sum()), 'last labelled day', TR.d.max(), flush=True)
for k, sd in enumerate((1, 2, 3), 1):
    prm = dict(objective='binary', learning_rate=.03, num_leaves=31, min_child_samples=500, feature_fraction=.7, bagging_fraction=.7, bagging_freq=1, seed=sd, verbose=-1)
    lgb.train(prm, lgb.Dataset(X, y), 400).save_model(os.path.join(out, f'rocket_model_s{k}.txt')); print('model', k, 'saved', flush=True)
json.dump(FE, open(os.path.join(out, 'rocket_model_cols.json'), 'w'))
