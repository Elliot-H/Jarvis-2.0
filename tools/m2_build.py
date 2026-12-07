# Rebuild research tables from the elis-reports data (partial clone in /tmp/er).
import json, gzip, numpy as np, pandas as pd, pickle, gc
D = '/tmp/er/elis/daily/'
def chunks(idn):
    m = json.load(open(D + f'full-{idn}.json'))
    for k, n in enumerate(m['chunks']):
        yield json.loads(gzip.decompress(b''.join(open(D + f'full-{idn}-c{k}.part{i}', 'rb').read() for i in range(n))))
rows = []
for c in chunks('v1'):
    for s, rs in c.items():
        for r in rs: rows.append((s, *r))
PX = pd.DataFrame(rows, columns=['s', 'd', 'o', 'h', 'l', 'c', 'v']); del rows
PX = PX.drop_duplicates(['s', 'd']).sort_values(['s', 'd']).reset_index(drop=True)
g = PX.groupby('s'); PX['pc'] = g.c.shift(1); PX['dv'] = PX.c * PX.v
PX['dv50'] = g.dv.transform(lambda z: z.shift(1).rolling(50, min_periods=20).mean())
PX['v50'] = g.v.transform(lambda z: z.shift(1).rolling(50, min_periods=20).mean())
PX['gap'] = PX.o / PX.pc - 1; PX['ret'] = PX.c / PX.pc - 1
for k in (1, 2, 3): PX[f'c{k}'] = g.c.shift(-k); PX[f'h{k}'] = g.h.shift(-k); PX[f'o{k}'] = g.o.shift(-k); PX[f'l{k}'] = g.l.shift(-k)
PX.to_pickle('/home/claude/rk/PX.pkl'); print('PX', PX.shape, PX.d.min(), PX.d.max(), flush=True)
MB = {}
for idn in ('pm1', 'pm3'):
    for c in chunks(idn):
        for k, v in c.items():
            if v: MB[k] = np.asarray(v, dtype=np.float32)
    gc.collect(); print(idn, len(MB), flush=True)
pickle.dump(MB, open('/home/claude/rk/MB.pkl', 'wb'), protocol=5)
