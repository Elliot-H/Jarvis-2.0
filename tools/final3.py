import pandas as pd, numpy as np, lightgbm as lgb, json
src = open('honest.py').read().split("P = dict(")[0]; exec(src)
ret20 = (J.c20 / J.o1 - 1)
labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna()), 'reg': ret20.clip(-0.5, 1.0)}
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7)
def node(n):
    if 'leaf_value' in n: return n['leaf_value']
    return [n['split_feature'], n['threshold'], 1 if n['default_left'] else 0, {'None': 0, 'Zero': 1, 'NaN': 2}[n['missing_type']], node(n['left_child']), node(n['right_child'])]
last = D.d.max(); sel = D.d == last; chk = pd.DataFrame({'s': D.s[sel].values})
for name, l in labs.items():
    tr = l.notna(); m = lgb.train({**P, 'objective': 'regression' if name == 'reg' else 'binary'}, lgb.Dataset(X[tr], l[tr]), 300)
    dm = m.dump_model()
    json.dump(dict(kind='lightgbm-regression' if name == 'reg' else 'lightgbm-binary', target=name, features=list(X.columns), trainedThrough=str(D.d[tr].max()), rows=int(tr.sum()), trees=[node(t['tree_structure']) for t in dm['tree_info']]), open(f'swing20-{name}.json', 'w'), separators=(',', ':'))
    chk[name] = m.predict(X[sel]); print(name, 'trained through', D.d[tr].max(), flush=True)
chk['vol20'] = X.vol20[sel].values; chk['range'] = X.range[sel].values
c = pd.concat([chk.sort_values(k, ascending=False).head(40) for k in ['up', 'big', 'reg']]).drop_duplicates('s')
c['combo'] = c.up.rank(pct=True) + c.big.rank(pct=True)
pk = c[(c.up >= .5) & (c.vol20 >= .02) & (c.range >= .015)].sort_values('combo', ascending=False)
print('PICK', last, pk[['s', 'up', 'big', 'reg', 'combo']].head(5).round(4).values.tolist())
chk.to_csv('swing20-check3.csv', index=False)
