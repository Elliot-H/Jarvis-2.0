import json, gzip, sys, numpy as np, pandas as pd
D='/tmp/er/elis/daily/'; B={}
for id_ in sys.argv[1:]:
    m=json.load(open(D+f'full-{id_}.json'))
    for k,n in enumerate(m['chunks']): B.update(json.loads(gzip.decompress(b''.join(open(D+f'full-{id_}-c{k}.part{i}','rb').read() for i in range(n)))))
T=pd.concat([pd.read_pickle('/home/claude/rk/v2_picks.pkl'),pd.read_pickle('/home/claude/rk/v2_picks300.pkl')]).dropna(subset=['d_next'])
T['key']=T.s+'|'+T.d_next; T=T.drop_duplicates('key'); T=T[T.key.isin(B)]
def off(d): return int(pd.Timestamp(d+' 12:00',tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds()//60)
def trade(a, t, mind, reclaim, stop_mode, tg):
    op=a[0,1]; low=op; dipped=False; vwn=0; vwd=0
    for i in range(len(a)-1):
        o,h,l,c,v=a[i,1:6]; vwn+=c*v; vwd+=v; low=min(low,l)
        if t[i]>=660: return None                       # no setup by 11:00
        if not dipped and low<=op*(1-mind): dipped=True
        lvl = op if reclaim=='open' else vwn/max(vwd,1)
        if dipped and c>lvl:
            e=a[i+1,1]*1.01; st=low*.995 if stop_mode=='dip' else e*.85
            if (e-st)/e>.25: st=e*.75
            for oo,hh,ll,cc in a[i+1:,1:5]:
                if ll<=st: return min(oo,st)*.995/e-1-.004
                if tg and hh>=e*(1+tg): return tg-.004
            return a[-1,4]*.995/e-1-.004
    return None
rows=[]
for k,y,rk in zip(T.key,T.y,T['rank']):
    a=np.asarray(B[k],float)
    if a.ndim!=2: continue
    t=a[:,0]+off(k.split('|')[1]); o=np.argsort(t); a=a[o]; t=t[o]; mm=(t>=570)&(t<960); a=a[mm]; t=t[mm]
    if len(a)<30: continue
    r=dict(key=k,y=y,rk=rk)
    for mind in (.03,.05,.10):
        for rec in ('open','vwap'):
            for sm in ('dip','15'):
                for tg in (.2,.3,None):
                    r[f'd{int(mind*100)}_{rec}_{sm}_{tg}']=trade(a,t,mind,rec,sm,tg)
    rows.append(r)
X=pd.DataFrame(rows); X.to_pickle('/home/claude/rk/dip_'+'_'.join(sys.argv[1:])+'.pkl'); print('picks',len(X))
cols=[c for c in X.columns if c.startswith('d')]
out=[]
for c in cols:
    z=X[[c,'y']].dropna()
    out.append(dict(rule=c,n=len(z),win=(z[c]>0).mean(),avg=z[c].mean(),**{y:z[z.y==y][c].mean() for y in ('2024','2025','2026')}))
O=pd.DataFrame(out).sort_values('avg',ascending=False); pd.set_option('display.width',200); print(O.round(3).head(12).to_string(index=False)); print('rules positive all 3 years:', (O[['2024','2025','2026']]>0).all(axis=1).sum(),'of',len(O))
