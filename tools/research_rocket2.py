# Elis rule research: honest data (full history incl. crashes), walk-forward models, rules chosen on 2024-2025, 2026 blind.
import pandas as pd, numpy as np, lightgbm as lgb, json, pickle
src = open('honest.py').read().split("P = dict(")[0]; exec(src)
import subprocess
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
X['list_age'] = ((pd.to_datetime(D.d) - pd.to_datetime(D.s.map(ld), errors='coerce')).dt.days / 365).astype('float32')
F = F.reset_index(drop=True); Fi = F.set_index(['d', 's']).index
pos = pd.Series(np.arange(len(F)), index=Fi)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
ret20 = (J.c20 / J.o1 - 1)
labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
gF_ = F.groupby('s')['h']
for N_ in (10, 20):
    hm_ = pd.concat([gF_.shift(-k) for k in range(1, N_ + 1)], axis=1).max(axis=1, skipna=False).astype('float32')
    H_ = D[['d', 's']].merge(F[['d', 's']].assign(hm=hm_.values), on=['d', 's'], how='left'); H_.index = D.index
    for X_ in ((0.06, 0.10) if N_ == 10 else (0.10, 0.15)):
        labs[f't{int(X_*100)}_{N_}'] = (H_.hm >= J.o1 * (1 + X_)).astype(float).where(H_.hm.notna() & J.o1.notna())
        print(f't{int(X_*100)}_{N_} rate', round(float(labs[f"t{int(X_*100)}_{N_}"].mean()) * 100, 1), flush=True)


import gzip as gzr, json as jsr
shr = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
mr = jsr.loads(shr('elis/daily/full-sp1.json')); spl = []
for k_, n_ in enumerate(mr['chunks']):
    for s_, rows_ in jsr.loads(gzr.decompress(b''.join(shr(f'elis/daily/full-sp1-c{k_}.part{i_}') for i_ in range(n_)))).items():
        for r_ in rows_:
            if r_[0]: spl.append((s_, pd.Timestamp(r_[0])))
SPL = pd.DataFrame(spl, columns=['s', 'k']).sort_values('k'); print('splits', len(SPL), flush=True)
gF = F.groupby('s'); hn = gF['h'].shift(-1)
F['hi60'] = hn.groupby(F.s).transform(lambda x: x[::-1].rolling(60, min_periods=1).max()[::-1]).astype('float32')
H60 = D[['d', 's']].merge(F[['d', 's', 'hi60']], on=['d', 's'], how='left'); H60.index = D.index
# drop rows whose next 90 calendar days contain a split (unadjusted prices would fake a rocket)
L_ = D[['d', 's']].copy(); L_['dt'] = pd.to_datetime(L_.d); L_['_i'] = L_.index
M_ = pd.merge_asof(L_.sort_values('dt'), SPL, left_on='dt', right_on='k', by='s', direction='forward').set_index('_i').reindex(D.index)
clean = ~((M_.k - pd.to_datetime(D.d)).dt.days <= 90)
mult = H60.hi60 / J.o1
labs = {'r2': (mult >= 2).astype(float).where(mult.notna() & clean), 'r4': (mult >= 4).astype(float).where(mult.notna() & clean)}
print('rocket rates', {k: round(float(v.mean()) * 100, 3) for k, v in labs.items()}, 'clean rows', round(float(clean.mean()) * 100, 1), flush=True)
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2)
out = []
import os
YRS = os.environ.get('ROCKET_YEARS', '2024,2025,2026').split(','); SEEDS = [int(x) for x in os.environ.get('ROCKET_SEEDS', '1,2,3,4,5').split(',')]
for y in YRS:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=95)).strftime('%Y-%m-%d'); cut2 = (pd.Timestamp(f'{int(y)+1}-01-01') + pd.Timedelta(days=95)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna() & clean
    stress = y < '2024'
    q = D[te][['d', 's', 'y']].copy()
    for name, l in labs.items():
        tr = l.notna() & ((D.d < cut) | ((D.d >= cut2) if stress else False))
        q[name] = np.mean([lgb.train({**P, 'objective': 'binary', 'seed': sd}, lgb.Dataset(X[tr], l[tr]), 300).predict(X[te]) for sd in SEEDS], axis=0)
    q['mult'] = mult[te].values; q['o1'] = J.o1[te].values; q['c'] = J.cnow[te].values
    out.append(q.sort_values(['d', 'r2'], ascending=[True, False]).groupby('d').head(10)); print(y, 'models done', flush=True)
R = pd.concat(out); R.to_pickle(os.environ.get('ROCKET_OUT', 'rocket_picks.pkl')); print('saved', len(R), flush=True)
