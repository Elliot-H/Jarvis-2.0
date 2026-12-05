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
for cost in (.02, .06):
    print(f'--- trading cost {int(cost*100)}% round trip ---')
    for sd in (1, 11):
        row = []
        for ty in ('2024', '2025', '2026'):
            Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values(['d', 'sc'], ascending=[True, False])
            eq = 1.; peak = 1.; mdd = 0; per = {}; last = {}; rets = []; mults = []
            # open positions tracked by exit day so cash can't exceed the book: 1/4 per trade, at most 4 open
            openq = []
            for s, d, scv in zip(Z.s, Z.d, Z.sc):
                m = d[:7]
                if per.get(m, 0) >= 2: continue
                if s in last and (pd.Timestamp(d) - pd.Timestamp(last[s])).days < 30: continue
                openq = [x for x in openq if x > d]
                if len(openq) >= 4: continue
                w = min(.6, max(.25, 5 * (RG.get((s, d)) or .1)))
                r, k = ride_w(s, d, w)
                if np.isnan(r): continue
                per[m] = per.get(m, 0) + 1; last[s] = d
                xi = min(np.searchsorted(td, d) + 1 + k, len(td) - 1); openq.append(td[xi])
                rets.append(r); eq *= 1 + .25 * (r - cost); peak = max(peak, eq); mdd = max(mdd, 1 - eq / peak)
            a = np.array(rets)
            row.append(f'{ty}: trades {len(a)} wins {np.mean(a > 0)*100:.0f}% avg {np.mean(a)*100:+.0f}% median {np.median(a)*100:+.0f}% '
                       f'+100%+: {int((a >= 1).sum())} +200%+: {int((a >= 2).sum())} | book {(eq-1)*100:+.0f}% worst drop {mdd*100:.0f}%')
        print(f'set {sd}:\n  ' + '\n  '.join(row), flush=True)
