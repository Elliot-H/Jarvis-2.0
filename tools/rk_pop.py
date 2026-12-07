# Rocket POP study (Owner 2026-12-06: pops are same-day; read the minute chart, the volume build-up and the news).
# Every stock-day 2024-26 that ran >= +30% above the prior close (plus a 15% sample of +15..30% days, weighted back).
# Trigger = first regular-session minute the price is >= TRIG above the prior close. Features at that minute only (no look-ahead).
# Label: from the next minute's open, the high later that day reaches +50% / +100%. Walk-forward GBM by year.
import pandas as pd, numpy as np, json, gzip, subprocess, sys, pickle, os
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
ID = 'pm1'
if not os.path.exists('pm1_bars.pkl'):
    m = json.loads(sh(f'elis/daily/full-{ID}.json')); MB = {}
    for k, n in enumerate(m['chunks']):
        MB.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-{ID}-c{k}.part{i}') for i in range(n)))))
    pickle.dump(MB, open('pm1_bars.pkl', 'wb'))
MB = pickle.load(open('pm1_arr.pkl', 'rb'))
print('stock-days', len(MB), flush=True)
IT = pd.read_pickle('rk_pop_items.pkl')
PX = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']); PX['pc'] = PX.groupby('s').c.shift(1)
PC = {(s, d): (pc, o, h, c) for s, d, pc, o, h, c in zip(PX.s, PX.d, PX.pc, PX.o, PX.h, PX.c)}; del PX
UU = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20', 'logdv', 'c']].sort_values(['s', 'd'])
UU[['r20', 'ldv']] = UU.groupby('s')[['range20', 'logdv']].shift(1)   # yesterday's values only
INFO = {(s, d): (r, l) for s, d, r, l in zip(UU.s, UU.d, UU.r20, UU.ldv)}; del UU
NW = pd.read_pickle('news.pkl')[['s', 't']]; NW['u'] = NW.t.map(lambda x: x.value // 10**9) if NW.t.dtype == object else NW.t.astype('int64') // 10**9
NT = {s: np.sort(g.u.values) for s, g in NW.groupby('s')}; del NW
TRIG = float(sys.argv[1]) if len(sys.argv) > 1 else 0.15

def et_off(d):  # minutes to add to UTC minute to get ET
    return int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)

