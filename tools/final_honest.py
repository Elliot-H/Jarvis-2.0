import pandas as pd, numpy as np, lightgbm as lgb, json
src = open('honest.py').read().split("P = dict(")[0]
exec(src)
P = dict(objective='binary', learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7)
tr = lab.notna(); m = lgb.train(P, lgb.Dataset(X[tr], lab[tr]), num_boost_round=300)
def node(n):
    if 'leaf_value' in n: return n['leaf_value']
    return [n['split_feature'], n['threshold'], 1 if n['default_left'] else 0, {'None': 0, 'Zero': 1, 'NaN': 2}[n['missing_type']], node(n['left_child']), node(n['right_child'])]
model = dict(kind='lightgbm-binary', target='up20 honest (full history incl. crashes/delistings: close 20 trading days later above today close)', features=list(X.columns), trainedThrough=str(D.d[tr].max()), rows=int(tr.sum()), trees=[node(t['tree_structure']) for t in m.dump_model()['tree_info']])
json.dump(model, open('swing20-model.json', 'w'), separators=(',', ':'))
last = D.d.max(); sel = D.d == last; chk = X[sel].copy(); chk['s'] = D.s[sel].values; chk['p'] = m.predict(X[sel]); chk.to_csv('swing20-check.csv', index=False)
print('model', model['trainedThrough'], model['rows'], 'top picks', chk.sort_values('p', ascending=False)[['s', 'p']].head(5).values.tolist())
