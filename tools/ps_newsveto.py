import pandas as pd, numpy as np
src=open('/tmp/ps_add.py').read().split("import builtins")[0].split("for mode,HALF")[0]
src=src.replace("        if mode=='free' and len(held)>=2: continue\n","")
src=src.replace("        if mode=='skip' and recent: continue","        if VETO and (s_,d) in BAD: continue\n        if mode=='skip' and recent: continue")
src=src.replace("pos.append(dict(s=s_","EV.append((s_,d,r)) if True else None\n        pos.append(dict(s=s_")
EV=[]; VETO=False; BAD=set()
exec(src)
for sd in (1,11):
    for ty in ('2024','2025'): sim(sd,ty,'add')
cands=set((s,d) for s,d,_ in EV)
n=pd.read_pickle('news.pkl'); n=n[n.s.isin({s for s,_ in cands})].copy()
n['cut']=pd.to_datetime(n.t,utc=True).dt.tz_convert('America/New_York').dt.tz_localize(None)
rx=r'offering|priced|registered direct|reverse split|reverse stock split|delist|deficiency|nasdaq notice|minimum bid|bankrupt|chapter 11'
n=n[n.title.str.contains(rx,case=False,regex=True)]
by={s:g.cut.values for s,g in n.groupby('s')}
for s,d in cands:
    end=np.datetime64(pd.Timestamp(d)+pd.Timedelta(hours=16)); v=by.get(s)
    if v is not None and ((v>end-np.timedelta64(7,'D'))&(v<=end)).any(): BAD.add((s,d))
R=pd.DataFrame(EV,columns=['s','d','r']).drop_duplicates(['s','d'])
R['bad']=[(s,d) in BAD for s,d in zip(R.s,R.d)]
print('buys',len(R),'with bad headline',R.bad.sum())
print(R.groupby('bad').r.agg(['count','mean',lambda x:(x>0).mean()]))
for VETO in (False,True):
    out=[]
    for sd in (1,11):
        for ty in ('2024','2025'):
            c,nn,w,a=sim(sd,ty,'add'); out.append(c)
    print('veto' if VETO else 'live', [f'${x:,.0f}' for x in out], f'avg ${np.mean(out):,.0f}')
