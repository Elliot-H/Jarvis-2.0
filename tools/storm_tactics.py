# Day-trader tactics for 2x/3x movers, tested on every gap-up >= 8% day (complete set, prices on one split scale).
import pandas as pd, numpy as np, pickle, json, gzip
MB = pickle.load(open('/home/claude/rk/MB.pkl', 'rb'))
P = pd.read_pickle('/home/claude/rk/PXf.pkl')[['s','d','o','pc','dv50','v50','h']]
g = P.groupby('s'); P['hi5'] = g.h.transform(lambda z: z.shift(1).rolling(5, min_periods=3).max())
K = {(s, d): (pc, dv, v50, hi5, o) for s, d, pc, dv, v50, hi5, o in zip(P.s, P.d, P.pc, P.dv50, P.v50, P.hi5, P.o)}; del P
FL = {}
D = '/tmp/er/elis/daily/'; m = json.load(open(D + 'full-fl1.json'))
for k, n in enumerate(m['chunks']):
    for s, rows in json.loads(gzip.decompress(b''.join(open(D + f'full-fl1-c{k}.part{i}', 'rb').read() for i in range(n)))).items():
        if rows and rows[-1][1]: FL[s] = rows[-1][1]
OFF = {}
def off(d):
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    return OFF[d]
def run(a, j, e, stop, end=955):
    """from bar j (entry price e): stop at `stop`; track the best high before the stop; exits: 2x / +50% target / close"""
    out = {}; P = a[j:]; t = P[:, 0]
    st_i = np.where(P[:, 3] <= stop)[0]; si = st_i[0] if len(st_i) else 10**9
    close_i = np.where(t >= end)[0]; ci = close_i[0] if len(close_i) else len(P) - 1; si_eff = min(si, ci)
    hi = P[:si_eff + 1, 2].max() if si_eff < 10**9 else P[:, 2].max()
    out['mfe'] = hi / e - 1
    for tg in (0.2, 0.5, 1.0):
        hit = np.where(P[:, 2] >= e * (1 + tg))[0]; hi_ = hit[0] if len(hit) else 10**9
        if hi_ < si and hi_ <= ci: r = tg
        elif si <= ci: r = min(P[si, 1], stop) / e - 1
        else: r = P[ci, 1] / e - 1
        out[f'x{int(tg*100)}'] = r - 0.006
    return out
rows = []
for key, b in MB.items():
    s, d = key.split('|'); kk = K.get((s, d))
    if not kk: continue
    pc, dv, v50, hi5, o_d = kk
    if not (pc and pc > 0 and v50 and v50 > 0): continue
    a = b.astype(float); a[:, 0] += off(d); a = a[np.argsort(a[:, 0])]
    reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]
    if len(reg) < 60: continue
    o = reg[0, 1]
    if abs(o / o_d - 1) > 0.03 or o / pc - 1 < 0.08: continue          # same split scale as the daily data; gap-up >= 8%
    pre = a[(a[:, 0] >= 240) & (a[:, 0] < 570)]; rvol_pre = pre[:, 5].sum() / v50 if len(pre) else 0
    fl = FL.get(s); base = dict(s=s, d=d, y=d[:4], pc=pc, gap=o / pc - 1, dv50=dv, rvol_pre=rvol_pre, float=fl, hi5=hi5)
    cumv = np.cumsum(reg[:, 5]); t = reg[:, 0]
    # T1 BULL FLAG: impulse >= +10% in <= 5 bars, then 2-6 bar pullback holding >= 50% of the leg on lighter volume, buy the break of the pullback high (until 11:30)
    i = 0; done = False
    while i < len(reg) - 10 and not done and t[i] < 690:
        lo_i = i; best = None
        for k in range(i + 1, min(i + 6, len(reg))):
            if reg[k, 2] >= reg[lo_i, 3] * 1.10: best = k; break
        if best is None: i += 1; continue
        top = reg[best, 2]; leg = top - reg[lo_i, 3]; legvol = reg[lo_i:best + 1, 5].mean()
        for n_pb in range(2, 7):
            pb = reg[best + 1: best + 1 + n_pb]
            if len(pb) < n_pb: break
            if pb[:, 3].min() < top - 0.5 * leg or pb[:, 5].mean() > legvol: break
            nx = best + 1 + n_pb
            if nx < len(reg) and reg[nx, 2] > pb[:, 2].max():
                e = max(reg[nx, 1], pb[:, 2].max() + 0.01) * 1.005; stop = pb[:, 3].min()
                if 0 < (e - stop) / e <= 0.2:
                    r = run(reg, nx, e, stop); rot = cumv[nx] / fl if fl else np.nan
                    rows.append(dict(base, tac='bull flag', et=t[nx], risk=(e - stop) / e, rot=rot, ext=e / pc - 1, **r))
                done = True; break
        i = best + 1
    # T2 HALT-UP RESUMPTION proxy: a >= 5-minute gap in trading right after a +10% 5-minute run; buy the first bar after it; stop -10%
    for k in range(6, len(reg) - 2):
        if t[k] - t[k - 1] >= 5 and reg[k - 1, 4] >= reg[max(0, k - 6), 4] * 1.10 and t[k] < 900:
            e = reg[k, 1] * 1.01; r = run(reg, k, e, e * 0.9)
            rows.append(dict(base, tac='halt-up resume', et=t[k], risk=0.1, rot=cumv[k] / fl if fl else np.nan, ext=e / pc - 1, **r)); break
    # T3 MULTI-DAY HIGH BREAKOUT (short squeeze style): first 1-min close above the 5-day high after 9:35; stop -10%
    if hi5 and hi5 > 0:
        br = np.where((t >= 575) & (reg[:, 4] > hi5))[0]
        if len(br) and br[0] + 1 < len(reg) and t[br[0]] < 900:
            k = br[0] + 1; e = reg[k, 1] * 1.005; r = run(reg, k, e, e * 0.9)
            rows.append(dict(base, tac='5-day high breakout', et=t[k], risk=0.1, rot=cumv[k] / fl if fl else np.nan, ext=e / pc - 1, **r))
X = pd.DataFrame(rows); X.to_pickle('/home/claude/rk/tactics.pkl'); print(X.groupby(['tac','y']).size().unstack())
