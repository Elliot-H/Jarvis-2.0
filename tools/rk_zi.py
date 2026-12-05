# Zoom in on the morning after a setup breakout (zi1 5-min bars). Buy at 10:00 ET only if the morning confirms; compare with plain next-open buy.
import pandas as pd, numpy as np, json, gzip, subprocess
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-zi1.json')); B = json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-zi1-c0.part{i}') for i in range(m['chunks'][0]))))
Z = pd.read_pickle('rk_zi1_sig.pkl').merge(pd.read_pickle('rk_trig.pkl')[['s', 'd', 'y', 'x3', 'ret', 'cc', 'ceil20', 'offath']], on=['s', 'd'])
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o', 'h', 'l', 'c']].values) for s, x in PX.groupby('s')}
def et(ts):
    t = pd.Timestamp(ts).tz_convert('America/New_York'); return t.hour * 60 + t.minute
def bars(s, d):
    b = B.get(f'{s}|{d}') or []
    return pd.DataFrame([(et(x[0]), *x[1:]) for x in b], columns=['m', 'o', 'h', 'l', 'c', 'v'])
def run_trade(s, d1, e, after, tp=1.0, sl=.3, N=60):
    # rest of d1 from 5-min bars after entry, then daily bars from d1+1
    for _, r in after.iterrows():
        if r.l <= e * (1 - sl): return -sl
        if r.h >= e * (1 + tp): return tp
    D, A = idx[s]; i = np.searchsorted(D, d1, side='right'); P = A[i:i + N - 1]
    for k, (o, h, l, c) in enumerate(P):
        if o <= e * (1 - sl) or o >= e * (1 + tp): return o / e - 1
        if l <= e * (1 - sl): return -sl
        if h >= e * (1 + tp): return tp
    return (P[-1, 3] / e - 1) if len(P) else np.nan
out = []
for r in Z.itertuples():
    b0, b1 = bars(r.s, r.d), bars(r.s, r.d1)
    if b0.empty or b1.empty: continue
    reg0 = b0[(b0.m >= 570) & (b0.m < 960)]; reg1 = b1[(b1.m >= 570) & (b1.m < 960)]; pre1 = b1[b1.m < 570]
    if reg0.empty or len(reg1) < 8: continue
    v0 = reg0.v.sum(); first = reg1[reg1.m < 600]; at10 = reg1[reg1.m < 600].c.iloc[-1] if len(first) else np.nan
    o1 = reg1.o.iloc[0]
    out.append(dict(s=r.s, d=r.d, y=r.y, x3=r.x3, ret_open=r.ret, prevc=r.cc, ceil=r.ceil20, offath=r.offath, o1=o1, at10=at10,
                    v30=first.v.sum() / v0 if v0 else np.nan, pre_v=pre1.v.sum() / v0 if v0 else np.nan,
                    gap=o1 / r.cc - 1, hold10=at10 / r.cc - 1, above_ceil=at10 / r.ceil20 - 1, low30=first.l.min() / o1 - 1,
                    ret10=run_trade(r.s, r.d1, at10, reg1[reg1.m >= 600]) if np.isfinite(at10) else np.nan))
O = pd.DataFrame(out); O.to_pickle('rk_zi_out.pkl'); print('signals with bars', len(O))
cost = .06
def show(nm, m_):
    g = O[m_].groupby('y').agg(n=('x3', 'size'), x3=('x3', 'mean'), r_open=('ret_open', 'mean'), r10=('ret10', 'mean'))
    print(f'{nm:48s} ' + ' | '.join(f'{y}: n{int(r.n)} 3x {r.x3*100:.0f}% open {(r.r_open-cost)*100:+.0f}% 10am {(r.r10-cost)*100:+.0f}%' for y, r in g.iterrows()), flush=True)
show('all (buy next open vs 10:00)', O.s.notna())
for hv in (0, .03): show(f'10:00 price >= breakout close +{hv:.0%}', O.hold10 >= hv)
for vv in (.15, .3, .5): show(f'first 30 min vol >= {vv:.0%} of breakout day', O.v30 >= vv)
show('premarket vol >= 5% of breakout day', O.pre_v >= .05)
show('held above ceiling at 10 & vol30 >= 30%', (O.above_ceil >= 0) & (O.v30 >= .3))
show('held >= close & vol30 >= 30% & dip30 > -8%', (O.hold10 >= 0) & (O.v30 >= .3) & (O.low30 > -.08))
show('gap up 3-15% & holds', (O.gap.between(.03, .15)) & (O.hold10 >= O.gap - .02))
