# Owner 2026-12-07: test the day-trading strategies others use for big gains, each with a safety tweak (fixed risk per trade, hard
# stop, max trades per day), on 1-min data for every gap-up day 2024-26 (pm1 + pm3 arrays: all days gapping >= 8%, plus all +30% days).
# Results in R (1R = the planned loss to the stop). With 1% of the account risked per trade, +0.3R a trade = +0.3% of the account.
# Rules are fixed in advance (from the published versions); only a few tweak values are chosen on 2024; 2025/26 are blind.
import pandas as pd, numpy as np, pickle
MB = pickle.load(open('pm1_arr.pkl', 'rb')); MB.update(pickle.load(open('pm3_arr.pkl', 'rb')))
P = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']); P['pc'] = P.groupby('s').c.shift(1); P['g'] = P.o / P.pc
PC = {(s, d): (pc, g) for s, d, pc, g in zip(P.s, P.d, P.pc, P.g)}; del P
UU = pd.read_pickle('rk_U.pkl')[['s', 'd', 'logdv']].sort_values(['s', 'd']); UU['ldv'] = UU.groupby('s').logdv.shift(1)
LDV = {(s, d): l for s, d, l in zip(UU.s, UU.d, UU.ldv)}; del UU
OFF = {}
def off(d):
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    return OFF[d]
COST = 0.004   # 0.2% each way (spread + fees) on the price, converted into R per trade below
def walk(bars, e, stop, tgt, tend):
    """long: from bar 0 on; stop first if both touched in one bar; exit at tend's close otherwise. returns exit price"""
    for o, h, l, c, t in bars:
        if t >= tend: return o
        if l <= stop: return min(o, stop)
        if h >= tgt: return max(o, tgt)
    return bars[-1][3] if len(bars) else e
rows = []
for key, b in MB.items():
    s, d = key.split('|'); x = PC.get((s, d))
    if not x or not x[0] or x[0] <= 0 or x[1] < 1.08: continue          # gap-up days >= 8% only (complete set)
    pc, g = x; a = b.astype(float); a[:, 0] += off(d); a = a[np.argsort(a[:, 0])]
    pre = a[(a[:, 0] >= 240) & (a[:, 0] < 570)]; reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]
    if len(reg) < 30: continue
    ldv = LDV.get((s, d), np.nan); v50 = np.expm1(ldv) / pc if ldv == ldv else np.nan
    o0 = reg[0, 1]; px = o0; rv = pre[:, 5].sum() / v50 if v50 == v50 and v50 > 0 else np.nan
    base = dict(s=s, d=d, y=d[:4], gap=g - 1, px=pc, rvol=rv, ldv=ldv)
    R = reg[:, [1, 2, 3, 4, 0]]   # o,h,l,c,t
    # 1) GAP AND GO / micro pullback (first 30 min): after a red 1-min bar, buy the break of its high; stop = that bar's low; target 2R
    for i in range(1, min(len(R), 31)):
        if R[i - 1, 3] < R[i - 1, 0] and R[i, 1] > R[i - 1, 1] and R[i - 1, 4] < 600:
            e = max(R[i, 0], R[i - 1, 1] + 0.01); st = R[i - 1, 2]; risk = e - st
            if risk <= 0 or risk / e > 0.15: break
            ex = walk(R[i:], e, st, e + 2 * risk, 630)
            rows.append(dict(base, strat='gap&go micro pullback', R=(ex - e) / risk - COST * e / risk, riskpct=risk / e)); break
    # 2) 5-min OPENING RANGE BREAKOUT: buy the break of the first 5-min high; stop = 5-min low; hold to 2R or 15:55 (Zarattini et al.)
    orb = R[R[:, 4] < 575]
    if len(orb):
        hi, lo = orb[:, 1].max(), orb[:, 2].min(); aft = R[R[:, 4] >= 575]; br = np.where(aft[:, 1] > hi)[0]
        if len(br) and aft[br[0], 4] < 690 and hi > lo:
            e = max(aft[br[0], 0], hi + 0.01); st = lo; risk = e - st
            if 0 < risk / e <= 0.2:
                ex = walk(aft[br[0]:], e, st, e + 2 * risk, 955); rows.append(dict(base, strat='5-min ORB, 2R', R=(ex - e) / risk - COST * e / risk, riskpct=risk / e))
                ex2 = walk(aft[br[0]:], e, st, e * 100, 955); rows.append(dict(base, strat='5-min ORB, hold to close', R=(ex2 - e) / risk - COST * e / risk, riskpct=risk / e))
    # 3) VWAP RECLAIM: after the open, price dips below VWAP then a 1-min close back above it before 11:00; stop = the dip low; target 2R
    cv = np.cumsum(R[:, 3] * reg[:, 5]) / np.maximum(np.cumsum(reg[:, 5]), 1)
    below = False; lowp = None
    for i in range(1, len(R)):
        if R[i, 4] >= 660: break
        if R[i, 3] < cv[i]: below = True; lowp = R[i, 2] if lowp is None else min(lowp, R[i, 2])
        elif below and R[i, 3] > cv[i] and i + 1 < len(R):
            e = R[i + 1, 0]; risk = e - lowp
            if 0 < risk / e <= 0.15:
                ex = walk(R[i + 1:], e, lowp, e + 2 * risk, 955); rows.append(dict(base, strat='VWAP reclaim, 2R', R=(ex - e) / risk - COST * e / risk, riskpct=risk / e))
            break
    # 4) SHORT the gap fade: short at 9:45 if price is below the opening price and below VWAP; stop = high of day so far; cover 2R or 15:55
    j = np.searchsorted(R[:, 4], 585)
    if j < len(R) and R[j, 0] < o0 and R[j, 0] < cv[j - 1 if j else 0]:
        e = R[j, 0]; st = R[:j, 1].max() if j else e * 1.1; risk = st - e
        if 0 < risk / e <= 0.25:
            ex = e
            for o, h, l, c, t in R[j:]:
                if t >= 955: ex = o; break
                if h >= st: ex = max(o, st); break
                if l <= e - 2 * risk: ex = min(o, e - 2 * risk); break
                ex = c
            rows.append(dict(base, strat='SHORT gap fade @9:45, 2R', R=(e - ex) / risk - COST * e / risk, riskpct=risk / e))
X = pd.DataFrame(rows); X.to_pickle('rk_daystrats.pkl')
print('gap-up days tested:', X.groupby(['s', 'd']).ngroups)
for st, z in X.groupby('strat'):
    out = []
    for y, q in z.groupby('y'):
        out.append(f"{y}: n{len(q):5d} win {np.mean(q.R > 0)*100:3.0f}% avg {q.R.mean():+.2f}R")
    print(f'{st:28s}', ' | '.join(out))
