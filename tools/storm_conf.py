# Confirmation entries on premarket ignitions: decide at several moments, label = outcome of a fixed exit rule.
import json, gzip, numpy as np, pandas as pd
D = '/tmp/er/elis/daily/'; man = json.load(open(D + 'full-ig1.json'))
P = pd.read_pickle('/home/claude/rk/PXf.pkl')[['s','d','dv50','pc','h','c','ret']]; g = P.groupby('s')
P['r1p'] = g.ret.shift(1); P['r20p'] = g.c.shift(1) / g.c.shift(21) - 1
P['oap'] = g.c.shift(1) / g.h.transform(lambda z: z.cummax()).groupby(P.s).shift(1)
K = {(s, d): (dv, pc, a, b, c) for s, d, dv, pc, a, b, c in zip(P.s, P.d, P.dv50, P.pc, P.r1p, P.r20p, P.oap)}; del P
OFF = {}
def off(d):
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    return OFF[d]
EX = {'t10s10': (.10, .10), 't20s10': (.20, .10), 't10s5': (.10, .05), 't5s5': (.05, .05)}
rows = []
for k, n in enumerate(man['chunks']):
    c = json.loads(gzip.decompress(b''.join(open(D + f'full-ig1-c{k}.part{i}', 'rb').read() for i in range(n))))
    for key, r in c.items():
        s, d = key.split('|'); kk = K.get((s, d))
        if kk is None: continue
        dv, pcd, r1p, r20p, oap = kk; pc = r['pc']
        if not (pcd > 0 and abs(pcd / pc - 1) < .03 and dv > 0): continue
        a = np.asarray(r['m'], float)
        if a.ndim != 2 or a.shape[1] < 7: continue
        a = a[np.argsort(a[:, 0])]
        if len(a) < 10: continue
        et = a[:, 0] % 1440 + off(d); ti = r['ign'] // 60000; ige = (ti % 1440) + off(d)
        cumdv = np.cumsum(a[:, 4] * a[:, 5]); cumhi = np.maximum.accumulate(a[:, 2])
        for tag, tdec in (('ign', ige), ('930', 570), ('945', 585), ('1000', 600)):
            if tdec < ige: continue
            j = np.searchsorted(et, tdec)          # first bar at/after the decision minute
            if j < 1 or j >= len(a) - 2: continue
            b = j - 1; px = a[b, 4]; e = a[j, 1] * 1.01
            b5 = np.searchsorted(et, et[b] - 5); b15 = np.searchsorted(et, et[b] - 15)
            f = dict(s=s, d=d, y=d[:4], when=tag, tdec=tdec, lvl=px / pc - 1, fromhi=px / cumhi[b] - 1, hi=cumhi[b] / pc - 1,
                     dvr=cumdv[b] / dv, r5=px / a[b5, 4] - 1, r15=px / a[b15, 4] - 1, sinceign=tdec - ige, lp=np.log(pc), ldv=np.log1p(dv),
                     ntr=a[:b + 1, 6].sum(), r1p=r1p, r20p=r20p, oap=oap, vlast=a[max(0, b - 4):b + 1, 5].sum() / max(1, a[:b + 1, 5].mean() * 5))
            path = a[j:, 1:5]
            for nm, (tg, st) in EX.items():
                out = None
                for o, h, l, cc in path:
                    if l <= e * (1 - st): out = min(o, e * (1 - st)) * .995; break
                    if h >= e * (1 + tg): out = e * (1 + tg); break
                if out is None: out = path[-1, 3]
                f[nm] = out / e - 1 - .006
            f['mfe'] = path[:, 1].max() / e - 1
            rows.append(f)
X = pd.DataFrame(rows); X.to_pickle('/home/claude/rk/conf.pkl'); print(X.shape, X.when.value_counts().to_dict())
