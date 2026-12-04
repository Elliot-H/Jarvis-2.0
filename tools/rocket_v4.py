# Rocket v2: all stocks >= $1 and >= $300k/day (incl. microcaps), own features incl. news counts; label = doubles within 60 trading days (split-clean).
import pandas as pd, numpy as np, lightgbm as lgb, json, gzip, subprocess, os
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
sh = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
def chunks(id_):
    m = json.loads(sh(f'elis/daily/full-{id_}.json'))
    for k, n in enumerate(m['chunks']): yield json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-{id_}-c{k}.part{i}') for i in range(n))))
f32 = lambda x: x.astype('float32')
F[['o', 'h', 'l', 'c', 'v']] = F[['o', 'h', 'l', 'c', 'v']].astype('float32'); import gc; gc.collect()
c, v = F.c, F.v; g = F.groupby('s')
F['o1'] = g['o'].shift(-1); F['r1'] = g['c'].pct_change()
roll = lambda x, w, fn, mp=None: x.groupby(F.s).transform(lambda z: getattr(z.rolling(w, min_periods=mp or w // 2), fn)())
F['dv50'] = f32(roll(c * v, 50, 'mean')); F['vol20'] = f32(roll(F.r1, 20, 'std')); F['range20'] = f32(roll((F.h - F.l) / c, 20, 'mean'))
for w in (5, 20, 60): F[f'ret{w}'] = f32(g['c'].pct_change(w))
F['hi252'] = f32(c / roll(F.h, 252, 'max', 120)); F['lo252'] = f32(c / roll(F.l, 252, 'min', 120)); F['hi60'] = f32(c / roll(F.h, 60, 'max'))
F['vsurge'] = f32(v / roll(v, 50, 'mean')); F['vsurge5'] = f32(roll(v, 5, 'mean') / roll(v, 50, 'mean'))
F['squeeze'] = f32(F.range20 / roll((F.h - F.l) / c, 60, 'mean')); F['logp'] = f32(np.log(c)); F['logdv'] = f32(np.log1p(F.dv50))
F['gap'] = f32(F.o / g['c'].shift(1) - 1); F['upday'] = f32(roll((F.r1 > 0).astype(float), 20, 'mean'))
# Owner's method: volume acceleration, staircase breakouts (old ceiling -> new floor), price history
lv = np.log1p(v); F['vacc'] = f32(roll(lv, 5, 'mean') - roll(lv, 20, 'mean')); F['vup'] = f32(roll((g['v'].diff() > 0).astype(float), 10, 'mean'))
ceil20 = g['h'].shift(1).groupby(F.s).transform(lambda z: z.rolling(20, min_periods=10).max())
brk = (c > ceil20).astype(float); F['brk20'] = f32(roll(brk, 20, 'mean', 10)); F['brk60'] = f32(roll(brk, 60, 'mean', 30))
lvl = ceil20.groupby(F.s).shift(5); F['floorhold'] = f32(roll(F.l, 5, 'min', 3) / lvl)
F['hlow'] = f32(roll((g['l'].diff() > 0).astype(float), 10, 'mean'))
F['brkvol'] = f32((brk * F.vsurge).groupby(F.s).transform(lambda z: z.rolling(20, min_periods=10).max()))
F['offath'] = f32(c / g['h'].cummax())
fl = {}
for j in chunks('fl1'):
    for s_, r_ in j.items():
        if r_ and r_[-1][1]: fl[s_] = float(r_[-1][1])
# listing age
ld = {}
for j in chunks('dt2'):
    for s, r in j.items():
        if r and r[0][3]: ld[s] = r[0][3]
F['age'] = f32((pd.to_datetime(F.d) - pd.to_datetime(F.s.map(ld), errors='coerce')).dt.days / 365)
# short interest (days to cover, change), available 12 days after settlement
SI = pd.read_pickle('si.pkl').drop_duplicates(['s', 'd']).sort_values(['s', 'd']); SI['si_chg'] = SI.groupby('s').si.pct_change().clip(-1, 5)
SI['avail'] = pd.to_datetime(SI.d) + pd.Timedelta(days=12)
L = F[['s', 'd']].copy(); L['dt'] = pd.to_datetime(L.d); L['_i'] = L.index
M = pd.merge_asof(L.sort_values('dt'), SI[['s', 'avail', 'si', 'dtc', 'si_chg']].sort_values('avail'), left_on='dt', right_on='avail', by='s', direction='backward').set_index('_i').reindex(F.index)
del SI, L; gc.collect()
F['si_dtc'] = f32(M.dtc); F['si_chg'] = f32(M.si_chg); F['si_v'] = f32(M.si / roll(v, 20, 'mean')); F['si_float'] = f32(M.si / F.s.map(fl))
# news counts by category over the last 5 and 20 trading days (headline before 9:30 counts for that day)
cats = ['n_fda', 'n_deal', 'n_contract', 'n_dilute', 'n_crypto', 'n_squeeze']
A = pd.read_pickle('news_agg.pkl'); td = np.array(sorted(F.d.unique())); A = A[A.d <= td[-1]]; A['d'] = td[np.searchsorted(td, A.d.values)]; A = A.groupby(['s', 'd']).sum().reset_index()
F = F.merge(A, on=['s', 'd'], how='left')
for k in cats + ['n_all']:
    F[k] = F[k].fillna(0); F[k + '5'] = f32(F.groupby('s')[k].transform(lambda z: z.rolling(5, min_periods=1).sum())); F[k + '20'] = f32(F.groupby('s')[k].transform(lambda z: z.rolling(20, min_periods=1).sum()))
# label: doubles within 60 trading days from the next open; drop windows with a split
g = F.groupby('s'); hn = g['h'].shift(-1); F['h60'] = hn.groupby(F.s).transform(lambda x: x[::-1].rolling(60, min_periods=1).max()[::-1])
spl = []; spl_rev = []
for j in chunks('sp1'):
    for s, r in j.items():
        for x in r:
            if x[0]: spl.append((s, pd.Timestamp(x[0])))
            if x[0] and x[1] and x[2] and x[1] > x[2]: spl_rev.append((s, x[0]))
SP = pd.DataFrame(spl, columns=['s', 'k']).sort_values('k'); L = F[['s', 'd']].copy(); L['dt'] = pd.to_datetime(L.d); L['_i'] = L.index
M = pd.merge_asof(L.sort_values('dt'), SP, left_on='dt', right_on='k', by='s', direction='forward').set_index('_i').reindex(F.index)
clean = ~((M.k - pd.to_datetime(F.d)).dt.days <= 90)
RSP = pd.DataFrame([(x[0], pd.Timestamp(x[1])) for x in spl_rev], columns=['s', 'k']).sort_values('k')
Mb = pd.merge_asof(L.sort_values('dt'), RSP, left_on='dt', right_on='k', by='s', direction='backward').set_index('_i').reindex(F.index)
F['rs365'] = ((pd.to_datetime(F.d) - Mb.k).dt.days <= 365)
mult = F.h60 / F.o1; F['mult'] = mult; F['lab'] = (mult >= 2).astype(float).where(mult.notna() & clean & (g.cumcount(ascending=False) >= 60))
FE = ['vacc', 'vup', 'brk20', 'brk60', 'floorhold', 'hlow', 'brkvol', 'offath', 'si_float', 'vol20', 'range20', 'ret5', 'ret20', 'ret60', 'hi252', 'lo252', 'hi60', 'vsurge', 'vsurge5', 'squeeze', 'logp', 'logdv', 'gap', 'upday', 'age', 'si_dtc', 'si_chg', 'si_v'] + [k + w for k in cats + ['n_all'] for w in ('5', '20')]
del M, L, SP, spl, mult, clean, Mb; gc.collect()
U = F.loc[(F.c >= 1) & (F.dv50 >= 3e5) & F.o1.notna() & (F.offath >= 0.2) & ~F.rs365, list(dict.fromkeys(['s', 'd', 'c', 'mult', 'lab', 'gap', 'vol20'] + FE))].copy(); del F, g; gc.collect(); U['y'] = U.d.str[:4]
print('universe rows', len(U), 'stocks', U.s.nunique(), 'rocket rate', round(float(U.lab.mean()) * 100, 2), '%', flush=True)
P = dict(objective='binary', learning_rate=0.05, num_leaves=63, min_data_in_leaf=300, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2)
SEEDS = [int(x) for x in os.environ.get('ROCKET_SEEDS', '1,2,3,4,5').split(',')]; out = []
for y in ('2023', '2024', '2025', '2026'):
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=95)).strftime('%Y-%m-%d'); cut2 = (pd.Timestamp(f'{int(y)+1}-01-01') + pd.Timedelta(days=95)).strftime('%Y-%m-%d')
    stress = y == '2023'
    tr = U.lab.notna() & ((U.d < cut) | ((U.d >= cut2) if stress else False)); te = U.y == y
    ms = [lgb.train({**P, 'seed': sd}, lgb.Dataset(U.loc[tr, FE], U.loc[tr, 'lab']), 400) for sd in SEEDS]
    q = U.loc[te, list(dict.fromkeys(['s', 'd', 'y', 'c', 'mult', 'lab', 'gap', 'vol20'] + FE))].copy(); q['score'] = np.mean([m.predict(U.loc[te, FE]) for m in ms], axis=0)
    out.append(q.sort_values(['d', 'score'], ascending=[True, False]).groupby('d').head(10))
    if y == '2026':
        imp = pd.Series(np.mean([m.feature_importance('gain') for m in ms], axis=0), index=FE).sort_values(ascending=False); print('top inputs:', imp.head(12).round(0).to_dict(), flush=True)
    print(y, 'done', flush=True)
R = pd.concat(out); R.to_pickle(os.environ.get('ROCKET_OUT', 'rocket_v3_picks.pkl'))
R['rk'] = R.groupby('d').cumcount()
for y in ('2023', '2024', '2025', '2026'):
    r = R[R.y == y]; t1 = r[r.rk == 0]
    print(y, f'top1/day doubled {t1.lab.mean()*100:.1f}%  top3 {r[r.rk < 3].lab.mean()*100:.1f}%  top10 {r.lab.mean()*100:.1f}%  (base {U[U.y == y].lab.mean()*100:.2f}%)', flush=True)
