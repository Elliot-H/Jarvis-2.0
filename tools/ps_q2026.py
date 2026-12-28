# PS 2026 with quarterly retraining (model updated every quarter on all labelled data before it, 60-day embargo)
import pandas as pd, numpy as np, lightgbm as lgb, json
src=open('wait_test.py').read()
pre=src.split("days = np.array(sorted(U.d.unique()))")[0]
exec(pre)   # loads U, bars, labels (mult)
COLS=json.load(open('/home/claude/jarvis-2.0/tools/rocket_model_cols.json'))
days=np.array(sorted(U.d.unique())); SC=[]
for q0,q1 in (('2026-01-01','2026-04-01'),('2026-04-01','2026-07-01'),('2026-07-01','2026-10-01'),('2026-10-01','2027-01-01')):
    st=days[np.searchsorted(days,q0)]; cut=days[max(0,np.searchsorted(days,st)-60)]
    TR=U[(U.d<cut)&U.mult.notna()]; TE=U[(U.d>=q0)&(U.d<q1)]
    X=TR[COLS].values.astype('float32'); y=(TR.mult>=3).astype(float).values; p=np.zeros(len(TE))
    for sd in (1,2,3):
        prm=dict(objective='binary',learning_rate=.03,num_leaves=31,min_child_samples=500,feature_fraction=.7,bagging_fraction=.7,bagging_freq=1,seed=sd,verbose=-1,num_threads=2)
        p+=lgb.train(prm,lgb.Dataset(X,y),400).predict(TE[COLS].values.astype('float32'))
    SC.append(TE[['s','d','c']].assign(score=p/3)); print(q0,'done',flush=True)
old=pd.read_pickle('alerts.pkl'); prev=old[old.d<'2026-01-01']
S=pd.concat(SC).sort_values(['d','score'],ascending=[True,False])
# threshold: previous 60 trading days of scores (use 2025 scores from the yearly run for the first 60 days is not available; use the new scores' own trailing window after 60 days and the 2025 alert threshold before)
sd_=np.array(sorted(S.d.unique())); thr={}
for k,d in enumerate(sd_):
    w=S[S.d.isin(sd_[max(0,k-60):k])].score.values
    if len(w)>1000: thr[d]=np.quantile(w,.9992)
S['thr']=S.d.map(thr); AL=S[S.score>=S.thr].copy(); print('2026 alerts quarterly', len(AL), flush=True)
AL.to_pickle('alerts_q2026.pkl')
simsrc=src[src.index("def sim("):src.index("for W in (0, 5")]; exec(simsrc)
c,n,w,rb=sim('2026',30); print(f'2026 quarterly retrain: ${c:,.0f} ({w}/{n} won)')
