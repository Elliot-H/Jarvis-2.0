import itertools, json, numpy as np, pandas as pd
exec(open('rules.py').read().split("res = []")[0])
base = cand[(cand.up >= .5) & (cand.vol20 >= .02) & (cand.range >= .015)]
filters = {
 'none': lambda t: t,
 'breadth>0.5': lambda t: t[t.breadth50 > .5],
 'breadth>0.4': lambda t: t[t.breadth50 > .4],
 'mkt20>0': lambda t: t[t.mkt_ret20 > 0],
 'mkt5>-2%': lambda t: t[t.mkt_ret5 > -.02],
 'not just after event (<=3d)': lambda t: t[~(t.days_since_event <= 3)],
 'only after event (<=10d)': lambda t: t[t.days_since_event <= 10],
 'near 52w high (>0.9)': lambda t: t[t.hi52 > .9],
 'not near 52w high': lambda t: t[~(t.hi52 > .9)],
 'ret5 <0 (dip)': lambda t: t[t.ret5 < 0],
 'ret5 >0': lambda t: t[t.ret5 > 0],
 'news today': lambda t: t[t.news_day > 0],
 'no news today': lambda t: t[t.news_day == 0],
 'ret20 < 30%': lambda t: t[t.ret20 < .3],
 'combo>=1.5': lambda t: t[t.combo >= 1.5],
 'combo>=1.6': lambda t: t[t.combo >= 1.6],
}
def sim(t, stop=.35, tp=.08, sizing='equal'):
    t = t.sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1)
    r = trade(t.index.values, stop, tp); ok = ~np.isnan(r); t = t[ok]; r = r[ok]; out = {}
    w = np.ones(len(t)) if sizing == 'equal' else np.clip((t.combo.values - 1.3) / 0.3, 0.5, 2.0)
    for y in ['2024', '2025', '2026']:
        m = (t.y == y).values; rr, ww = r[m], w[m]; eq = 3000.0
        for x, k in zip(rr, ww): eq += eq / 20 * k * x
        out[y] = (int(m.sum()), round(float((rr > 0).mean() * 100), 1), round((eq / 3000 - 1) * 100, 1))
    return out
rows = []
for name, f in filters.items():
    for sizing in ['equal', 'by score']:
        o = sim(f(base), sizing=sizing); rows.append((name, sizing, o))
rows.sort(key=lambda r: -min(r[2]['2024'][2], r[2]['2025'][2]))
for name, sz, o in rows: print(f"{name:30} {sz:9}", '| 2024', o['2024'], '| 2025', o['2025'], '| 2026 BLIND', o['2026'])
