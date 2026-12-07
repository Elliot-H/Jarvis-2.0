# SPEED TEST: if we saw each press release the instant it crossed the wire and bought the NEXT minute, would it pay?
# Headlines: GlobeNewswire (the wire itself) and Benzinga, with exact timestamps (news.pkl). Price: 1-min bars on all sampled
# stock-days (pm1 pops, pm2 random days, pm3 every gap-up day), weighted back to all stock-days 2024-26.
import pandas as pd, numpy as np, pickle, sys
MB = pickle.load(open('pm1_arr.pkl', 'rb')); MB.update(pickle.load(open('pm2_arr.pkl', 'rb'))); MB.update(pickle.load(open('pm3_arr.pkl', 'rb')))
P = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']); P['pc'] = P.groupby('s').c.shift(1); P['g'] = P.o / P.pc
PC = {(s, d): pc for s, d, pc in zip(P.s, P.d, P.pc)}; GAP = set(zip(P.s[P.g >= 1.08], P.d[P.g >= 1.08])); del P
W = {}
for f in ('rk_pop_ctrl.pkl', 'rk_pop_items.pkl'):
    z = pd.read_pickle(f); W.update({(s, d): w for s, d, w in zip(z.s, z.d, z.w)})
for k in GAP: W[k] = 1.0
N = pd.read_pickle('news.pkl'); N = N[N.pub.isin(['GlobeNewswire Inc.', 'Benzinga']) & (N.ntick <= 2)]
N['et'] = N.t.dt.tz_convert('America/New_York'); N['d'] = N.et.dt.strftime('%Y-%m-%d'); N['m'] = N.et.dt.hour * 60 + N.et.dt.minute
N = N[(N.d >= '2024-01-01') & (N.m >= 240) & (N.m < 930)]
N = N[[(s, d) in W and f'{s}|{d}' in MB for s, d in zip(N.s, N.d)]].sort_values('t').drop_duplicates(['s', 'd'])   # first release of the day
OFF = {}; rows = []
for s, d, m, pub, title in zip(N.s, N.d, N.m, N.pub, N.title):
    pc = PC.get((s, d))
    if not pc: continue
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    a = MB[f'{s}|{d}'].astype(float); a[:, 0] += OFF[d]; a = a[np.argsort(a[:, 0])]
    j = np.searchsorted(a[:, 0], m + 1)            # first bar at least one minute after the release
    if j >= len(a) or a[j, 0] > m + 5 or j == 0: continue
    before = a[j - 1, 4] / pc - 1 if a[j - 1, 0] >= m - 30 else 0
    e = a[j, 1] * 1.01; rest = a[j:]; rest = rest[rest[:, 0] < 960]
    if not len(rest): continue
    cl = rest[-1, 4]; ex = {}
    for tg in (0.1, 0.2, 0.5):
        for st in (0.05, 0.1, 9):
            at = np.where(rest[:, 2] >= e * (1 + tg))[0]; as_ = np.where(rest[:, 3] <= e * (1 - st))[0]
            a_t = at[0] if len(at) else 10**6; a_s = as_[0] if len(as_) else 10**6
            ex[f'x{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**6 else cl / e - 1)
    first = a[(a[:, 0] >= m) & (a[:, 0] <= m + 1)]
    jump1 = (first[:, 2].max() / a[j - 1, 4] - 1) if len(first) else 0      # how far it spiked in the release minute
    rows.append(dict(**ex, s=s, d=d, y=d[:4], w=W[(s, d)], pub=pub, m=m, before=before, jump1=jump1, peak=rest[:, 2].max() / e - 1, close_ret=cl / e - 1,
                     pre=m < 570, title=title))
X = pd.DataFrame(rows); X.to_pickle('rk_wire_X.pkl')
EXS = [c for c in X.columns if c.startswith('x') and '_' in c]
A = lambda z, c: np.average(z[c], weights=z.w)
print('releases matched', len(X), 'weighted', round(X.w.sum()))
for (y, pre), z in X.groupby(['y', 'pre']):
    best = max(((e, A(z, e) * 100 - 2) for e in EXS), key=lambda kv: kv[1])
    print(y, 'premarket' if pre else 'regular  ', f'n={len(z):5d} w={z.w.sum():7.0f} | +50% after entry {np.average(z.peak >= .5, weights=z.w)*100:4.1f}% | '
          f'hold-close {A(z, "close_ret")*100-2:+.1f}% | best exit {best[0]} {best[1]:+.1f}% | moved before entry (median) {z.before.median()*100:+.1f}%')
# only releases where the stock had NOT moved yet (<3% vs prior close in the minute before) - the true "first to know" case
Z = X[X.before.abs() < 0.03]
for y, z in Z.groupby('y'):
    best = max(((e, A(z, e) * 100 - 2) for e in EXS), key=lambda kv: kv[1])
    print(y, 'not-moved-yet', f'n={len(z)} | +50% {np.average(z.peak >= .5, weights=z.w)*100:.2f}% +20% {np.average(z.peak >= .2, weights=z.w)*100:.1f}% | best exit {best[0]} {best[1]:+.1f}% | release-minute spike median {z.jump1.median()*100:+.1f}%')
