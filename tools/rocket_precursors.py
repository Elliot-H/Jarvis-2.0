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

r2 = labs['r2']; ok = r2.notna()
cols = [c for c in ['c', 'vol20', 'range', 'ret5', 'ret20', 'ret60', 'hi52', 'lo52', 'volr', 'vsurge', 'si_dtc', 'si_adv', 'si_chg', 'list_age', 'rel_ret20', 'ind_ret20', 'breadth50', 'mkt_ret20'] if c in X.columns]
print('features found', cols)
T = X.loc[ok, cols].copy(); T['rocket'] = r2[ok].values
med = T.groupby('rocket').median().T; med.columns = ['all others', 'rockets (doubled in 60d)']
print(med.round(3).to_string())
# share of rockets vs base in simple buckets
px = J.cnow[ok]
for lo, hi in ((1, 5), (5, 10), (10, 20), (20, 1e9)):
    m_ = (px >= lo) & (px < hi); print(f'price ${lo}-{hi}: rows {m_.mean()*100:.1f}%  rocket rate {r2[ok][m_].mean()*100:.2f}%')
if 'si_adv' in T: 
    for q in (.5, .9, .97):
        v = T.si_adv.quantile(q); print(f'days-to-cover proxy >= p{int(q*100)} ({v:.1f}): rocket rate {T[T.si_adv >= v].rocket.mean()*100:.2f}%')
