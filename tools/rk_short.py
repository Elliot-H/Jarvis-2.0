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

U3 = pd.read_pickle('rk_U.pkl')[['s','d','offath','logdv','ret20','n_all5','si_dtc']]; INF = {(a,b): (c,d_,e,f,g) for a,b,c,d_,e,f,g in zip(U3.s,U3.d,U3.offath,U3.logdv,U3.ret20,U3.n_all5,U3.si_dtc)}; del U3
def sim(sd, ty, per_m, frac, maxopen, filt=None, cost=.04, wmul=5):
    Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values(['d', 'sc'], ascending=[True, False])
    eq = 1.; peak = 1.; mdd = 0; per = {}; last = {}; rets = []; openq = []
    for s, d in zip(Z.s, Z.d):
        m = d[:7]
        if per.get(m, 0) >= per_m: continue
        if s in last and (pd.Timestamp(d) - pd.Timestamp(last[s])).days < 30: continue
        if filt and not filt(INF.get((s, d), (np.nan,)*5)): continue
        openq = [x for x in openq if x > d]
        if len(openq) >= maxopen: continue
        w = min(.6, max(.25, wmul * (RG.get((s, d)) or .1)))
        r, k = ride_w(s, d, w)
        if np.isnan(r): continue
        per[m] = per.get(m, 0) + 1; last[s] = d
        openq.append(td[min(np.searchsorted(td, d) + 1 + k, len(td) - 1)])
        rets.append(r); eq *= 1 + frac * (r - cost); peak = max(peak, eq); mdd = max(mdd, 1 - eq / peak)
    a = np.array(rets); return (eq - 1) * 100, mdd * 100, len(a), (np.mean(a) * 100 if len(a) else np.nan)

def ride_tp(s, d, tp, sl, N):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i + N]
    if len(P) < 2: return np.nan, 0
    e = P[0, 0]
    for k, (o, h, l, c) in enumerate(P):
        if k and o <= e * (1 - sl): return o / e - 1, k
        if k and o >= e * (1 + tp): return o / e - 1, k
        if l <= e * (1 - sl): return -sl, k
        if h >= e * (1 + tp): return tp, k
    return P[-1, 3] / e - 1, len(P)
def sim2(sd, ty, per_m, frac, maxopen, tp, sl, N, cost=.04):
    Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values(['d', 'sc'], ascending=[True, False])
    eq = 1.; pk = 1.; mdd = 0; per = {}; last = {}; rets = []; openq = []
    for s_, d in zip(Z.s, Z.d):
        m = d[:7]
        if per.get(m, 0) >= per_m: continue
        if s_ in last and (pd.Timestamp(d) - pd.Timestamp(last[s_])).days < 30: continue
        openq = [x for x in openq if x > d]
        if len(openq) >= maxopen: continue
        r, k = ride_tp(s_, d, tp, sl, N)
        if np.isnan(r): continue
        per[m] = per.get(m, 0) + 1; last[s_] = d; openq.append(td[min(np.searchsorted(td, d) + 1 + k, len(td) - 1)])
        rets.append(r); eq *= 1 + frac * (r - cost); pk = max(pk, eq); mdd = max(mdd, 1 - eq / pk)
    a = np.array(rets); return f"{(eq-1)*100:+.0f}%(n{len(a)},w{np.mean(a>0)*100:.0f})"
for pm, fr, mo in ((2, .25, 4), (12, .05, 20)):
    for tp in (.3, .5, 1.0):
        for sl in (.15, .25):
            for N in (5, 10, 20):
                out = [sim2(sd, ty, pm, fr, mo, tp, sl, N) for sd in (1, 11) for ty in ('2024', '2025', '2026')]
                ok = all(o.startswith('+') and not o.startswith('+0%') for o in out)
                print(f"{'PASS ' if ok else '     '}{pm}/mo tp{int(tp*100)} sl{int(sl*100)} hold{N}: set1 " + ' '.join(out[:3]) + ' | set11 ' + ' '.join(out[3:]), flush=True)
