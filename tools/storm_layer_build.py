# Flag layering on the Rule-B family: find flags that raise the average and win rate in EVERY choose-year (2022-24), keep, test blind 2025-26.
import pandas as pd, numpy as np
A,_=pd.read_pickle('news_feats.pkl')
P=pd.read_pickle('trees.pkl'); P=P.merge(A,on=['s','d'],how='left'); nc=[c for c in P.columns if c.startswith('n_')]; P[nc]=P[nc].fillna(0)
X=pd.read_pickle('PXf.pkl')[['s','d','o','h','l','c']].reset_index(drop=True)
X['pc']=X.groupby('s').c.shift(1); X['bad']=((X.o/X.pc>=2.5)|(X.o/X.pc<=.4)|(X.c/X.pc>=4)|(X.c/X.pc<=.25))
idx={(s,d):i for i,(s,d) in enumerate(zip(X.s,X.d))}; pos=X.groupby('s').cumcount().values; size=X.groupby('s').s.transform('size').values
O,H,L,C,BAD=(X[k].values for k in ('o','h','l','c','bad'))
def sim(i,tg=1.0,stop=.3,hold=60):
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
U=P[(P.c>=1)&(P.c<=10)&(P.ret>=.10)&(P.dv50<=2e7)].copy()
U['r']=[sim(idx.get((s,d))) for s,d in zip(U.s,U.d)]; U=U.dropna(subset=['r'])
U['win']=U.r>0; U['lmc']=np.log(U.mcap); U['gapd']=np.nan
U.to_pickle('layer_U.pkl'); print('universe rows', len(U), U.groupby('y').r.mean().round(3).to_dict())
