import pandas as pd, numpy as np
PX = pd.read_pickle('rk_PX.pkl'); tdays = np.array(sorted(PX.d.unique())); del PX
def book(Z, cost=.06, frac=.25, per_m=2, look=6, thr=0.0, brake=True):
    eq=1.; held={}; per={}; fin=[]
    for s,d,r in zip(Z.s.values,Z.d.values,Z.ret.values):
        m=d[:7]
        if per.get(m,0)>=per_m or np.isnan(r) or held.get(s,'')>d: continue
        done=[x for x in fin if x[0]<=d][-look:]
        if brake and len(done)>=look and np.mean([x[1] for x in done]) < thr:
            # paper-track this pick so the brake can release, but do not bet
            x=tdays[min(np.searchsorted(tdays,d)+60,len(tdays)-1)]; fin.append((x,r-cost)); fin.sort(); held[s]=x; per[m]=per.get(m,0)+1; continue
        x=tdays[min(np.searchsorted(tdays,d)+60,len(tdays)-1)]; held[s]=x; per[m]=per.get(m,0)+1; eq*=1+frac*(r-cost); fin.append((x,r-cost)); fin.sort()
    return (eq-1)*100
for pre in ('rk_gbm_lab','rk_gbm2_lab'):
  for look,thr,br in ((6,0,False),(4,0,True),(6,0,True),(8,0,True),(6,-.1,True)):
    row=[]
    for sd in (1,11,21):
        for ty in ('2024','2025','2026'):
            Z=pd.read_pickle(f'{pre}_{sd}_{ty}.pkl').sort_values(['d','sc'],ascending=[True,False]); row.append(book(Z,look=look,thr=thr,brake=br))
    print(pre, 'brake' if br else 'none ', look, thr, ' | '.join(' '.join(f'{v:+.0f}%' for v in row[i:i+3]) for i in (0,3,6)), flush=True)
