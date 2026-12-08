import json, gzip, re, numpy as np, pandas as pd, lightgbm as lgb
D='/tmp/er/elis/daily/'
def chunks(i):
    m=json.load(open(D+f'full-{i}.json'))
    for k,n in enumerate(m['chunks']): yield json.loads(gzip.decompress(b''.join(open(D+f'full-{i}-c{k}.part{j}','rb').read() for j in range(n))))
CAT={'fda':r'\bFDA\b|approv|clearance|breakthrough designation|orphan drug|fast track','trial':r'trial|phase [123i]|topline|data (show|demonstrat)|efficacy',
     'mna':r'acqui|merger|buyout|to be acquired|takeover|tender offer|definitive agreement','deal':r'contract|award|partnership|collaborat|agreement with|order from|purchase order',
     'offer':r'offering|pricing of|priced|registered direct|private placement|warrant|at-the-market','rsplit':r'reverse (stock )?split','earn':r'earnings|quarter|results|revenue|guidance',
     'crypto_ai':r'bitcoin|crypto|blockchain|\bAI\b|artificial intelligence|quantum|nuclear|drone','upmove':r'soar|surge|skyrocket|jump|rall(y|ies)|spike|halt'}
RX={k:re.compile(v,re.I) for k,v in CAT.items()}
rows=[]
for c in chunks('na1'):
    for s,items in c.items():
        for it in items:
            t=pd.Timestamp(it[0]); h=it[1] or ''
            rows.append((s,t,*[1 if RX[k].search(h) else 0 for k in CAT], 1))
N=pd.DataFrame(rows,columns=['s','t',*CAT,'n']); del rows
N['et']=N.t.dt.tz_convert('America/New_York')
# V1 window: published before 16:00 ET of day d (and after 16:00 of the previous calendar day) -> assign to day d
N['d1']=(N.et+pd.Timedelta(hours=8)).dt.strftime('%Y-%m-%d')   # 16:00 -> next date
# overnight window for day d: 16:00 d -> 09:25 d+1  -> key by the trade date d (the day before)
N['dov']=(N.et-pd.Timedelta(hours=16)).dt.strftime('%Y-%m-%d')
ovn=N[(N.et.dt.hour*60+N.et.dt.minute>=960)|(N.et.dt.hour*60+N.et.dt.minute<565)]
A=N.groupby(['s','d1'])[list(CAT)+['n']].sum().add_prefix('n_').reset_index().rename(columns={'d1':'d'})
B=ovn.groupby(['s','dov'])[list(CAT)+['n']].sum().add_prefix('o_').reset_index().rename(columns={'dov':'d'})
pd.to_pickle((A,B),'/home/claude/rk/news_feats.pkl'); print(len(N),len(A),len(B))
