import pandas as pd, numpy as np
P=pd.read_pickle('trees.pkl')[['s','d','c','dv50','ret','cir','oa','vs','mcap','age','y']]
X=pd.read_pickle('PXf.pkl')[['s','d','o','h','l','c']].reset_index(drop=True)
X['pc']=X.groupby('s').c.shift(1); X['bad']=((X.o/X.pc>=2.5)|(X.o/X.pc<=.4)|(X.c/X.pc>=4)|(X.c/X.pc<=.25))
idx={(s,d):i for i,(s,d) in enumerate(zip(X.s,X.d))}; pos=X.groupby('s').cumcount().values; size=X.groupby('s').s.transform('size').values
O,H,L,C,BAD=(X[k].values for k in ('o','h','l','c','bad'))
def sim(i,tg,stop,hold):
    left=size[i]-pos[i]-1
    if left<2: return np.nan, False
    k1=i+1; k2=i+1+min(hold,left); e=O[k1]*1.01; st=e*(1-stop); dirty=BAD[k1:k2].any()
    for t in range(k1,k2):
        if t>k1 and O[t]<=st: r=O[t]/e-1; break
        if L[t]<=st: r=-stop; break
        if H[t]>=e*(1+tg): r=(max(O[t],e*(1+tg)) if t>k1 else e*(1+tg))/e-1; break
    else: r=C[k2-1]/e-1
    r-=.02
    return (min(r,0) if dirty else r), dirty
base=(P.c>=1)&(P.c<=5)&(P.oa>=.2)&(P.ret>=.15)&(P.dv50<=5e6)&(P.cir>=.7)
for nm,m in {'Rule B':base,'Rule B + market cap < $50M':base&(P.mcap<50e6),'Rule B + market cap < $20M':base&(P.mcap<20e6)}.items():
    q=P[m]; ii=[idx.get((s,d)) for s,d in zip(q.s,q.d)]
    for tg,stop,hold in ((1.0,.3,60),(1.0,.3,20),(.5,.3,20),(1.0,.2,20)):
        r=np.array([sim(i,tg,stop,hold)[0] if i is not None else np.nan for i in ii]); y=q.y.values
        print(f'{nm:28s} sell +{int(tg*100)}% stop -{int(stop*100)}% {hold}d:', ' | '.join(f"{yy}: n{np.sum(~np.isnan(r[y==yy]))} avg {np.nanmean(r[y==yy])*100:+.1f}% w/o top3 {np.sort(r[(y==yy)&~np.isnan(r)])[:-3].mean()*100:+.1f}%" for yy in ('2022','2023','2024','2025','2026')))

q=P[base]; ii=[idx.get((s,d)) for s,d in zip(q.s,q.d)]
r=pd.Series([sim(i,1.0,.3,60)[0] if i is not None else np.nan for i in ii]).dropna()
bins=[-9,-.29,-.15,-1e-9,.2,.5,.9,9]; lab=['lost ~30% (stop)','lost 15-29%','lost 0-14%','won 0-19%','won 20-49%','won 50-89%','2x (sell order hit)']
c=(pd.cut(r,bins,labels=lab).value_counts().reindex(lab)/len(r)*100).round(0).astype(int)
print('CHART n',len(r),'avg',round(r.mean()*100,1)); print(c.to_string())
