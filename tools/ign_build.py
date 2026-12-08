# Honest re-test of Rocket premarket ignition (ig1 = complete scan 2024-26; pc and minute bars from the same Alpaca fetch).
import json, gzip, numpy as np, pandas as pd
D = '/tmp/er/elis/daily/'; m = json.load(open(D + 'full-ig1.json'))
P = pd.read_pickle('/home/claude/rk/PX.pkl')[['s', 'd', 'dv50', 'pc']]; DV = {(s, d): (v, pc) for s, d, v, pc in zip(P.s, P.d, P.dv50, P.pc)}; del P
OFF = {}
def off(d):
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    return OFF[d]
rows = []
for k, n in enumerate(m['chunks']):
    c = json.loads(gzip.decompress(b''.join(open(D + f'full-ig1-c{k}.part{i}', 'rb').read() for i in range(n))))
    for key, r in c.items():
        s, d = key.split('|'); a = np.asarray(r['m'], dtype=np.float64)
        if len(a) < 5: continue
        pc = r['pc']; ti = r['ign'] // 60000            # ignition: minute after the first bar closing >= +10%
        t = a[:, 0] % 1440 + off(d); a = a[np.argsort(a[:, 0])]; t = np.sort(t); um = a[:, 0]
        bi = np.where(um < ti)[0]
        if not len(bi): continue
        b = bi[-1]; ci = a[b, 4]; tet = t[b] + 1
        prev = np.where(um <= ti - 6)[0]; p5 = a[prev[-1], 4] if len(prev) else pc
        dvp = a[:b + 1, 4] @ a[:b + 1, 5]              # premarket $ volume up to the ignition
        nxt = np.where(um >= ti)[0]
        if not len(nxt): continue
        j = nxt[0]; e = a[j, 1] * 1.015; path = a[j:]
        hit = np.where(path[:, 2] >= 2 * e)[0]
        x2 = 1.0 if len(hit) else path[-1, 4] / e - 1     # sell 2x else last bar (11:30)
        mfe = path[:, 2].max() / e - 1
        dv50, pcd = DV.get((s, d), (np.nan, np.nan))
        rows.append(dict(s=s, d=d, y=d[:4], pc=pc, tet=tet, jump5=ci / p5 - 1, lvl=ci / pc - 1, dv50=dv50, dvp=dvp, pcd=pcd,
                         r2x=x2 - 0.02, hit2=len(hit) > 0, hit50=mfe >= .5, mfe=mfe, lag=(um[j] - ti)))
X = pd.DataFrame(rows); X.to_pickle('/home/claude/rk/ign.pkl'); print(X.shape, X.y.value_counts().to_dict())
