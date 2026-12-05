import pandas as pd, numpy as np
exec(open('rk_brake.py').read().split("for pre in")[0])
P = pd.read_pickle('rk_why26.pkl')
print(P.assign(n=P.n_all20>0, h=P.offath>.5).groupby(['y','n','h']).ret.agg(['size','mean']).round(3).unstack('y'))
for nm, f in (('all', P.c > 0), ('news', P.n_all20 > 0), ('news&offath>.5', (P.n_all20 > 0) & (P.offath > .5)), ('offath>.5', P.offath > .5), ('news&ret60>0', (P.n_all20 > 0) & (P.ret60 > 0))):
    for br in (False, True):
        row = []
        for sd in (1, 11, 21):
            for ty in ('2024', '2025', '2026'):
                Z = P[f & (P.set == sd) & (P.y == ty)].sort_values(['d', 'sc'], ascending=[True, False]); row.append(book(Z, brake=br))
        print(f'{nm:16s} {"brake" if br else "     "} ' + ' | '.join(' '.join(f'{v:+5.0f}%' for v in row[i:i+3]) for i in (0, 3, 6)), flush=True)
