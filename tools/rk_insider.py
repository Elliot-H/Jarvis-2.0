# Insider open-market buys (Finnhub fh1: [filingDate, txDate, code, change, price]) as a Rocket tell. Known from the filing date (next day).
import pandas as pd, numpy as np, json, gzip, subprocess
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True).stdout
m = json.loads(sh('elis/daily/full-fh1.json')); rows = []
for k, n in enumerate(m['chunks']):
    j = json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-fh1-c{k}.part{i}') for i in range(n))))
    for s, r in j.items():
        for x in r or []:
            if x[2] == 'P' and x[3] and x[3] > 0: rows.append((s, x[0], x[3] * (x[4] or 0)))
I = pd.DataFrame(rows, columns=['s', 'f', 'usd']); I['avail'] = pd.to_datetime(I.f) + pd.Timedelta(days=1); print('insider buys', len(I), 'stocks', I.s.nunique())
U = pd.read_pickle('rk_U.pkl')[['s', 'd', 'mult', 'lo252', 'offath']]; U = U[U.d >= '2023-01-01']; U['dt'] = pd.to_datetime(U.d)
out = np.zeros(len(U), 'float32'); usd = np.zeros(len(U), 'float32'); pos = U.groupby('s').indices
for s, g in I.groupby('s'):
    if s not in pos: continue
    ix = pos[s]; t = U.dt.values[ix]; a = np.sort(g.avail.values); cu = np.concatenate([[0], np.cumsum(g.sort_values('avail').usd.values)])
    hi = np.searchsorted(a, t, 'right'); lo = np.searchsorted(a, t - np.timedelta64(90, 'D'), 'right')
    out[ix] = hi - lo; usd[ix] = cu[hi] - cu[lo]
U['ib90'] = out; U['ibusd90'] = usd; U['y'] = U.d.str[:4]; U['x3'] = U.mult >= 3
U['b'] = pd.cut(U.ib90, [-1, 0, 1, 3, 999])
print(U.groupby(['b', 'y'], observed=True).agg(n=('x3', 'size'), x3=('x3', 'mean')).unstack('y').round(4).to_string())
U['b2'] = pd.cut(U.ibusd90, [-1, 0, 5e4, 5e5, 1e12])
print(U.groupby(['b2', 'y'], observed=True).x3.mean().unstack('y').mul(100).round(2).to_string())
U[['s', 'd', 'ib90', 'ibusd90']].to_pickle('rk_insider.pkl')
