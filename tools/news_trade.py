import pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
D_ = pd.read_pickle('news_days.pkl')
P = {s: x[['d', 'o', 'h', 'l', 'c']].reset_index(drop=True) for s, x in F.groupby('s')}
def ex(s, d, after, tp, sl, N):
    x = P[s]; i = x.d.searchsorted(d) + after; p = x.iloc[i:i + N]
    if len(p) < 2: return None
    e = p.o.iloc[0]
    for k, (o, h, l, c) in enumerate(p[['o', 'h', 'l', 'c']].itertuples(index=False)):
        if k and o <= e * (1 - sl): return o / e - 1
        if k and o >= e * (1 + tp): return o / e - 1
        if l <= e * (1 - sl): return -sl
        if h >= e * (1 + tp): return tp
    return p.c.iloc[-1] / e - 1
rules = {'FDA/clinical, gap>=25%, buy open': (D_['fda/clinical'] & (D_.gap >= .25), 0),
         'FDA/clinical, gap>=10%, buy open': (D_['fda/clinical'] & (D_.gap >= .10), 0),
         'earnings, gap>=10%, buy open': (D_['earnings/guidance'] & (D_.gap >= .10), 0),
         'any news, day +40%, buy NEXT open': (D_.anynews & (D_.cc >= .40), 1),
         'FDA/clinical, day +40%, buy NEXT open': (D_['fda/clinical'] & (D_.cc >= .40), 1),
         'no news, day +40%, buy NEXT open': (~D_.anynews & (D_.cc >= .40), 1),
         'squeeze headline, buy open': (D_['squeeze/short'], 0)}
for name, (m, after) in rules.items():
    z = D_[m]
    for tp, sl, N in ((.3, .2, 20), (1.0, .3, 60)):
        out = []
        for y in ('2022', '2023', '2024', '2025', '2026'):
            r = np.array([v for v in (ex(a.s, a.d, after, tp, sl, N) for a in z[z.d.str[:4] == y].itertuples()) if v is not None]) - .004
            out.append(f'{y}: n{len(r)} hit{np.mean(r >= tp - .01)*100:.0f}% avg{r.mean()*100:+.1f}%' if len(r) else f'{y}: n0')
        print(f'{name:40s} tp+{tp*100:.0f}%/-{sl*100:.0f}%/{N}d | ' + ' | '.join(out), flush=True)
