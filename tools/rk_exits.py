import pandas as pd, numpy as np
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o','h','l','c']].values) for s, x in PX.groupby('s')}
tdays = np.array(sorted(PX.d.unique()))
def trade(s, d, tp, sl, N, trail):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i+N]
    if len(P) < 2: return np.nan
    e = P[0,0]; pk = e
    for k,(o,h,l,c) in enumerate(P):
        stop = max(e*(1-sl), pk*(1-trail)) if trail else e*(1-sl)
        if k and o <= stop: return o/e-1
        if tp and k and o >= e*(1+tp): return o/e-1
        if l <= stop: return stop/e-1
        if tp and h >= e*(1+tp): return tp
        pk = max(pk, h)
    return P[-1,3]/e-1
def book(Z, cost=.06, frac=.25):
    eq=1.; held={}; per={}
    for s,d,r in zip(Z.s.values,Z.d.values,Z.r.values):
        m=d[:7]
        if per.get(m,0)>=2 or np.isnan(r) or held.get(s,'')>d: continue
        held[s]=tdays[min(np.searchsorted(tdays,d)+60,len(tdays)-1)]; per[m]=per.get(m,0)+1; eq*=1+frac*(r-cost)
    return (eq-1)*100
P = {(sd,ty): pd.read_pickle(f'rk_gbm_lab_{sd}_{ty}.pkl').sort_values(['d','sc'], ascending=[True,False]) for sd in (1,11) for ty in ('2024','2025','2026')}
# only the rows a book could take matter; precompute first ~10/month per file for speed
for k in P: P[k] = P[k].groupby(P[k].d.str[:7]).head(12)
for tp, sl, N, tr in [(1,.3,60,0),(.5,.3,60,0),(2,.3,60,0),(0,.3,60,0),(1,.2,60,0),(1,.5,60,0),(0,.5,60,.35),(0,.3,60,.25),(2,.4,60,.35),(1,.3,30,0),(0,.4,120,.4),(3,.5,120,.4)]:
    row=[]
    for sd in (1,11):
        for ty in ('2024','2025','2026'):
            Z=P[(sd,ty)].copy(); Z['r']=[trade(s,d,tp,sl,N,tr) for s,d in zip(Z.s,Z.d)]; row.append(book(Z))
    print(f'tp {tp} sl {sl} hold {N} trail {tr}: set1 ' + ' '.join(f'{v:+.0f}%' for v in row[:3]) + ' | set2 ' + ' '.join(f'{v:+.0f}%' for v in row[3:]), flush=True)
