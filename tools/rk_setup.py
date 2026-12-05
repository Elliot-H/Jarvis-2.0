# Setup score from the stable tells, crossed with "news today". Buy next open. Outcome: hit 3x within 60 days, and the +100%/-30%/60d trade.
import pandas as pd, numpy as np
U = pd.read_pickle('rk_U3.pkl'); U['y'] = U.d.str[:4]; U = U[U.y >= '2023'].sort_values(['s', 'd']).reset_index(drop=True)
U['newsday'] = U.groupby('s').n_all5.diff().fillna(0) > 0
TELL = {'range20': 1, 'vol20': 1, 'lo252': 1, 'floorhold': -1, 'hi60': -1, 'gaphold': 1, 'hi252': -1, 'age': -1, 'o424_365': 1, 'si_dtc': -1, 'ret60': 1}
sc = 0
for c, sgn in TELL.items():
    r = U.groupby('d')[c].rank(pct=True); sc = sc + (r if sgn > 0 else 1 - r)
U['setup'] = (sc / len(TELL)); U['sp'] = U.groupby('d').setup.rank(pct=True)
U['x3'] = U.mult >= 3
print('base: 3x within 60d', round(U.x3.mean() * 100, 2), '%  avg trade', round(U.ret.mean() * 100, 1), '%')
rows = []
for lo in (0, .9, .95, .98, .99, .995):
    for nd in (None, True):
        m = (U.sp >= lo) & (U.newsday if nd else True)
        g = U[m].groupby('y').agg(n=('x3', 'size'), x3=('x3', 'mean'), x2=('lab', 'mean'), tr=('ret', 'mean'))
        print(f'setup top {100 - lo * 100:4.1f}% {"+news today" if nd else "           "} ' + ' | '.join(f'{y}: n{int(r.n)} 3x {r.x3 * 100:.1f}% 2x {r.x2 * 100:.1f}% trade {r.tr * 100:+.1f}%' for y, r in g.iterrows()), flush=True)
U[['s', 'd', 'y', 'c', 'sp', 'newsday', 'x3', 'lab', 'ret', 'offath', 'logdv']].to_pickle('rk_setup.pkl')
