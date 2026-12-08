# Perfect Storm via flag layering on SHORT holds: standing sell at the target catches the 1-3 day spike.
import pandas as pd, numpy as np, sys
A,_=pd.read_pickle('news_feats.pkl')
P=pd.read_pickle('trees.pkl'); P=P.merge(A,on=['s','d'],how='left'); nc=[c for c in P.columns if c.startswith('n_')]; P[nc]=P[nc].fillna(0)
X=pd.read_pickle('PXf.pkl')[['s','d','o','h','l','c']].reset_index(drop=True)
X['pc']=X.groupby('s').c.shift(1); X['bad']=((X.o/X.pc>=2.5)|(X.o/X.pc<=.4)|(X.c/X.pc>=4)|(X.c/X.pc<=.25))
idx={(s,d):i for i,(s,d) in enumerate(zip(X.s,X.d))}; pos=X.groupby('s').cumcount().values; size=X.groupby('s').s.transform('size').values
O,H,L,C,BAD=(X[k].values for k in ('o','h','l','c','bad'))
def sim(i,tg,stop,hold):
    if i is None: return np.nan
    left=size[i]-pos[i]-1
    if left<2: return np.nan
    k1=i+1; k2=i+1+min(hold,left); e=O[k1]*1.01; st=e*(1-stop); dirty=BAD[k1:k2].any()
    for t in range(k1,k2):
        if t>k1 and O[t]<=st: r=O[t]/e-1; break
        if L[t]<=st: r=-stop; break
        if H[t]>=e*(1+tg): r=(max(O[t],e*(1+tg)) if t>k1 else e*(1+tg))/e-1; break
    else: r=C[k2-1]/e-1
    r-=.02; return min(r,0) if dirty else r
U=P[(P.c>=1)&(P.c<=20)&((P.ret>=.10)|(P.vs>=3))&(P.dv50<=5e7)].copy()
ii=[idx.get((s,d)) for s,d in zip(U.s,U.d)]
for tg,stop,hold in ((1.0,.3,3),(1.0,.3,5),(.5,.2,3),(1.0,.2,5)):
    U[f'r_{int(tg*100)}_{int(stop*100)}_{hold}']=[sim(i,tg,stop,hold) for i in ii]
U['lmc']=np.log(U.mcap); U.to_pickle('storm_U.pkl'); print(len(U)); print(U.groupby('y')[[c for c in U.columns if c.startswith('r_')]].mean().round(3))
