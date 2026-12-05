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

U[['s','d','n10','n30','n90','clus14','pct_co']].to_pickle('rk_ins_feat.pkl'); print('saved')
