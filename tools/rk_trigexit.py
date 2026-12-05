import pandas as pd, numpy as np
exec(open('rk_exits.py').read().split("def book")[0])
S = pd.read_pickle('rk_trig.pkl')
m = S['w0.99'] & S.brk & (S.vsurge >= 2); Z = S[m].copy()
# 3x movers among them: how deep do they dip before the run?
print('signals', len(Z), '3x', int(Z.x3.sum()))
for tp, sl, N, tr in [(1, .3, 60, 0), (1, .5, 60, 0), (2, .5, 60, 0), (2, .5, 120, 0), (2, .99, 120, 0), (0, .5, 120, .5), (3, .6, 120, .5), (1, .99, 60, 0)]:
    Z['r'] = [trade(s, d, tp, sl, N, tr) for s, d in zip(Z.s, Z.d)]
    g = Z.groupby('y').r.agg(['mean', 'median', lambda x: (x > 0).mean()])
    print(f'tp {tp} stop {sl} hold {N} trail {tr}: ' + ' | '.join(f'{y} avg {r["mean"]*100:+.1f}% win {r.iloc[2]*100:.0f}%' for y, r in g.iterrows()), flush=True)