rows = []
for (s, d, w) in zip(IT.s, IT.d, IT.w):
    b = MB.get(f'{s}|{d}'); x = PC.get((s, d))
    if b is None or not x or not x[0] or x[0] <= 0: continue
    pc, dO, dH, dC = x
    a = b.astype(float); a[:, 0] += et_off(d); a = a[np.argsort(a[:, 0])]
    reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]; pre = a[a[:, 0] < 570]
    if len(reg) < 20 or abs(reg[:, 2].max() / dH - 1) > .05: continue   # minute data must agree with the daily bar
    up = np.where(reg[:, 4] >= pc * (1 + TRIG))[0]
    if not len(up): continue
    i = up[0]
    if reg[i, 0] >= 930 or i + 1 >= len(reg): continue             # no entries after 15:30
    e = reg[i + 1, 1] * 1.01                                         # next minute open + 1% slippage
    rest = reg[i + 1:]; hmax = rest[:, 2].max(); cl = reg[-1, 4]
    r20, ldv = INFO.get((s, d), (np.nan, np.nan)); v50 = np.expm1(ldv) / pc if ldv == ldv else np.nan
    t = reg[:i + 1, 0] - 570; v = reg[:i + 1, 5]; cv = v.sum(); pv = pre[:, 5].sum()
    vw = (reg[:i + 1, 4] * v).sum() / max(cv, 1)
    l5 = v[-5:].sum(); p30 = v[-35:-5].mean() * 5 if i >= 10 else np.nan
    ut = int(pd.Timestamp(d, tz='America/New_York').value // 10**9) + int(reg[i, 0]) * 60
    nt = NT.get(s, np.array([])); k = np.searchsorted(nt, ut)
    last = (ut - nt[k - 1]) / 60 if k else 1e5
    trn = reg[:i + 1, 6]
    ex = {}
    for tg in (0.2, 0.3, 0.5, 1.0):
        for st in (0.05, 0.1, 0.15, 0.25, 9):
            hit_t = np.where(rest[:, 2] >= e * (1 + tg))[0]; hit_s = np.where(rest[:, 3] <= e * (1 - st))[0]
            a_t = hit_t[0] if len(hit_t) else 10**6; a_s = hit_s[0] if len(hit_s) else 10**6
            ex[f'x{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**6 else cl / e - 1)
        for trl in (0.1, 0.2):   # trailing stop from the high since entry, after target-free run
            pk = np.maximum.accumulate(rest[:, 2]); hs = np.where(rest[:, 3] <= pk * (1 - trl))[0]
            ex[f't{int(trl*100)}'] = (pk[hs[0]] * (1 - trl) / e - 1) if len(hs) else cl / e - 1
    # first-pullback flag break: after the trigger, price pulls back >= PB from the high, then breaks that high -> buy; stop = pullback low
    for PB in (0.08, 0.15):
        hod = reg[i, 2]; low = None; ent = None
        for j in range(i + 1, len(reg)):
            if reg[j, 0] >= 930: break
            if low is None:
                if reg[j, 3] <= hod * (1 - PB): low = reg[j, 3]
                else: hod = max(hod, reg[j, 2]); continue
            low = min(low, reg[j, 3])
            if reg[j, 2] > hod * 1.002: ent = (j, max(reg[j, 1], hod * 1.002) * 1.01); break
        for tg in (0.2, 0.5, 1.0):
            kf = f'f{int(PB*100)}_{int(tg*100)}'
            if ent is None: ex[kf] = np.nan; continue
            j, ep = ent; rr = reg[j:]; at = np.where(rr[:, 2] >= ep * (1 + tg))[0]; as_ = np.where(rr[1:, 3] <= low)[0] + 1
            a_t = at[0] if len(at) else 10**6; a_s = as_[0] if len(as_) else 10**6
            ex[kf] = tg if a_t < a_s else (low / ep - 1 if a_s < 10**6 else cl / ep - 1)
    rows.append(dict(**ex, s=s, d=d, y=d[:4], w=w, e=e, hmax=hmax, cl=cl, close_ret=cl / e - 1, peak=hmax / e - 1,
        tmin=reg[i, 0] - 570, gap=reg[0, 1] / pc - 1, fromopen=reg[i, 4] / reg[0, 1] - 1, px=pc,
        rvol=(cv + pv) / v50 if v50 == v50 and v50 > 0 else np.nan, prevol=pv / v50 if v50 == v50 and v50 > 0 else np.nan,
        pretr=pre[:, 6].sum(), trades=trn.sum(), tr5=trn[-5:].sum() / max(trn.sum(), 1),
        vacc=l5 / p30 if p30 == p30 and p30 > 0 else np.nan, vwap=reg[i, 4] / vw - 1,
        mom5=reg[i, 4] / reg[max(i - 5, 0), 1] - 1, mom15=reg[i, 4] / reg[max(i - 15, 0), 1] - 1,
        prehi=pre[:, 2].max() / pc - 1 if len(pre) else 0, nhigh10=int((np.diff(np.maximum.accumulate(reg[max(i - 10, 0):i + 1, 2])) > 0).sum()),
        r20=r20, ldv=ldv, news_min=min(last, 1e5), news24=int(k - np.searchsorted(nt, ut - 86400)), news7d=int(k - np.searchsorted(nt, ut - 7 * 86400))))
X = pd.DataFrame(rows); X.to_pickle(f'rk_pop_X_{int(TRIG*100)}.pkl')
for g in (0.5, 1.0): X[f'p{int(g*100)}'] = (X.peak >= g).astype(float)
W = lambda z, c: np.average(z[c], weights=z.w)
print(f'trigger +{TRIG:.0%}: rows', len(X), 'weighted by year', X.groupby('y').w.sum().round().to_dict())
for y, z in X.groupby('y'): print(y, f'base: +50% after trigger {W(z,"p50")*100:.1f}%  +100% {W(z,"p100")*100:.1f}%  hold-to-close avg {W(z,"close_ret")*100:+.1f}%')
