# Rocket = the tail of Model 2: ORB entry on gap-up stocks in play, held for 2x/3x. One row per stock-day with the path stats.
import pandas as pd, numpy as np, pickle
PX = pd.read_pickle('PXf.pkl'); PX = PX[PX.gap >= 0.08]
K = {(s, d): r for s, d, r in zip(PX.s, PX.d, PX[['pc', 'gap', 'dv50', 'v50', 'c', 'h', 'c1', 'h1', 'o1', 'l1', 'c2', 'h2', 'c3', 'h3']].values)}
del PX
MB = pickle.load(open('MB.pkl', 'rb'))
OFF = {}
def off(d):
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    return OFF[d]
out = []
for key, a in MB.items():
    s, d = key.split('|'); r = K.get((s, d))
    if r is None: continue
    pc, gap, dv50, v50, dc, dh, c1, h1, o1, l1, c2, h2, c3, h3 = r
    if not (pc > 0 and v50 > 0): continue
    t = a[:, 0] + off(d); a = a[np.argsort(t)]; t = np.sort(t)
    pre = a[(t >= 240) & (t < 570)]; reg = a[(t >= 570) & (t < 960)]; tr = t[(t >= 570) & (t < 960)]
    if len(reg) < 30: continue
    orb = reg[tr < 575]
    if not len(orb): continue
    hi, lo = orb[:, 2].max(), orb[:, 3].min()
    j = np.where((tr >= 575) & (tr < 690) & (reg[:, 2] > hi))[0]
    row = dict(s=s, d=d, y=d[:4], pc=pc, gap=gap, dv50=dv50, rvol=pre[:, 5].sum() / v50, pmhi=pre[:, 2].max() / pc - 1 if len(pre) else np.nan,
               pmtr=pre[:, 6].sum() if len(pre) else 0, o=reg[0, 1], orh=hi, orl=lo, orv=orb[:, 5].sum() / v50, dc=dc, dh=dh, c1=c1, h1=h1, o1=o1, l1=l1, c2=c2, h2=h2, c3=c3, h3=h3)
    if len(j) and hi > lo:
        i = j[0]; e = max(reg[i, 1], hi + 0.01); P = reg[i:]; PT = tr[i:]
        row.update(et=PT[0], e=e, risk=(e - lo) / e)
        # first time each level is touched vs the stop, and the close at 15:55
        lows, highs = P[:, 3], P[:, 2]
        stop_i = np.where(lows <= lo)[0]; si = stop_i[0] if len(stop_i) else 10**9
        for x in (0.2, 0.3, 0.5, 1.0, 2.0):
            hit = np.where(highs >= e * (1 + x))[0]; hi_ = hit[0] if len(hit) else 10**9
            row[f't{int(x*100)}'] = hi_ < si if hi_ < 10**9 else False     # reached +x before the stop
        cl = P[PT < 955]; row['xc'] = (P[PT >= 955][0, 1] if (PT >= 955).any() else P[-1, 4]) / e - 1
        row['stopped'] = si < 10**9
        row['xstop'] = (min(P[si, 0], lo) if si < 10**9 else np.nan) / e - 1     # realistic stop fill: bar open if it gapped through
        # 10:30 / 12:00 time exits (stop first)
        for tt in (630, 720):
            k = np.where(PT >= tt)[0]; k = k[0] if len(k) else len(P) - 1
            row[f'x{tt}'] = (lo / e - 1) if si <= k else P[k, 0] / e - 1; row['mfe'] = highs[:si + 1].max() / e - 1 if si < 10**9 else highs.max() / e - 1
        row['dayc'] = dc / e - 1
    out.append(row)
X = pd.DataFrame(out); X.to_pickle('orbxf.pkl'); print(X.shape, X.e.notna().sum())
