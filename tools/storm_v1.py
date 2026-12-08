import numpy as np, pandas as pd, lightgbm as lgb
A,B=pd.read_pickle('news_feats.pkl')
P=pd.read_pickle('trees.pkl'); X=pd.read_pickle('PXf.pkl')[['s','d','o1','h1','l1','c1']]
P=P.merge(X,on=['s','d'],how='left').merge(A,on=['s','d'],how='left')
nc=[c for c in P.columns if c.startswith('n_')]; P[nc]=P[nc].fillna(0)
ok=(P.h1/P.c<5)&(P.o1/P.c>.2); P=P[ok&P.h1.notna()]
P=P[(P.ret>=.05)|(P.vs>=2)|(P.mcap<50e6)|(P.n_n>0)].copy()
P['lmc']=np.log(P.mcap); P['ldv']=np.log1p(P.dv50); P['lp']=np.log(P.c)
F=['lmc','si_sh','dtc','age','of30','of90','fl_sh','ret','r5','r20','r60','vs','oa','cir','vol20','ldv','lp']+nc
P['L1']=(P.h1>=1.3*P.c).astype(int)     # tomorrow reaches +30% over today's close
S=[]
for ty in ('2023','2024','2025','2026'):
    tr=P[P.y<ty]; te=P[P.y==ty].copy()
    m=lgb.LGBMClassifier(n_estimators=500,learning_rate=.03,num_leaves=31,min_child_samples=200,subsample=.8,subsample_freq=1,colsample_bytree=.8,verbose=-1).fit(tr[F],tr.L1)
    te['p']=m.predict_proba(te[F])[:,1]; te['rk']=te.p.rank(ascending=False); S.append(te[te.rk<=300])
T=pd.concat(S); T.to_pickle('v1_picks.pkl')
e=T.c*1.005
T['x_open']=T.o1/e-1-.006
for tg in (.1,.2,.3):
    T[f'x_t{int(tg*100)}']=np.where(T.o1>=e*(1+tg), T.o1/e-1, np.where(T.h1>=e*(1+tg), tg, T.c1/e-1))-.006   # sell at open if gapped past target, else target, else close
T['x_close']=T.c1/e-1-.006
for top in (12,24,60):
    q=T[T.rk<=top]; print(f'== top {top//12}/month')
    for c in ('x_open','x_t10','x_t20','x_t30','x_close'):
        print(f'   {c:8s}', ' | '.join(f"{y}: avg {g[c].mean()*100:+5.1f}% win {(g[c]>0).mean()*100:3.0f}%" for y,g in q.groupby('y')))
