import gzip, json, subprocess, numpy as np, pandas as pd, lightgbm as lgb
REPO='/home/claude/jarvis-2.0'
show=lambda p: subprocess.run(['git','-C',REPO,'show',f'origin/elis-reports:{p}'],capture_output=True,check=True).stdout
man=json.loads(show('elis/samples/manifest.json')); KEYS=man['keys']
print('db keys', [k for k in KEYS if k.lower().startswith('db')])
rows=[]
for y,m in sorted(man['years'].items()):
    if m['version']!=6: continue
    buf=b''.join(show(f"elis/samples/{y}.v6.part{i}") for i in range(m['parts']))
    for s in json.loads(gzip.decompress(buf)):
        if not s.get('T'): continue
        d={k:(s['v'][i] if i<len(s['v']) else None) for i,k in enumerate(KEYS)}; d['_y']=y; d['_T']=s['T']
        for j,h in enumerate(['15','30','60']): d['dir'+h]=(s.get('t') or [None]*3)[j]
        rr=(s.get('r') or [[None,None]]*3); d['rL30'],d['rS30']=rr[1] if len(rr)>1 and rr[1] else (None,None)
        rows.append(d)
df=pd.DataFrame(rows); df['_day']=pd.to_datetime(df._T-5*3600e3,unit='ms').dt.strftime('%Y-%m-%d')
DB=[k for k in KEYS if k.lower().startswith('db')]
has=df[DB].notna().any(axis=1); print('rows',len(df),'with databento',int(has.sum())); print(df[has].groupby('_y').size().to_dict())
feats=[k for k in KEYS if df[k].notna().mean()>0.02 and k!='gap' and k not in DB]
for k in feats+DB:
    if df[k].dtype==object or str(df[k].dtype).startswith('str'):
        try: df[k]=pd.to_numeric(df[k])
        except Exception: df[k]=df[k].astype(str).astype('category')
P=dict(objective='binary',learning_rate=0.05,num_leaves=31,min_data_in_leaf=100,feature_fraction=0.8,bagging_fraction=0.8,bagging_freq=1,lambda_l2=5.0,verbose=-1,max_cat_to_onehot=8,cat_smooth=20)
D=df[has].copy()
for col in ('dir15','dir30','dir60'):
    lab=D[col].map({'up':1,'down':0}); ok=lab.notna()
    for y in sorted(D._y.unique()):
        tr=ok&(D._y<y); te=ok&(D._y==y)
        if tr.sum()<1500 or te.sum()<300: continue
        out=[]
        for F in (feats, feats+DB):
            p=np.mean([lgb.train({**P,'seed':s},lgb.Dataset(D.loc[tr,F],lab[tr]),200).predict(D.loc[te,F]) for s in range(5)],axis=0)
            r=((p>=.5)==(lab[te]==1)).values; g=pd.DataFrame({'day':D.loc[te,'_day'].values,'c':abs(p-.5),'r':r}).sort_values(['day','c'],ascending=[True,False])
            out.append((r.mean()*100, g.groupby('day').head(1).r.mean()*100, g.groupby('day').head(5).r.mean()*100))
        print(f'{col} {y} n={int(te.sum())}  without: all {out[0][0]:.1f} top1 {out[0][1]:.1f} top5 {out[0][2]:.1f} | with Databento: all {out[1][0]:.1f} top1 {out[1][1]:.1f} top5 {out[1][2]:.1f}',flush=True)
