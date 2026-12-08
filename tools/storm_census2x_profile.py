import pandas as pd, numpy as np, sys
E=pd.read_pickle('census2x.pkl'); E=E[E.hi1<=20]
Px=pd.read_pickle('PXf.pkl')[['s','d']]; Px['dprev']=Px.groupby('s').d.shift(1); E=E.merge(Px,on=['s','d'],how='left')
T=pd.read_pickle('trees.pkl')[['s','d','ret','r20','oa','mcap','float_now','age','si_sh']].rename(columns={'d':'dprev','ret':'pret'})
E=E.merge(T,on=['s','dprev'],how='left')
A,B=pd.read_pickle('news_feats.pkl'); E=E.merge(B.rename(columns={'d':'dprev'}),on=['s','dprev'],how='left')
oc=[c for c in E.columns if c.startswith('o_')]; E[oc]=E[oc].fillna(0)
G=E[E.hio>=1].copy() if sys.argv[1]=='open' else E[E.hi1>=1].copy(); N=len(G)
print(f'TOTAL {N} events ({G.s.nunique()} different stocks):', G.groupby('y').size().to_dict())
def tab(col,bins,labels,title):
    c=pd.cut(G[col],bins,labels=labels).value_counts(); miss=G[col].isna().sum()
    print('\n'+title); [print(f'  {int(v):5d}  {v/N*100:3.0f}%  {k}') for k,v in c.items() if v]
    if miss: print(f'  {miss:5d}  {miss/N*100:3.0f}%  (no data)')
tab('pm_hi',[-9,0,.1,.2,.5,1,99],['not up premarket','up 0-10% premarket','up 10-20% premarket','up 20-50% premarket','up 50-100% premarket','already 2x+ premarket'],'PREMARKET (highest point vs prior close)')
tab('open',[-9,0,.1,.2,.5,1,99],['opened flat/down','opened up 0-10%','opened up 10-20%','opened up 20-50%','opened up 50-100%','opened 2x+'],'THE OPEN vs prior close')
tab('f5',[-9,-.1,0,.1,.3,9],['fell 10%+','fell 0-10%','rose 0-10%','rose 10-30%','rose 30%+'],'FIRST 5 MINUTES after 9:30')
tab('pret',[-9,-.2,-.05,.05,.2,99],['crashed 20%+','dipped 5-20%','flat (within 5%)','rose 5-20%','rose 20%+'],'DAY BEFORE (close vs the close before)')
tab('r20',[-9,-.5,-.2,.2,.5,99],['down 50%+','down 20-50%','flat (within 20%)','up 20-50%','up 50%+'],'PRIOR MONTH')
#tab('pc',[0,1,2,5,10,9999],['under $1','$1-2','$2-5','$5-10','$10+'],'PRICE (prior close)')
tab('float_now',[0,2e6,5e6,10e6,20e6,1e12],['float under 2M shares','2-5M','5-10M','10-20M','20M+'],'FLOAT')
tab('mcap',[0,5e6,20e6,50e6,200e6,1e13],['under $5M','$5-20M','$20-50M','$50-200M','$200M+'],'MARKET CAP')
tab('age',[-1,30,180,730,1e6],['IPO under 30 days','listed 30-180 days','6 months-2 years','2 years+'],'TIME SINCE LISTING')
tab('oa',[0,.02,.1,.3,.7,1.01],['under 2% of all-time high','2-10% of ATH','10-30% of ATH','30-70% of ATH','near all-time high'],'PRICE vs ALL-TIME HIGH')
tab('si_sh',[-1,.01,.05,.2,99],['short under 1% of shares','1-5%','5-20%','20%+'],'SHORT INTEREST')
print('\nNEWS since the prior close (our feeds)')
for c,nm in [('o_n','any news'),('o_fda','FDA'),('o_trial','trial data'),('o_mna','merger/buyout'),('o_deal','contract/deal'),('o_offer','offering'),('o_crypto_ai','AI/crypto/quantum'),('o_earn','earnings')]:
    v=(G[c]>0).sum(); print(f'  {v:5d}  {v/N*100:3.0f}%  {nm}')
tab('close',[-9,0,.5,1,99],['closed at/below prior close','closed up 0-50%','closed up 50-100%','closed 2x+'],'WHERE IT CLOSED THAT DAY')
