import pandas as pd, numpy as np
exec(open('rk_brake.py').read().split("for pre in")[0])
P = pd.read_pickle('rk_why26.pkl')
for th in (.3, .4, .5, .6, .7):
    for br, cost in ((False, .06), (True, .06), (True, .10)):
        row = []
        for sd in (1, 11, 21):
            for ty in ('2024', '2025', '2026'):
                Z = P[(P.offath > th) & (P.set == sd) & (P.y == ty)].sort_values(['d', 'sc'], ascending=[True, False]); row.append(book(Z, brake=br, cost=cost))
        print(f'offath>{th} {"brake" if br else "     "} cost{int(cost*100)}% ' + ' | '.join(' '.join(f'{v:+5.0f}%' for v in row[i:i+3]) for i in (0, 3, 6)), flush=True)
