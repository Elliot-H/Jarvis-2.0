# Owner 2026-12-07: Elis's open lots cluster (ASST/MSTR/CRCL all move with crypto); one -35% stop wipes ~6 wins. Tests:
# (a) stop width 15/20/25/35% (re-check), (b) skip a pick whose 60-day daily-return correlation with any open lot is > C.
import pickle, numpy as np, pandas as pd, sys
from book import exits
PX = pd.read_pickle('rk_PX.pkl')[['s', 'd', 'c']].pivot(index='d', columns='s', values='c').sort_index()
RET = PX.pct_change(); DIX = {d: i for i, d in enumerate(RET.index)}
def corr(a, b, d):
    i = DIX.get(d)
    if i is None or a not in RET or b not in RET: return 0.0
    x = RET[a].values[max(0, i - 60):i]; y = RET[b].values[max(0, i - 60):i]; m = ~(np.isnan(x) | np.isnan(y))
    return float(np.corrcoef(x[m], y[m])[0, 1]) if m.sum() > 30 else 0.0
def run(pkl, y, sl=.35, C=None, size=1/7, brake=.08, start=80000.):
    cand, paths = pickle.load(open(pkl, 'rb'))
    cand = cand.assign(sc=cand.groupby('d').up.rank(pct=True) + 2 * cand.groupby('d').big.rank(pct=True))
    t = cand[(cand.up >= .55) & (cand.vol20 >= .02) & (cand.range >= .015)].sort_values(['d', 'sc'], ascending=[True, False])
    cal = sorted(cand.d.unique()); ci = {d: i for i, d in enumerate(cal)}; days = [d for d in cal if d[:4] == y]
    byd = {d: g for d, g in t[(t.d >= f'{int(y)-1}-12-31') & (t.d < f'{y}-12-31')].groupby('d')}
    cash = start; pos = []; peak = hi = start; pause = 0; mdd = 0; n = w = 0; skipped = 0
    for d in days:
        i = ci[d]; dprev = cal[i - 1] if i else None
        eq = lambda: cash + sum(q['q'] * (q['p'][min(i - q['i'], 19)] if not np.isnan(q['p'][min(i - q['i'], 19)]) else q['e']) for q in pos)
        E = eq()
        if pause > 0: pause -= 1
        elif E < peak * (1 - brake): pause = 5; peak = E
        if pause == 0 and dprev in byd:
            for idx, r in byd[dprev].head(5).iterrows():   # best pick; if the correlation cap blocks it, the next-best (up to 5)
                p = paths[idx]
                if np.isnan(p[0, 0]): break
                if C is not None and any(corr(r.s, q['s'], dprev) > C for q in pos): skipped += 1; continue
                k, x = exits(p, float(np.clip(.75 * r.vol20, .03, .12)), sl)
                qn = int(min(size * E, cash) / p[0, 0])
                if qn > 0: cash -= qn * p[0, 0] * 1.001; pos.append(dict(q=qn, i=i, e=p[0, 0], xi=i + k, x=x, p=p[:, 3], s=r.s))
                break
        keep = []
        for q in pos:
            if q['xi'] <= i: cash += q['q'] * q['x'] * .999; n += 1; w += q['x'] > q['e'] * 1.002
            else: keep.append(q)
        pos = keep; E = eq(); hi = max(hi, E); mdd = max(mdd, 1 - E / hi); peak = max(peak, E)
    return (E / start - 1) * 100, mdd * 100, w / max(n, 1) * 100, n, skipped
V = {'live (stop 35%)': {}, 'stop 25%': dict(sl=.25), 'stop 20%': dict(sl=.20), 'stop 15%': dict(sl=.15),
     'corr cap 0.7': dict(C=.7), 'corr cap 0.6': dict(C=.6), 'corr cap 0.5': dict(C=.5), 'corr .6 + stop 25%': dict(C=.6, sl=.25)}
print('variant              ', '   '.join(f'{p[-6:-4]}{y[2:]}' for p in ('set1.', 'setB.') for y in ('2024', '2025', '2026')), '  (return% / worst drop% / right%)')
for name, kw in V.items():
    out = []
    for pkl in ('research_live15.pkl', 'research_live15b.pkl'):
        for y in ('2024', '2025', '2026'):
            r = run(pkl, y, **kw); out.append(f'{r[0]:+4.0f}/{r[1]:2.0f}/{r[2]:2.0f}')
    print(f'{name:20s}', ' '.join(out), flush=True)
