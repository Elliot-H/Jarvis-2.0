import pandas as pd, numpy as np
exec(open('rk_exits.py').read().split("P = {")[0])
def book2(Z, per_m, frac, maxopen, cost=.06):
    # concurrent book: cash-limited slots, equity marked at exit
    eq=1.; held={}; per={}; openq=[]
    out=[]
    for s,d,r in zip(Z.s.values,Z.d.values,Z.r.values):
        m=d[:7]; openq=[x for x in openq if x>d]
        if per.get(m,0)>=per_m or np.isnan(r) or held.get(s,'')>d or len(openq)>=maxopen: continue
        x=tdays[min(np.searchsorted(tdays,d)+60,len(tdays)-1)]; held[s]=x; openq.append(x); per[m]=per.get(m,0)+1; eq*=1+frac*(r-cost)
    return (eq-1)*100
for tp,sl,N,tr in [(1,.3,60,0),(0,.4,120,.4),(2,.4,60,.35)]:
    for per_m,frac,mo in [(2,.25,4),(4,.15,6),(6,.1,10),(10,.07,14)]:
        row=[]
        for sd in (1,11):
            for ty in ('2024','2025','2026'):
                Z=pd.read_pickle(f'rk_gbm_lab_{sd}_{ty}.pkl').sort_values(['d','sc'],ascending=[True,False]); Z=Z.groupby(Z.d.str[:7]).head(per_m*5)
                Z['r']=[trade(s,d,tp,sl,N,tr) for s,d in zip(Z.s,Z.d)]; row.append(book2(Z,per_m,frac,mo))
        print(f'exit {tp}/{sl}/{N}/{tr} {per_m}/mo at {frac}: set1 '+' '.join(f'{v:+.0f}%' for v in row[:3])+' | set2 '+' '.join(f'{v:+.0f}%' for v in row[3:]), flush=True)
