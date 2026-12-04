import pandas as pd, numpy as np, lightgbm as lgb, json
SRC = open('honest.py').read().split("P = dict(")[0]; exec(SRC)
import gzip as gz_, json as js_
sh_ = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m_ = js_.loads(sh_('elis/daily/full-dt2.json')); sic_ = {}
for k_, n_ in enumerate(m_['chunks']):
    for s_, rows_ in js_.loads(gz_.decompress(b''.join(sh_(f'elis/daily/full-dt2-c{k_}.part{i_}') for i_ in range(n_)))).items():
        if rows_ and rows_[0][0]: sic_[s_] = str(rows_[0][0])[:2]
ind_ = D.s.map(sic_).fillna('?'); key_ = D.d + '|' + ind_
for r_ in ['ret5', 'ret20', 'ret60']:
    m2 = X[r_].groupby(key_).transform('mean'); n2 = X[r_].groupby(key_).transform('count')
    X['ind_' + r_] = m2.where(n2 >= 3).astype('float32'); X['rel_' + r_] = (X[r_] - m2).where(n2 >= 3).astype('float32')
js_.dump(sic_, open('sic2.json', 'w'))
SI = pd.read_pickle('si.pkl').drop_duplicates(['s', 'd']).sort_values(['s', 'd'])
SI['si_chg'] = SI.groupby('s')['si'].pct_change().clip(-1, 5); SI['si_chg3'] = SI.groupby('s')['si'].pct_change(3).clip(-1, 5)
SI['avail'] = (pd.to_datetime(SI.d) + pd.Timedelta(days=12))
L_ = D[['d', 's']].copy(); L_['dt'] = pd.to_datetime(L_.d); L_['_i'] = L_.index
M_ = pd.merge_asof(L_.sort_values('dt'), SI[['s', 'avail', 'si', 'dtc', 'si_chg', 'si_chg3']].sort_values('avail'), left_on='dt', right_on='avail', by='s', direction='backward').set_index('_i').reindex(D.index)
X['si_dtc'] = M_.dtc.astype('float32'); X['si_chg'] = M_.si_chg.astype('float32'); X['si_chg3'] = M_.si_chg3.astype('float32')
X['si_adv'] = (M_.si / raw.v.reindex(D.index)).astype('float32'); X['si_age'] = ((L_.dt - M_.avail).dt.days).reindex(D.index).astype('float32')
X['si_rk'] = X.assign(d=D.d).groupby('d')['si_dtc'].rank(pct=True).astype('float32')
ld = {}
for k_, n_ in enumerate(m_['chunks']):
    for s_, rows_ in js_.loads(gz_.decompress(b''.join(sh_(f'elis/daily/full-dt2-c{k_}.part{i_}') for i_ in range(n_)))).items():
        if rows_ and rows_[0][3]: ld[s_] = rows_[0][3]
js_.dump(ld, open('listdates.json', 'w'))
X['list_age'] = ((pd.to_datetime(D.d) - pd.to_datetime(D.s.map(ld), errors='coerce')).dt.days / 365).astype('float32')
labs = {}
gF_ = F.groupby('s')['h']
for N_, X_, nm_ in ((20, 0.15, 't15_20'), (10, 0.10, 't10_10')):
    hm_ = pd.concat([gF_.shift(-k) for k in range(1, N_ + 1)], axis=1).max(axis=1, skipna=False).astype('float32')
    H_ = D[['d', 's']].merge(F[['d', 's']].assign(hm=hm_.values), on=['d', 's'], how='left'); H_.index = D.index
    labs[nm_] = (H_.hm >= J.o1 * (1 + X_)).astype(float).where(H_.hm.notna() & J.o1.notna())
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, objective='binary')
def node(n):
    if 'leaf_value' in n: return n['leaf_value']
    return [n['split_feature'], n['threshold'], 1 if n['default_left'] else 0, {'None': 0, 'Zero': 1, 'NaN': 2}[n['missing_type']], node(n['left_child']), node(n['right_child'])]
last = D.d.max(); sel = D.d == last; chk = pd.DataFrame({'s': D.s[sel].values, 'vol20': X.vol20[sel].values, 'range': X.range[sel].values})
for name, l in labs.items():
    tr = l.notna(); subs = []; ps = []
    for sd in range(1, 6):
        m = lgb.train({**P, 'seed': sd}, lgb.Dataset(X[tr], l[tr]), 300); subs.append([node(t['tree_structure']) for t in m.dump_model()['tree_info']]); ps.append(m.predict(X[sel]))
    json.dump(dict(kind='lightgbm-binary-avg', target=name + ' big-move (average of 5 seeds, same 47 inputs)', features=list(X.columns), trainedThrough=str(D.d[tr].max()), rows=int(tr.sum()), ensemble=subs), open(f'swing20-{name}.json', 'w'), separators=(',', ':'))
    chk[name] = np.mean(ps, axis=0); print(name, 'done', flush=True)
c = pd.concat([chk.sort_values(k, ascending=False).head(40) for k in ['up', 'big']]).drop_duplicates('s')
c['combo'] = c.up.rank(pct=True) + c.big.rank(pct=True)
print('PICK', last, c[(c.up >= .6) & (c.vol20 >= .02) & (c.range >= .015)].sort_values('combo', ascending=False)[['s', 'up', 'big', 'combo']].head(3).round(4).values.tolist())
chk.to_csv('swing20-check5xa.csv', index=False); X[sel].assign(s=D.s[sel].values).to_csv('swing20-X5xa.csv', index=False)
