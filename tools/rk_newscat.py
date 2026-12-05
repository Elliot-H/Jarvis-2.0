import pandas as pd, numpy as np
S = pd.read_pickle('rk_setup.pkl')
N = pd.read_pickle('rk_U3.pkl')[['s', 'd'] + [c for c in pd.read_pickle('rk_U3.pkl').columns if c.endswith('5') and c.startswith('n_')]]
S = S.merge(N, on=['s', 'd']).sort_values(['s', 'd'])
for k in ('n_fda', 'n_deal', 'n_contract', 'n_dilute', 'n_crypto', 'n_squeeze', 'n_all'):
    S[k + '_t'] = S.groupby('s')[k + '5'].diff().fillna(0) > 0
for lo in (0, .9, .98):
    for k in ('n_fda', 'n_deal', 'n_contract', 'n_crypto', 'n_squeeze', 'n_dilute'):
        m = (S.sp >= lo) & S[k + '_t']; g = S[m].groupby('y').agg(n=('x3', 'size'), x3=('x3', 'mean'), tr=('ret', 'mean'))
        print(f'setup top {100 - lo * 100:.0f}% + {k} headline today: ' + ' | '.join(f'{y}: n{int(r.n)} 3x {r.x3 * 100:.1f}% trade {r.tr * 100:+.1f}%' for y, r in g.iterrows()), flush=True)
