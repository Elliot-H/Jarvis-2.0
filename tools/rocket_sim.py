import pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
R = pd.read_pickle('rocket_picks.pkl'); R['rk'] = R.groupby('d').cumcount()
idx = {s: x.reset_index(drop=True) for s, x in F[F.s.isin(R.s.unique())][['s', 'd', 'o', 'h', 'l', 'c']].groupby('s')}
def path(s, d, n=61):
    x = idx[s]; i = x.d.searchsorted(d, side='right'); return x.iloc[i:i + n][['o', 'h', 'l', 'c']].values  # from next day
def trade(s, d, tp, sl, N):
    p = path(s, d, N)
    if len(p) == 0: return None
    e = p[0, 0]
    for k in range(len(p)):
        o, h, l, c = p[k]
        if k and o <= e * (1 - sl): return o / e - 1, k
        if k and o >= e * (1 + tp): return o / e - 1, k
        if l <= e * (1 - sl): return -sl, k
        if h >= e * (1 + tp): return tp, k
    return p[-1, 3] / e - 1, len(p) - 1
for tp, sl, N in ((1.0, .5, 60), (1.0, .3, 60), (.5, .3, 60), (.5, .2, 30), (2.0, .5, 60)):
    for thr in (0, .2, .3):
        for y in ('2024', '2025', '2026'):
            t1 = R[(R.rk == 0) & (R.y == y) & (R.r2 >= thr)].sort_values('d'); busy = {}; rets = []
            cal = sorted(R.d.unique())
            for _, r in t1.iterrows():
                if busy.get(r.s, '') >= r.d: continue          # already holding this stock
                z = trade(r.s, r.d, tp, sl, N)
                if z is None: continue
                rets.append(z[0] - .004); j = cal.index(r.d); busy[r.s] = cal[min(j + z[1] + 1, len(cal) - 1)]
            a = np.array(rets)
            if len(a): print(f'tp+{tp*100:.0f}% stop-{sl*100:.0f}% {N}d thr{thr} {y}: trades {len(a)}  hit target {np.mean(a >= tp - .01)*100:.0f}%  wins {np.mean(a > 0)*100:.0f}%  avg/trade {a.mean()*100:+.1f}%  sum {a.sum()*100:+.0f}%', flush=True)
