import pandas as pd, numpy as np
U = pd.read_pickle('rk_U.pkl')[['s','d','ret20','ret60','c']]
B = U.groupby('d').agg(b20=('ret20', lambda x: (x > 0).mean()), m60=('ret60', 'median')).reset_index()
B['b20s'] = B.b20.rolling(10).mean()
tdays = np.array(sorted(U.d.unique()))
def book(Z, cost, frac=.25):
    eq=1.; held={}; per={}; n=0
    for s,d,r in zip(Z.s.values,Z.d.values,Z.ret.values):
        m=d[:7]
        if per.get(m,0)>=2 or np.isnan(r) or held.get(s,'')>d: continue
        held[s]=tdays[min(np.searchsorted(tdays,d)+60,len(tdays)-1)]; per[m]=per.get(m,0)+1; eq*=1+frac*(r-cost); n+=1
    return f'{(eq-1)*100:+.0f}%/{n}'
for sd in (1, 11):
    for nm, f in (('none', lambda z: z.b20 >= 0), ('breadth>45%', lambda z: z.b20s > .45), ('breadth>50%', lambda z: z.b20s > .50), ('median60>0', lambda z: z.m60 > 0), ('median60>-5%', lambda z: z.m60 > -.05)):
        row=[]
        for ty in ('2024','2025','2026'):
            Z = pd.read_pickle(f'rk_gbm_lab_{sd}_{ty}.pkl').merge(B, on='d').sort_values(['d','sc'], ascending=[True,False])
            Z = Z[f(Z)]; row.append(f'{ty} {book(Z,.06)}')
        print(sd, f'{nm:13s}', *row, flush=True)
Z = pd.concat(pd.read_pickle(f'rk_gbm_lab_1_{ty}.pkl') for ty in ('2024','2025','2026'))
print('picks: median price', Z.c.median(), 'n', len(Z))
