import pandas as pd, numpy as np, lightgbm as lgb, json, gzip
X = pd.read_pickle('conf.pkl'); X['w']=X.when.map({'ign':0,'930':1,'945':2,'1000':3})
F=['w','tdec','lvl','fromhi','hi','dvr','r5','r15','sinceign','lp','ldv','ntr','r1p','r20p','oap','vlast']
X['win']=(X.t20s10>0).astype(int); X['big']=((X.mfe>=.3)&(X.t20s10>-.05)).astype(int)   # runs +30% and did not stop out first (approx)
S=[]
for ty in ('2025','2026'):
    tr=X[X.y<ty]; te=X[X.y==ty].copy()
    for lab in ('win','big'):
        m=lgb.LGBMClassifier(n_estimators=500,learning_rate=.03,num_leaves=31,min_child_samples=200,subsample=.8,subsample_freq=1,colsample_bytree=.8,verbose=-1).fit(tr[F],tr[lab])
        te['p_'+lab]=m.predict_proba(te[F])[:,1]
    S.append(te)
T=pd.concat(S); T['key']=T.s+'|'+T.d
T.to_pickle('big_scored.pkl')
keys=set(T.key); D='/tmp/er/elis/daily/'; man=json.load(open(D+'full-ig1.json')); paths={}
OFF={}
def off(d):
    if d not in OFF: OFF[d]=int(pd.Timestamp(d+' 12:00',tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds()//60)
    return OFF[d]
for k,n in enumerate(man['chunks']):
    c=json.loads(gzip.decompress(b''.join(open(D+f'full-ig1-c{k}.part{i}','rb').read() for i in range(n))))
    for kk in keys & set(c):
        a=np.asarray(c[kk]['m'],float)
        if a.ndim==2: a=a[np.argsort(a[:,0])]; paths[kk]=(a, a[:,0]%1440+off(kk.split('|')[1]))
import pickle; pickle.dump(paths,open('big_paths.pkl','wb')); print(len(T),len(paths))
