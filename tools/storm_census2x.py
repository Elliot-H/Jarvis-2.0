# Census: every stock that hit 2x its prior close between 9:30 and 10:30 ET, 2024-01 .. 2026-11.
import json, gzip, pickle, numpy as np, pandas as pd
D='/tmp/er/elis/daily/'
OFF={}
def off(d):
    if d not in OFF: OFF[d]=int(pd.Timestamp(d+' 12:00',tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds()//60)
    return OFF[d]
ev={}
def take(key, a, pc, src):
    if a.ndim!=2 or len(a)<5 or not pc or pc<=0: return
    s,d=key.split('|'); t=a[:,0]; o=np.argsort(t); a=a[o]; t=t[o]
    fh=(t>=570)&(t<630)
    if not fh.any(): return
    hi1=a[fh,2].max()
    op=a[t>=570][0,1]
    if hi1<2*pc and hi1<2*op: return
    pre=a[(t>=240)&(t<570)]; f5=a[(t>=570)&(t<575)]; reg=a[t>=570]
    first2x=t[fh][np.argmax(a[fh,2]>=2*pc)]
    ev[key]=dict(s=s,d=d,y=d[:4],src=src,pc=pc,pm_hi=(pre[:,2].max()/pc-1) if len(pre) else np.nan, pm_last=(pre[-1,4]/pc-1) if len(pre) else np.nan,
        pm_vol=pre[:,5].sum() if len(pre) else 0, pm_first=(pre[0,0]) if len(pre) else np.nan, open=reg[0,1]/pc-1,
        f5=(f5[-1,4]/reg[0,1]-1) if len(f5) else np.nan, v5=f5[:,5].sum() if len(f5) else 0, t2x=first2x, hi1=hi1/pc-1, hio=hi1/op-1,
        close=(reg[reg[:,0]<960][-1,4]/pc-1) if (reg[:,0]<960).any() and reg[reg[:,0]<960][-1,0]>=900 else np.nan)
m=json.load(open(D+'full-ig1.json'))
for k,n in enumerate(m['chunks']):
    c=json.loads(gzip.decompress(b''.join(open(D+f'full-ig1-c{k}.part{i}','rb').read() for i in range(n))))
    for key,r in c.items():
        a=np.asarray(r['m'],float)
        if a.ndim==2 and len(a): a[:,0]=a[:,0]%1440+off(key.split('|')[1])
        take(key,a,r['pc'],'ig1')
print('ig1 events',len(ev),flush=True)
MB=pickle.load(open('/home/claude/rk/MB.pkl','rb')); P=pd.read_pickle('/home/claude/rk/PXf.pkl')[['s','d','pc','o']]; K={(s,d):(pc,o) for s,d,pc,o in zip(P.s,P.d,P.pc,P.o)}
for key,b in MB.items():
    if key in ev: continue
    s,d=key.split('|'); kk=K.get((s,d))
    if not kk: continue
    a=b.astype(float); a[:,0]+=off(d); reg=a[a[:,0]>=570]
    if not len(reg) or abs(reg[np.argsort(reg[:,0])][0,1]/kk[1]-1)>.03: continue   # same split scale
    take(key,a,kk[0],'pm')
E=pd.DataFrame(ev.values()); E.to_pickle('/home/claude/rk/census2x.pkl'); print('events',len(E), E.groupby('y').size().to_dict(), E.src.value_counts().to_dict())
