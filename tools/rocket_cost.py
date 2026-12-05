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
U = F.loc[(F.c >= 1) & (F.dv50 >= 3e5) & F.o1.notna() & (F.offath >= 0.2) & ~F.rs365, list(dict.fromkeys(['s', 'd', 'c', 'mult', 'lab', 'gap', 'vol20'] + FE))].copy(); PX = F[['s', 'd', 'o', 'h', 'l', 'c']].copy(); del F, g; gc.collect(); U['y'] = U.d.str[:4]

import itertools
U = U[U.lab.notna()].copy(); U['big'] = (U.mult >= 3)
print('rows', len(U), 'doubled', round(U.lab.mean()*100, 2), '% | tripled', round(U.big.mean()*100, 2), '%', flush=True)
# 1) COMMONALITY: what did huge movers (3x+ within 60 days) look like on the day we would have bought? (percentile of each input vs all stocks that day)
pct = U.groupby('d')[FE].rank(pct=True)
rep = pd.DataFrame({'huge movers (median pctile)': pct[U.big].median(), 'all stocks': pct.median(), 'share in top 20%': (pct[U.big] >= .8).mean()}).sort_values('huge movers (median pctile)')
rep['edge'] = (rep['huge movers (median pctile)'] - .5).abs(); print(rep.sort_values('edge', ascending=False).head(16).round(2).to_string(), flush=True)
for c in FE: U['p_' + c] = pct[c].astype('float32')
# 2) RULE SEARCH on 2023-2024 only: 2- and 3-input combos of top/bottom-percentile conditions, ranked by how often the signal doubled within 60 days
top = rep.sort_values('edge', ascending=False).head(12).index.tolist()
conds = []
for c in top:
    hi = rep.loc[c, 'huge movers (median pctile)'] > .5
    for q in ((.8, .9, .95) if hi else (.2, .1, .05)): conds.append((c, hi, q))
TR = U[U.y.isin(['2023', '2024'])]; base = TR.lab.mean()
def mask(D_, rule): 
    m_ = np.ones(len(D_), bool)
    for c, hi, q in rule: m_ &= (D_['p_' + c].values >= q) if hi else (D_['p_' + c].values <= q)
    return m_
res = []
for k in (2, 3):
    for rule in itertools.combinations(conds, k):
        if len({c for c, _, _ in rule}) < k: continue
        m_ = mask(TR, rule); n = int(m_.sum())
        if n < 300: continue
        res.append((TR.lab.values[m_].mean(), TR.big.values[m_].mean(), n, rule))
res.sort(key=lambda r: -r[0]); print(f'\nbase rate 2023-24 doubled {base*100:.1f}%; best rules found on 2023-24:', flush=True)
for p2, p3, n, rule in res[:10]: print(f'  doubled {p2*100:5.1f}%  tripled {p3*100:4.1f}%  n{n:6d}  ' + ' & '.join(f"{c} {'top' if hi else 'bottom'} {int((1-q if hi else q)*100)}%" for c, hi, q in rule), flush=True)
# 3) BLIND TEST 2025-2026 + trade simulation (buy next open, +100% target / -30% stop / 60 days, 1/4 of a $3k account, max one open per stock)
PX = PX.sort_values(['s', 'd']); idx = {s: x.reset_index(drop=True) for s, x in PX.groupby('s')}
def trade(s, d, tp=1.0, sl=.3, N=60):
    x = idx[s]; i = x.d.searchsorted(d, side='right'); p = x.iloc[i:i + N]
    if len(p) < 2: return None
    e = p.o.iloc[0]
    for k_, (o, h, l, c) in enumerate(p[['o', 'h', 'l', 'c']].itertuples(index=False)):
        if k_ and o <= e * (1 - sl): return o / e - 1, p.d.iloc[k_]
        if k_ and o >= e * (1 + tp): return o / e - 1, p.d.iloc[k_]
        if l <= e * (1 - sl): return -sl, p.d.iloc[k_]
        if h >= e * (1 + tp): return tp, p.d.iloc[k_]
    return p.c.iloc[-1] / e - 1, p.d.iloc[-1]
