# For every premarket runner (ig1: all stocks up >= 10% premarket, 2024-26): setup at 9:30 vs what happened in the first hour FROM THE OPEN.
import json, gzip, numpy as np, pandas as pd
D='/tmp/er/elis/daily/'; m=json.load(open(D+'full-ig1.json'))
OFF={}
def off(d):
    if d not in OFF: OFF[d]=int(pd.Timestamp(d+' 12:00',tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds()//60)
    return OFF[d]
R=[]
for k,n in enumerate(m['chunks']):
    c=json.loads(gzip.decompress(b''.join(open(D+f'full-ig1-c{k}.part{i}','rb').read() for i in range(n))))
    for key,r in c.items():
        a=np.asarray(r['m'],float)
        if a.ndim!=2 or len(a)<5: continue
        s,d=key.split('|'); a[:,0]=a[:,0]%1440+off(d); a=a[np.argsort(a[:,0])]; t=a[:,0]; pc=r['pc']
        pre=a[t<570]; reg=a[(t>=570)&(t<630)]
        if not len(reg) or not len(pre): continue
        op=reg[0,1]
        R.append(dict(s=s,d=d,y=d[:4],pc=pc,pm_hi=pre[:,2].max()/pc-1,pm_last=pre[-1,4]/pc-1,open=op/pc-1,pm_dv=(pre[:,4]*pre[:,5]).sum(),
                      ign=(r['ign']//60000)%1440+off(d), fade=pre[-1,4]/pre[:,2].max()-1, hio=reg[:,2].max()/op-1, hi1=reg[:,2].max()/pc-1))
X=pd.DataFrame(R)
P=pd.read_pickle('/home/claude/rk/PXf.pkl')[['s','d','pc']]; Px=P[['s','d']].copy(); Px['dprev']=Px.groupby('s').d.shift(1)
X=X.merge(P.rename(columns={'pc':'pcd'}),on=['s','d'],how='left').merge(Px,on=['s','d'],how='left')
T=pd.read_pickle('/home/claude/rk/trees.pkl')[['s','d','ret','r20','oa','float_now','dv50']].rename(columns={'d':'dprev','ret':'pret'})
X=X.merge(T,on=['s','dprev'],how='left'); X['rvol']=X.pm_dv/X.dv50
X.to_pickle('/home/claude/rk/odds.pkl'); print(len(X), (X.hio>=1).sum(), (X.hio>=.5).sum())
