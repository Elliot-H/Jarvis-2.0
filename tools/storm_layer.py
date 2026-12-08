import pandas as pd, numpy as np
U=pd.read_pickle('layer_U.pkl')
feats=['c','ret','cir','oa','vs','r5','r20','r60','vol20','lmc','age','si_sh','dtc','of30','of90','fl_sh','dv50']+[c for c in U.columns if c.startswith('n_')]
CH=('2022','2023','2024','2026'); BL=('2025',)
flags=[]
for f in feats:
    v=U[f]
    if v.nunique()<3: continue
    for qv in np.unique(np.nanquantile(v,[.1,.2,.3,.4,.5,.6,.7,.8,.9])):
        flags.append((f'{f}>={qv:.3g}', (v>=qv).values)); flags.append((f'{f}<{qv:.3g}', (v<qv).values))
    if v.min()==0: flags.append((f'{f}>0',(v>0).values)); flags.append((f'{f}==0',(v==0).values))
Y=U.y.values; R=U.r.values
def stats(m, years):
    return {y:(m&(Y==y)).sum() for y in years}, {y:R[m&(Y==y)].mean() for y in years}, {y:(R[m&(Y==y)]>0).mean() for y in years}
cur=np.ones(len(U),bool); chosen=[]
for step in range(6):
    n0,a0,w0=stats(cur,CH); best=None
    for nm,fm in flags:
        m=cur&fm; n,a,w=stats(m,CH)
        if min(n.values())<60: continue
        if all(a[y]>a0[y] for y in CH) and all(w[y]>=w0[y] for y in CH):
            sc=min(a[y]-a0[y] for y in CH)
            if best is None or sc>best[0]: best=(sc,nm,fm)
    if not best: break
    cur=cur&best[2]; chosen.append(best[1])
    n,a,w=stats(cur,CH+BL)
    print(f'+ {best[1]:22s}', ' | '.join(f"{y}: n{n[y]} avg {a[y]*100:+.1f}% win {w[y]*100:.0f}%" for y in CH+BL))
print('FLAGS:', chosen)
np.save('layer_mask.npy',cur)
