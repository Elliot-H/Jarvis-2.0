# The exact live Rocket rules on blind years: big3 walk-forward alerts (each year scored by models trained only on earlier years),
# best score first, max 2 new stocks per month, no repeat within 30 days, 1/4 of the book, ATR5 trailing stop, 120-day limit, costs.
import pandas as pd, numpy as np
exec(open('rk_ride2.py').read().split("rows = []")[0])
td = np.array(sorted(pd.read_pickle('rk_PX.pkl').d.unique()))
RNG = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20']]; RG = {(s, d): r for s, d, r in zip(RNG.s, RNG.d, RNG.range20)}; del RNG
def ride_w(s, d, w, N=120):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i + N]
    if len(P) < 2: return np.nan, 0
    e = P[0, 0]; pk = e
    for k, (o, h, l, c) in enumerate(P):
        stop = max(e * (1 - w), pk * (1 - w))
        if k and o <= stop: return o / e - 1, k
        if l <= stop: return stop / e - 1, k
        pk = max(pk, h)
    return P[-1, 3] / e - 1, len(P)

U3 = pd.read_pickle('rk_U3.pkl')[['s','d','c','o424_90','shelf3y','shg6']]; INF = {(a,b): (c,d_,e,f) for a,b,c,d_,e,f in zip(U3.s,U3.d,U3.c,U3.o424_90,U3.shelf3y,U3.shg6)}; del U3
def sim(sd, ty, per_m, frac, maxopen, filt=None, cost=.04, wmul=5):
    Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values(['d', 'sc'], ascending=[True, False])
    eq = 1.; peak = 1.; mdd = 0; per = {}; last = {}; rets = []; openq = []
    for s, d in zip(Z.s, Z.d):
        m = d[:7]
        if per.get(m, 0) >= per_m: continue
        if s in last and (pd.Timestamp(d) - pd.Timestamp(last[s])).days < 30: continue
        if filt and not filt(INF.get((s, d), (np.nan,)*4)): continue
        openq = [x for x in openq if x > d]
        if len(openq) >= maxopen: continue
        w = min(.6, max(.25, wmul * (RG.get((s, d)) or .1)))
        r, k = ride_w(s, d, w)
        if np.isnan(r): continue
        per[m] = per.get(m, 0) + 1; last[s] = d
        openq.append(td[min(np.searchsorted(td, d) + 1 + k, len(td) - 1)])
        rets.append(r); eq *= 1 + frac * (r - cost); peak = max(peak, eq); mdd = max(mdd, 1 - eq / peak)
    a = np.array(rets); return (eq - 1) * 100, mdd * 100, len(a), (np.mean(a) * 100 if len(a) else np.nan)

V = [('live 2/mo 1/4', 2, .25, 4, None), ('2/mo price>=2', 2, .25, 4, lambda x: x[0] >= 2), ('2/mo no 424B 90d', 2, .25, 4, lambda x: not x[1] > 0),
     ('2/mo no shelf', 2, .25, 4, lambda x: not x[2] > 0), ('2/mo shares +<10% 6m', 2, .25, 4, lambda x: not x[3] > .1),
     ('2/mo all three', 2, .25, 4, lambda x: x[0] >= 2 and not x[1] > 0 and not x[3] > .1),
     ('12/mo 1/20 all three', 12, .05, 20, lambda x: x[0] >= 2 and not x[1] > 0 and not x[3] > .1)]
for nm, pm, fr, mo, fl in V:
    out = []
    for sd in (1, 11):
        for ty in ('2024', '2025', '2026'):
            b, dd, n, av = sim(sd, ty, pm, fr, mo, fl, .04); out.append(f'{b:+.0f}%(n{n},avg{av:+.0f})')
    print(f'{nm:22s} set1: ' + ' '.join(out[:3]) + ' | set11: ' + ' '.join(out[3:]), flush=True)
