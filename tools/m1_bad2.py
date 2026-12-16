import pandas as pd, numpy as np, re
T=pd.read_pickle('/tmp/m1news.pkl')
OLD=r'public offering|registered direct|private placement|at-the-market|pric(e|es|ed|ing) .{0,40}offering|reverse (stock )?split|delist|deficiency|minimum bid|non-?compliance|bankrupt|chapter (7|11)|going concern|sec (charges|sues)|fraud|indicted|subpoena|class action filed'
NEW=OLD+r'|crash(es|ed)?\b|plunge|plummet|tumble|sinks?\b|sank\b|craters?|collapse|(52|fifty-two)-week low|(\d+|multi)-year low|all-time low|record low|(cut|cutting|remov\w*|drop\w*|delet\w*|exclud\w*) .{0,40}from .{0,20}ind(ex|ices)|downgrade|cuts? (its )?(guidance|outlook|forecast)|lowers? (guidance|outlook|forecast)|miss(es|ed)? .{0,20}(estimates|expectations)|investigation|lawsuit|recall|halt(ed)? trading|resign|steps? down|ousted'
n=pd.read_pickle('news.pkl'); n=n[n.s.isin(set(T.s))].copy()
n['cut']=pd.to_datetime(n.t,utc=True).dt.tz_convert('America/New_York').dt.tz_localize(None)
for k,r in (('old',OLD),('new',NEW)): n[k]=n.title.str.contains(r,case=False,regex=True)
by={s:g for s,g in n.groupby('s')}
for k in ('old','new'):
    F=[]
    for s,d in zip(T.s,T.d):
        g=by.get(s); end=pd.Timestamp(d)+pd.Timedelta(hours=16)
        F.append(bool(g is not None and g[(g.cut>end-pd.Timedelta(days=7))&(g.cut<=end)][k].any()))
    T['bad_'+k]=F
def pick(g,c):
    gg=g[~c.loc[g.index]]; return (gg if len(gg) else g).iloc[0]
print('top picks flagged  old', int(T[T.rk==0].bad_old.sum()),' new', int(T[T.rk==0].bad_new.sum()), 'of', int((T.rk==0).sum()))
for k in ('old','new'):
    t0=T[T.rk==0]; c=t0['bad_'+k]
    print(f'{k}: flagged top picks hit +5% {t0[c].hit5.mean()*100:.1f}% (n={c.sum()}) vs others {t0[~c].hit5.mean()*100:.1f}%')
print('live (no block)', {y:f"{T[(T.yr==y)&(T.rk==0)].hit5.mean()*100:.1f}%" for y in ('2024','2025','2026')})
for k in ('old','new'):
    print('block', k, {y:f"{np.mean([pick(x,T['bad_'+k]).hit5 for _,x in T[T.yr==y].groupby('d')])*100:.1f}%" for y in ('2024','2025','2026')})
t0=T[T.rk==0]
for y in ('2024','2025','2026'):
    a=t0[t0.yr==y]; print(y, f"flagged {int(a.bad_new.sum())} hit {a[a.bad_new].hit5.mean()*100:.1f}% | skip-only (no replacement): traded {int((~a.bad_new).sum())} hit {a[~a.bad_new].hit5.mean()*100:.1f}% vs all {a.hit5.mean()*100:.1f}%")