def sim(rule, y, per_month=2, pick='first', tp=1.0, sl=.3, frac=.25, cost=.004):
    Z = U[(U.y == y)]; Z = Z[mask(Z, rule)].sort_values('d')
    if not len(Z): return None
    Z = Z.groupby(Z.d.str[:7]).head(per_month) if pick == 'first' else (Z.groupby(Z.d.str[:7]).tail(per_month) if pick == 'last' else Z.groupby(Z.d.str[:7]).sample(n=per_month, replace=True, random_state=pick))          # first signals each month (no look-ahead)
    eq = 3000.; busy = {}; out = []
    for r in Z.itertuples():
        if busy.get(r.s, '') >= r.d: continue
        t = trade(r.s, r.d, tp, sl)
        if t is None: continue
        ret, xd = t; ret -= cost; eq *= 1 + frac * ret; busy[r.s] = xd; out.append(ret)
    a = np.array(out); return (eq / 3000 - 1) * 100, len(a), (a >= .99).mean() * 100 if len(a) else 0
print('\nBLIND 2025-2026 (rules chosen on 2023-24 only; ~2 signals/month; 1/4 per trade; +100%/-30%/60d):', flush=True)
for p2, p3, n, rule in res[:10]:
    te = U[U.y.isin(['2025', '2026'])]; m_ = mask(te, rule)
    line = ' & '.join(f"{c} {'top' if hi else 'bottom'} {int((1-q if hi else q)*100)}%" for c, hi, q in rule)
    s23, s24, s25, s26 = (sim(rule, y) for y in ('2023', '2024', '2025', '2026'))
    print(f'  {line}\n     signals doubled: train {p2*100:.1f}% -> blind {te.lab.values[m_].mean()*100:.1f}% (n{int(m_.sum())})  | trading: 2023 {s23[0]:+.0f}% ({s23[2]:.0f}% hit) 2024 {s24[0]:+.0f}% ({s24[2]:.0f}%) | BLIND 2025 {s25[0]:+.0f}% ({s25[2]:.0f}%) 2026 {s26[0]:+.0f}% ({s26[2]:.0f}%)', flush=True)


print('\nCOST STRESS (round-trip trading cost incl. spread/slippage):', flush=True)
A = (('lo252', True, .95), ('logp', False, .05), ('logdv', False, .05)); B = (('logp', False, .05), ('age', False, .05), ('si_dtc', False, .10)); C = (('lo252', True, .95), ('logp', False, .05), ('si_dtc', False, .10))
for nm, rule in (('A: bounced hard off 52w low + cheapest 5% + smallest 5% $vol', A), ('B: cheapest 5% + youngest 5% + lowest 10% days-to-cover', B), ('C: bounced off low + cheapest 5% + lowest 10% dtc', C)):
    print('  ' + nm, flush=True)
    for cost in (.004, .02, .04, .06):
        for kw_lab, kw in (('first 2/mo', {}), ('last 2/mo', dict(pick='last')), ('random 2/mo', dict(pick=3))):
            r_ = [sim(rule, y, cost=cost, **kw) for y in ('2023', '2024', '2025', '2026')]
            print(f'     cost {cost*100:.1f}% {kw_lab:11s} ' + ' '.join(f'{y}: {v[0]:+.0f}%' if v else f'{y}: -' for y, v in zip(('2023', '2024', '2025', '2026'), r_)), flush=True)
    Z = U[mask(U, rule)]; print(f'     signals: {len(Z)} total, median price ${Z.c.median():.2f}, median $vol/day ${np.exp(Z.logdv).median()/1e3:.0f}k, stocks {Z.s.nunique()}', flush=True)
