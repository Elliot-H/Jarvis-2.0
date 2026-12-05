# Insider buys, zoomed (Owner: first test too broad). Finnhub fh1 rows: [filingDate, txDate, code, change(shares), price]; no names.
import pandas as pd, numpy as np, json, gzip, subprocess
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True).stdout
m = json.loads(sh('elis/daily/full-fh1.json')); rows = []
for k, n in enumerate(m['chunks']):
    j = json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-fh1-c{k}.part{i}') for i in range(n))))
    for s, r in j.items():
        for x in r or []:
            if x[2] == 'P' and x[3] and x[3] > 0 and x[4]: rows.append((s, x[0], x[1], float(x[3]), float(x[3]) * float(x[4])))
I = pd.DataFrame(rows, columns=['s', 'f', 'tx', 'sh', 'usd']).drop_duplicates()
I['avail'] = (pd.to_datetime(I.f) + pd.Timedelta(days=1)).values.astype('datetime64[D]')
U = pd.read_pickle('rk_U3.pkl'); U = U[U.d >= '2023-01-01'][['s', 'd', 'c', 'mult', 'logp', 'lo252', 'offath', 'ret60', 'si_float']].reset_index(drop=True)
S = pd.read_pickle('rk_setup.pkl')[['s', 'd', 'sp']]; U = U.merge(S, on=['s', 'd'], how='left')
# shares outstanding (sh1) for size vs company
try:
    SH = []; mm = json.loads(sh('elis/daily/full-sh1.json'))
    for k, n in enumerate(mm['chunks']):
        j = json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-sh1-c{k}.part{i}') for i in range(n))))
        for s, r in j.items():
            v = [x[1] for x in r if x[1]]
            if v: SH.append((s, float(np.median(v))))
    SHM = dict(SH)
except Exception as e: SHM = {}; print('no shares', e)
U['dt'] = pd.to_datetime(U.d).values.astype('datetime64[D]'); pos = U.groupby('s').indices
F = {k: np.zeros(len(U), 'float32') for k in ('n10', 'n30', 'n90', 'usd30', 'sh30', 'clus14')}
for s, g in I.groupby('s'):
    if s not in pos: continue
    ix = pos[s]; t = U.dt.values[ix]; g = g.sort_values('avail'); a = g.avail.values
    cu = np.concatenate([[0], np.cumsum(g.usd.values)]); cs = np.concatenate([[0], np.cumsum(g.sh.values)])
    # distinct filing dates as a proxy for distinct insiders (no names in this feed)
    fd = np.sort(np.unique(a))
    for w, key in ((10, 'n10'), (30, 'n30'), (90, 'n90')):
        F[key][ix] = np.searchsorted(a, t, 'right') - np.searchsorted(a, t - np.timedelta64(w, 'D'), 'right')
    hi = np.searchsorted(a, t, 'right'); lo = np.searchsorted(a, t - np.timedelta64(30, 'D'), 'right')
    F['usd30'][ix] = cu[hi] - cu[lo]; F['sh30'][ix] = cs[hi] - cs[lo]
    F['clus14'][ix] = np.searchsorted(fd, t, 'right') - np.searchsorted(fd, t - np.timedelta64(14, 'D'), 'right')
for k, v in F.items(): U[k] = v
U['pct_co'] = U.sh30 / U.s.map(SHM)   # shares bought in 30d as a share of the company
U['x3'] = U.mult >= 3; U['y'] = U.d.str[:4]
U['pb'] = U.groupby('d').logp.rank(pct=True).mul(5).astype(int).clip(0, 4)
def lift(mask, nm):
    # matched: same day, same price bucket; rate with flag vs without
    t = U.assign(f=mask)
    g = t.groupby(['y', 'f']).x3.agg(['size', 'mean']).unstack('f')
    out = []
    for y in ('2023', '2024', '2025', '2026'):
        try: n1, r1, r0 = g.loc[y, ('size', True)], g.loc[y, ('mean', True)], g.loc[y, ('mean', False)]
        except KeyError: out.append(f'{y}: -'); continue
        out.append(f'{y}: n{int(n1)} {r1*100:.2f}% vs {r0*100:.2f}% (x{r1/max(r0,1e-9):.1f})')
    print(f'{nm:44s} ' + ' | '.join(out), flush=True)
lift(U.n90 > 0, 'any buy 90d (old test)')
lift(U.n10 > 0, 'buy in last 10d')
lift(U.clus14 >= 2, 'cluster: 2+ filing days within 14d')
lift(U.clus14 >= 3, 'cluster: 3+ filing days within 14d')
lift(U.pct_co >= .001, 'bought >= 0.1% of company in 30d')
lift(U.pct_co >= .005, 'bought >= 0.5% of company in 30d')
lift((U.n30 > 0) & (U.offath < .5), 'buy 30d after a 50%+ drop from high')
lift((U.n30 > 0) & (U.lo252 < .2), 'buy 30d near 52-week low')
ins = U.sp >= .98
print('--- inside the Rocket setup (top 2%) only ---')
U2 = U; U = U2[ins]
lift(U.n30 > 0, 'setup + buy 30d')
lift(U.clus14 >= 2, 'setup + cluster 2+')
lift(U.pct_co >= .001, 'setup + >=0.1% of company')
U = U2
print('--- fair check: among stocks already 50%+ below their high only ---')
U = U2[U2.offath < .5]
lift(U.n30 > 0, 'down 50%+: buy 30d vs no buy')
lift(U.pct_co >= .001, 'down 50%+: >=0.1% of company')
lift(U.pct_co >= .005, 'down 50%+: >=0.5% of company')
U = U2[U2.offath >= .5]
lift(U.pct_co >= .005, 'NOT down 50%: >=0.5% of company')
