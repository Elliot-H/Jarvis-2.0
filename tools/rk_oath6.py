import pandas as pd, numpy as np, sys
exec(open('rk_brake.py').read().split("for pre in")[0])
pre = sys.argv[1]; sets = [int(x) for x in sys.argv[2].split(',')]
O = pd.read_pickle('rk_U3.pkl')[['s','d','offath']]
for th in (0, .4, .5):
    for br in (False, True):
        row = []
        for sd in sets:
            for ty in ('2024','2025','2026'):
                Z = pd.read_pickle(f'{pre}_{sd}_{ty}.pkl').merge(O, on=['s','d']); Z = Z[Z.offath > th].sort_values(['d','sc'], ascending=[True,False]); row.append(book(Z, brake=br))
        print(f'{pre} offath>{th} {"brake" if br else "     "} ' + ' | '.join(' '.join(f'{v:+5.0f}%' for v in row[i:i+3]) for i in range(0, len(row), 3)), flush=True)
