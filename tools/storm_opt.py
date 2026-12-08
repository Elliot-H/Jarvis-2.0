import json, gzip, numpy as np, pandas as pd, lightgbm as lgb
D='/tmp/er/elis/daily/'; m=json.load(open(D+'full-ov1.json')); R=[]
for k,n in enumerate(m['chunks']):
    d=json.loads(gzip.decompress(b''.join(open(D+f'full-ov1-c{k}.part{i}','rb').read() for i in range(n))))
    for s,v in d.items():
        for r in v.get('days') or []: R.append((s,*r))
O=pd.DataFrame(R,columns=['s','d','cv','pv','cn','pn','c30','ctr'])
wd=pd.to_datetime(O.d).dt.dayofweek; print('ov1 weekdays', wd.value_counts().sort_index().to_dict())
ds=pd.Series(pd.unique(O.d)); nx=pd.to_datetime(ds)+pd.Timedelta(days=1)
dst=nx.dt.tz_localize('America/New_York').map(lambda t:t.utcoffset().total_seconds()==-4*3600)
if (wd==6).mean()>0.05: O['d']=O.d.map(dict(zip(ds,np.where(dst,nx.dt.strftime('%Y-%m-%d'),ds)))); print('ov1 dates fixed')
O=O.groupby(['s','d'],as_index=False).sum()
P=pd.read_pickle('/home/claude/rk/trees.pkl'); X=pd.read_pickle('/home/claude/rk/PXf.pkl')[['s','d','o1','h1','l1','c1']]
syms=set(O.s); P=P[P.s.isin(syms)].merge(X,on=['s','d'],how='left').merge(O,on=['s','d'],how='left')
for c in ('cv','pv','cn','pn','c30','ctr'): P[c]=P[c].fillna(0)
P=P.sort_values(['s','d']); g=P.groupby('s')
P['cv20']=g.cv.transform(lambda z:z.shift(1).rolling(20,min_periods=5).mean()); P['cvr']=P.cv/(P.cv20+1)
P['cpr']=(P.cv+1)/(P.pv+1); P['cn_dv']=P.cn/(P.c*P.v+1); P['s30']=P.c30/(P.cv+1)
P['cvr3']=g.cvr.transform(lambda z:z.rolling(3).max()); P['optage']=g.cv.transform(lambda z:(z>0).cumsum())
ok=(P.h1/P.c<5)&(P.o1/P.c>.2); P=P[ok&P.h1.notna()&(P.d>='2023-01-15')]
P['lab']=(P.h1>=2*P.c).astype(int); P['lmc']=np.log(P.mcap); P['ldv']=np.log1p(P.dv50); P['lp']=np.log(P.c)
P=P[(P.ret>=.05)|(P.vs>=2)|(P.mcap<50e6)|(P.cvr>=3)]
print('rows',len(P),'events',P.groupby('y').lab.sum().to_dict())
for nm,mm in (('call volume 5x+ its 20d avg',P.cvr>=5),('call vol 10x+',P.cvr>=10),('calls/puts > 5',P.cpr>5),('call $ > 10% of stock $',P.cn_dv>.1)):
    print(nm.ljust(30),'2x-next-day rate', (P[mm].groupby('y').lab.mean()*100).round(2).to_dict(),'vs all', (P.groupby('y').lab.mean()*100).round(2).to_dict())
F0=['lmc','si_sh','dtc','age','of30','of90','fl_sh','ret','r5','r20','r60','vs','oa','cir','vol20','ldv','lp']; F1=F0+['cvr','cpr','cn_dv','s30','cvr3','optage','ctr']
bins=[-9,-.2,-1e-9,.05,.2,.5,1,2,99]; labs=['lost 20%+','lost 0-19%','+0-4%','+5-19%','+20-49%','+50-99%','2x-3x','3x+']
for nm,F in (('without options',F0),('with options',F1)):
    S=[]
    for ty in ('2024','2025','2026'):
        tr=P[P.y<ty]; te=P[P.y==ty].copy()
        mm=lgb.LGBMClassifier(n_estimators=500,learning_rate=.03,num_leaves=31,min_child_samples=100,subsample=.8,subsample_freq=1,colsample_bytree=.8,verbose=-1).fit(tr[F],tr.lab)
        te['p']=mm.predict_proba(te[F])[:,1]; S.append(te.sort_values('p',ascending=False).head(24))
    T=pd.concat(S); e=T.c*1.01
    print(f'--- {nm}: top 2/month, 2024-26 blind, n{len(T)} | 2x hit by year', T.groupby('y').lab.mean().round(2).to_dict())
    for t,v in (('how high next day',T.h1/e-1),('held to next close',T.c1/e-1-.01)):
        c=(pd.cut(v,bins,labels=labs).value_counts().reindex(labs)/len(v)*100).round(0).astype(int); print(' ',t,'avg',round(v.mean()*100,1),'|',' '.join(f'{k}:{x}%' for k,x in c.items()))
