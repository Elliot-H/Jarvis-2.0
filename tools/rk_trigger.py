# Setup (watchlist) + trigger (breakout with volume) -> buy next open.
import pandas as pd, numpy as np
S = pd.read_pickle('rk_setup.pkl')
PX = pd.read_pickle('rk_PX.pkl'); PX = PX[PX.d >= '2022-10-01']; g = PX.groupby('s')
PX['ceil20'] = g['h'].transform(lambda z: z.shift(1).rolling(20, min_periods=10).max())
PX['v50'] = g['c'].transform(lambda z: z * 0)  # placeholder
v = pd.read_pickle('rk_U3.pkl')[['s', 'd', 'vsurge']]
S = S.merge(PX[['s', 'd', 'c', 'h', 'ceil20']].rename(columns={'c': 'cc'}), on=['s', 'd'], how='left').merge(v, on=['s', 'd'], how='left')
S = S.sort_values(['s', 'd']).reset_index(drop=True)
# on watchlist if setup was top X% on any of the last 10 days (including today)
for lo in (.98, .99, .995):
    S[f'w{lo}'] = S.assign(t=(S.sp >= lo).astype(float)).groupby('s').t.transform(lambda z: z.rolling(10, min_periods=1).max()) > 0
S['brk'] = S.cc > S.ceil20
for lo in (.98, .99, .995):
    for vs in (1.5, 2, 3):
        for oa in (0, .4):
            m = S[f'w{lo}'] & S.brk & (S.vsurge >= vs) & (S.offath >= oa)
            g2 = S[m].groupby('y').agg(n=('x3', 'size'), x3=('x3', 'mean'), x2=('lab', 'mean'), tr=('ret', 'mean'))
            print(f'watch top {100 - lo * 100:.1f}% + breakout vol x{vs} offath>={oa}: ' + ' | '.join(f'{y}: n{int(r.n)} 3x {r.x3 * 100:.1f}% 2x {r.x2 * 100:.1f}% trade {r.tr * 100:+.1f}%' for y, r in g2.iterrows()), flush=True)
S.to_pickle('rk_trig.pkl')
