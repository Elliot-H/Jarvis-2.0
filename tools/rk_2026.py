import pandas as pd, numpy as np
exec(open('rk_spread.py').read().split("for tp,sl,N,tr in")[0])
for tg, sds in (('lab',(1,11,21)),('big3',(1,11))):
  for sd in sds:
    row=[]
    for ty in ('2024','2025','2026'):
        Z=pd.read_pickle(f'rk_gbm_{tg}_{sd}_{ty}.pkl').sort_values(['d','sc'],ascending=[True,False]); Z=Z.groupby(Z.d.str[:7]).head(20)
        Z['r']=[trade(s,d,0,.4,120,.4) for s,d in zip(Z.s,Z.d)]; row.append(book2(Z,4,.15,6))
        if ty=='2026':
            T=Z.groupby(Z.d.str[:7]).head(4); mm=T.groupby(T.d.str[:7]).r.mean()
    print(tg, sd, 'trail exit 4/mo:', ' '.join(f'{v:+.0f}%' for v in row), '| 2026 avg trade by month:', ' '.join(f'{k[5:]}:{v*100:+.0f}' for k,v in mm.items()), flush=True)
