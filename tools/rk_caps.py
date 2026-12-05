import pandas as pd, numpy as np
exec(open('rk_brake.py').read().split("for pre in")[0])
P = pd.read_pickle('rk_why26.pkl')
for nm, f in (('all', P.c > 0), ('dv<$20M', P.logdv < np.log1p(2e7)), ('dv<$5M', P.logdv < np.log1p(5e6)), ('price<$10', P.c < 10), ('price<$10&dv<$20M', (P.c < 10) & (P.logdv < np.log1p(2e7))), ('ret60>-10%', P.ret60 > -.1), ('dv<$20M&ret60>-10%', (P.logdv < np.log1p(2e7)) & (P.ret60 > -.1))):
    for br in (False, True):
        row = []
        for sd in (1, 11, 21):
            for ty in ('2024', '2025', '2026'):
                Z = P[f & (P.set == sd) & (P.y == ty)].sort_values(['d', 'sc'], ascending=[True, False]); row.append(book(Z, brake=br))
        print(f'{nm:20s} {"brake" if br else "     "} ' + ' | '.join(' '.join(f'{v:+5.0f}%' for v in row[i:i+3]) for i in (0, 3, 6)), flush=True)
