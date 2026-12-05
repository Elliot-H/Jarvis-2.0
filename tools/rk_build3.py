# Add dilution features (offering filings of1, share counts sh1 if present) to rk_U2 -> rk_U3. A filing counts from the day AFTER its filing date.
import pandas as pd, numpy as np, json, gzip, subprocess, os, sys
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
def chunks(id_):
    m = json.loads(sh(f'elis/daily/full-{id_}.json'))
    for k, n in enumerate(m['chunks']): yield json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-{id_}-c{k}.part{i}') for i in range(n))))
U = pd.read_pickle('rk_U2.pkl')
dd = pd.to_datetime(U.d).values.astype('datetime64[D]')
OF = {}
for j in chunks('of1'):
    for s, r in j.items():
        if r: OF[s] = r
print('symbols with offering filings', len(OF), 'filings', sum(len(v) for v in OF.values()), flush=True)
cols = {k: np.zeros(len(U), 'float32') for k in ('o424_30', 'o424_90', 'o424_365', 'shelf3y', 's1_180', 'off_any_90')}
pos = U.groupby('s').indices
for s, ix in pos.items():
    r = OF.get(s)
    if not r: continue
    F = pd.DataFrame(r, columns=['d', 'f']).dropna(); F['d'] = pd.to_datetime(F.d).values.astype('datetime64[D]') + np.timedelta64(1, 'D')
    t = dd[ix]
    def cnt(mask, days):
        x = np.sort(F.d.values[mask]); return (np.searchsorted(x, t, 'right') - np.searchsorted(x, t - np.timedelta64(days, 'D'), 'right')).astype('float32')
    is424 = F.f.str.startswith('424B').values; shelf = F.f.isin(['S-3', 'F-3', 'S-3ASR']).values; s1 = F.f.isin(['S-1', 'F-1', 'S-1/A']).values
    cols['o424_30'][ix] = cnt(is424, 30); cols['o424_90'][ix] = cnt(is424, 90); cols['o424_365'][ix] = cnt(is424, 365)
    cols['shelf3y'][ix] = cnt(shelf, 1095); cols['s1_180'][ix] = cnt(s1, 180); cols['off_any_90'][ix] = cnt(np.ones(len(F), bool), 90)
for k, v in cols.items(): U[k] = v
try:
    SH = []
    for j in chunks('sh1'):
        for s, r in j.items():
            for x in r:
                if x[1]: SH.append((s, x[0], float(x[1])))
    SH = pd.DataFrame(SH, columns=['s', 'k', 'sh']); SH['avail'] = pd.to_datetime(SH.k) + pd.Timedelta(days=1); SH = SH.sort_values('avail')
    L = U[['s', 'd']].copy(); L['dt'] = pd.to_datetime(L.d); L['_i'] = L.index
    def asof(lag):
        S2 = SH.copy(); S2['avail'] = S2.avail + pd.Timedelta(days=lag)
        return pd.merge_asof(L.sort_values('dt'), S2[['s', 'avail', 'sh']], left_on='dt', right_on='avail', by='s').set_index('_i').reindex(U.index).sh.values
    now = asof(0)
    for m, lag in ((3, 91), (6, 182), (12, 365)): U[f'shg{m}'] = (now / asof(lag) - 1).astype('float32')
    print('share-count features added', np.isfinite(U.shg6).mean(), flush=True)
except Exception as e: print('no sh1 yet:', str(e)[:80], flush=True)
U.to_pickle('rk_U3.pkl'); print('saved rk_U3', U.shape, flush=True)
# quick look: raw 60d trade of all universe rows by dilution flag and year
U['dil'] = (U.o424_90 > 0); print(U.groupby([U.d.str[:4], 'dil']).ret.agg(['size', 'mean']).unstack('dil').round(3))
