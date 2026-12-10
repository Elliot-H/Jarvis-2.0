import pickle, numpy as np, pandas as pd, re
cand, paths = pickle.load(open('research_live15.pkl','rb'))
cand = cand.assign(sc=cand.groupby('d').up.rank(pct=True) + 2*cand.groupby('d').big.rank(pct=True))
cand['row']=np.arange(len(cand))
t = cand[(cand.up>=.55)&(cand.vol20>=.02)&(cand.range>=.015)].sort_values(['d','sc'],ascending=[True,False])
top = t.groupby('d').head(5).copy(); top['rk']=top.groupby('d').cumcount()
P = paths[top.row.values]; e = P[:,0,0]
top['hit5'] = (np.nanmax(P[:,:,1],axis=1) >= e*1.05)
top=top[~np.isnan(e)]
# news features: articles in prior 1 / 7 days up to signal-day close (16:00 ET)
n = pd.read_pickle('news.pkl'); n = n[n.s.isin(set(top.s))].copy(); n['sent'] = pd.to_numeric(n.sent.map(lambda x: {'positive':1,'negative':-1,'neutral':0}.get(str(x).lower(), x)), errors='coerce')
n['t'] = pd.to_datetime(n.t, utc=True).dt.tz_convert('America/New_York')
kw = {'offer': r'offering|priced|dilut|warrant|shelf|registered direct', 'up': r'upgrade|raises price target|beats|record|partnership|contract|approval|awarded', 'down': r'downgrade|cuts|miss|lawsuit|investigation|delist|bankrupt'}
for k,r in kw.items(): n[k]=n.title.str.contains(r,case=False,regex=True)
n['cut'] = n.t.dt.tz_localize(None)
by = {s:g.sort_values('cut') for s,g in n.groupby('s')}
F = []
for s,d in zip(top.s, top.d):
    end = pd.Timestamp(d)+pd.Timedelta(hours=16); g = by.get(s)
    if g is None: F.append((0,0,0,0,0,np.nan)); continue
    a = g[(g.cut>end-pd.Timedelta(days=1))&(g.cut<=end)]; b = g[(g.cut>end-pd.Timedelta(days=7))&(g.cut<=end)]
    F.append((len(a), len(b), b.offer.sum(), b.up.sum(), b.down.sum(), b.sent.mean()))
top[['n1','n7','offer7','up7','down7','sent7']] = F
fl = pickle.load(open('rk_filings.pkl','rb'))
fd = {}
for (s,d),v in fl.items(): fd.setdefault(s,[]).append((d,v))
def fil(s,d):
    x=[v for dd,v in fd.get(s,[]) if d>=dd>= (pd.Timestamp(d)-pd.Timedelta(days=10)).strftime('%Y-%m-%d')]
    return int(len(x)>0), int(any(any(k in ('k8a','of1','s3','424b') or k.startswith('of') for k in v) for v in x))
top[['fil10','offer_fil10']] = [fil(s,d) for s,d in zip(top.s, top.d)]
top['yr']=top.d.str[:4]
top.to_pickle('/tmp/m1news.pkl')
print(top.groupby('yr').size())
