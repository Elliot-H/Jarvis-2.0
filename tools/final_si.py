import pandas as pd, numpy as np, lightgbm as lgb, json
SRC = open('research_si.py').read(); exec(SRC.split("F = F.reset_index(drop=True)")[0])
ret20 = (J.c20 / J.o1 - 1); labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7, objective='binary')
def node(n):
    if 'leaf_value' in n: return n['leaf_value']
    return [n['split_feature'], n['threshold'], 1 if n['default_left'] else 0, {'None': 0, 'Zero': 1, 'NaN': 2}[n['missing_type']], node(n['left_child']), node(n['right_child'])]
last = D.d.max(); sel = D.d == last; chk = X2[sel].copy(); chk['s'] = D.s[sel].values
for name, l in labs.items():
    tr = l.notna(); m = lgb.train(P, lgb.Dataset(X2[tr], l[tr]), 300)
    json.dump(dict(kind='lightgbm-binary', target=name + ' (with short interest)', features=list(X2.columns), trainedThrough=str(D.d[tr].max()), rows=int(tr.sum()), trees=[node(t['tree_structure']) for t in m.dump_model()['tree_info']]), open(f'swing20-{name}_si.json', 'w'), separators=(',', ':'))
    chk[name] = m.predict(X2[sel])
chk.to_csv('swing20-check-si.csv', index=False)
SIraw = pd.read_pickle('si.pkl'); SIraw[SIraw.d >= '2026-04-01'].to_json('/tmp/par/si-recent.json', orient='values')
print('done', last, list(X2.columns)[-6:])
