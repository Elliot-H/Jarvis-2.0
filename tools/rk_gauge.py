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

def gauge_sim(sd, ty, per_m, frac, maxopen, cost=.04, mode='avg', look=60):
    Zall = pd.concat([pd.read_pickle(f'rk_gbm_big3_{sd}_{y}.pkl') for y in ('2024','2025','2026')]).sort_values(['d','sc'], ascending=[True, False])
    # paper outcome of every alert (first per stock per 30d), known only after its exit day
    last = {}; paper = []
    for s_, d in zip(Zall.s, Zall.d):
        if s_ in last and (pd.Timestamp(d) - pd.Timestamp(last[s_])).days < 30: continue
        last[s_] = d; w = min(.6, max(.25, 5 * (RG.get((s_, d)) or .1))); r, k = ride_w(s_, d, w)
        if np.isnan(r): continue
        xi = min(np.searchsorted(td, d) + 1 + k, len(td) - 1); paper.append((td[xi], r))
    paper.sort(); pd_ = np.array([p[0] for p in paper]); pr = np.array([p[1] for p in paper])
    Z = Zall[Zall.d.str[:4] == ty]
    eq = 1.; peak = 1.; mdd = 0; per = {}; lastb = {}; rets = []; openq = []
    for s_, d in zip(Z.s, Z.d):
        m = d[:7]
        if per.get(m, 0) >= per_m: continue
        if s_ in lastb and (pd.Timestamp(d) - pd.Timestamp(lastb[s_])).days < 30: continue
        lo = td[max(0, np.searchsorted(td, d) - look)]; sel = (pd_ < d) & (pd_ >= lo)
        if sel.sum() < 10: continue
        g_ = pr[sel].mean() if mode == 'avg' else (pr[sel] >= 2).mean()
        if (mode == 'avg' and g_ <= 0) or (mode == 'x3' and g_ < .10): continue
        openq = [x for x in openq if x > d]
        if len(openq) >= maxopen: continue
        w = min(.6, max(.25, 5 * (RG.get((s_, d)) or .1))); r, k = ride_w(s_, d, w)
        if np.isnan(r): continue
        per[m] = per.get(m, 0) + 1; lastb[s_] = d
        openq.append(td[min(np.searchsorted(td, d) + 1 + k, len(td) - 1)])
        rets.append(r); eq *= 1 + frac * (r - cost); peak = max(peak, eq); mdd = max(mdd, 1 - eq / peak)
    a = np.array(rets); return f"{(eq-1)*100:+.0f}%(dd{mdd*100:.0f},n{len(a)},avg{(np.mean(a)*100 if len(a) else 0):+.0f})"
for nm, pm, fr, mo in (('2/mo 1/4', 2, .25, 4), ('12/mo 1/20', 12, .05, 20)):
    for mode in ('avg', 'x3'):
        for look in (40, 60):
            out = [gauge_sim(sd, ty, pm, fr, mo, .04, mode, look) for sd in (1, 11) for ty in ('2024', '2025', '2026')]
            print(f'{nm:11s} gauge {mode} {look}d  set1: ' + ' '.join(out[:3]) + ' | set11: ' + ' '.join(out[3:]), flush=True)
