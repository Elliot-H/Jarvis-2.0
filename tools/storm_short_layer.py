import pandas as pd, numpy as np, sys
U=pd.read_pickle('storm_U.pkl'); col=sys.argv[1]; U=U.dropna(subset=[col])
feats=['c','ret','cir','oa','vs','r5','r20','r60','vol20','lmc','age','si_sh','dtc','of30','of90','fl_sh','dv50']+[c for c in U.columns if c.startswith('n_')]
CH=('2022','2023','2024','2026'); BL=('2025',)
flags=[]
for f in feats:
    v=U[f]
    if v.nunique()<3: continue
    for qv in np.unique(np.nanquantile(v,[.1,.2,.3,.4,.5,.6,.7,.8,.9])):
        flags.append((f'{f}>={qv:.3g}', (v>=qv).values)); flags.append((f'{f}<{qv:.3g}', (v<qv).values))
    if v.min()==0: flags.append((f'{f}>0',(v>0).values)); flags.append((f'{f}==0',(v==0).values))
Y=U.y.values; R=U[col].values
def stats(m, years):
    o={}
    for y in years:
        z=R[m&(Y==y)]; o[y]=(len(z), z.mean() if len(z) else np.nan, (z>0).mean() if len(z) else np.nan)
    return o
cur=np.ones(len(U),bool); chosen=[]
for step in range(8):
    s0=stats(cur,CH); best=None
    for nm,fm in flags:
        m=cur&fm; s=stats(m,CH)
        if min(v[0] for v in s.values())<40: continue
        if all(s[y][1]>s0[y][1] for y in CH) and all(s[y][2]>=s0[y][2] for y in CH):
            sc=min(s[y][1]-s0[y][1] for y in CH)
            if best is None or sc>best[0]: best=(sc,nm,fm)
    if not best: break
    cur=cur&best[2]; chosen.append(best[1]); s=stats(cur,CH+BL)
    print(f'+ {best[1]:20s}', ' | '.join(f"{y}: n{s[y][0]} avg {s[y][1]*100:+.1f}% win {s[y][2]*100:.0f}%" for y in ('2022','2023','2024','2025','2026')))
print(col,'FLAGS:', chosen); np.save(f'storm_mask_{col}.npy',cur)
