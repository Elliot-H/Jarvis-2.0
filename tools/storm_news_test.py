import numpy as np, pandas as pd, lightgbm as lgb
A,B=pd.read_pickle('news_feats.pkl')
P=pd.read_pickle('trees.pkl'); X=pd.read_pickle('PXf.pkl')[['s','d','o1','h1','l1','c1']]
P=P.merge(X,on=['s','d'],how='left').merge(A,on=['s','d'],how='left').merge(B,on=['s','d'],how='left')
nc=[c for c in P.columns if c.startswith('n_') or c.startswith('o_')]; P[nc]=P[nc].fillna(0)
ok=(P.h1/P.c<5)&(P.o1/P.c>.2); P=P[ok&P.h1.notna()]
P=P[(P.ret>=.05)|(P.vs>=2)|(P.mcap<50e6)|(P.n_n>0)|(P.o_n>0)].copy()
P['lmc']=np.log(P.mcap); P['ldv']=np.log1p(P.dv50); P['lp']=np.log(P.c); P['gap1']=P.o1/P.c-1
F0=['lmc','si_sh','dtc','age','of30','of90','fl_sh','ret','r5','r20','r60','vs','oa','cir','vol20','ldv','lp']
FN=[c for c in nc if c.startswith('n_')]; FO=[c for c in nc if c.startswith('o_')]
bins=[-9,-.2,-1e-9,.05,.2,.5,1,2,99]; labs=['lost 20%+','lost 0-19%','+0-4%','+5-19%','+20-49%','+50-99%','2x-3x','3x+']
def chart(T,entry,nm):
    for t,v in (('how high',T.h1/entry-1),('held to close',T.c1/entry-1-.01)):
        c=(pd.cut(v,bins,labels=labs).value_counts().reindex(labs)/len(v)*100).round(0).astype(int); print(f'  {nm} {t}: avg {v.mean()*100:+.1f}% |',' '.join(f'{k}:{x}%' for k,x in c.items()))
def run(lab,F,entry_col,nm,extra=None):
    S=[]
    for ty in ('2024','2025','2026'):
        tr=P[P.y<ty]; te=P[P.y==ty].copy()
        m=lgb.LGBMClassifier(n_estimators=500,learning_rate=.03,num_leaves=31,min_child_samples=200,subsample=.8,subsample_freq=1,colsample_bytree=.8,verbose=-1).fit(tr[F],tr[lab])
        te['p']=m.predict_proba(te[F])[:,1]; S.append(te.sort_values('p',ascending=False).head(24))
    T=pd.concat(S); print(f'--- {nm}: top 2/month blind 2024-26, n{len(T)}; hit by year', T.groupby('y')[lab].mean().round(2).to_dict())
    chart(T, T[entry_col]*1.01, '')
# V1: buy at close of d; label: tomorrow touches 2x of close
P['L1']=(P.h1>=2*P.c).astype(int)
run('L1',F0,'c','V1 no news')
run('L1',F0+FN,'c','V1 + same-day news types')
# V2: overnight news known before the open, buy at open; label: +50% from open during the day
P['L2']=(P.h1>=1.5*P.o1).astype(int)
run('L2',F0+FN+FO+['gap1'],'o1','V2 overnight news + gap, buy at open')
