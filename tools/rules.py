import pandas as pd, numpy as np, pickle, itertools, json
cand, paths = pickle.load(open('research.pkl', 'rb'))
cand['combo'] = cand.groupby('d')['up'].rank(pct=True) + cand.groupby('d')['big'].rank(pct=True)
def trade(idx, stop, tp):
    p = paths[idx]; ent = p[:, 0, 0]; out = np.full(len(idx), np.nan); done = np.zeros(len(idx), bool); lastc = ent.copy()
    for k in range(20):
        o, h, l, c = p[:, k, 0], p[:, k, 1], p[:, k, 2], p[:, k, 3]; alive = ~done & ~np.isnan(c)
        sl, tg = ent * (1 - stop), ent * (1 + tp) if tp else np.full(len(idx), np.inf)
        gapd = alive & (o <= sl) & (k > 0); out[gapd] = o[gapd] / ent[gapd] - 1; done |= gapd; alive &= ~gapd
        gapu = alive & (o >= tg) & (k > 0); out[gapu] = o[gapu] / ent[gapu] - 1; done |= gapu; alive &= ~gapu
        hs = alive & (l <= sl); out[hs] = -stop; done |= hs; alive &= ~hs
        ht = alive & (h >= tg); out[ht] = tp; done |= ht; alive &= ~ht
        lastc = np.where(alive, c, lastc)
    rest = ~done & ~np.isnan(ent); out[rest] = lastc[rest] / ent[rest] - 1
    return out - 0.002
res = []
for score, uni, thr, K, mkt, stop, tp in itertools.product(['up', 'big', 'reg', 'combo'], ['all', 'moving'], [0.5, 0.6, 0.65, 0.7], [1, 2, 3, 5], ['none', 'breadth', 'trend'], [0.1, 0.15, 0.25], [0, 0.1, 0.2, 0.3]):
    t = cand[cand.up >= thr]
    if uni == 'moving': t = t[(t.vol20 >= .02) & (t.range >= .015)]
    if mkt == 'breadth': t = t[t.breadth50 > 0.5]
    if mkt == 'trend': t = t[t.mkt_ret20 > 0]
    t = t.sort_values(['d', score], ascending=[True, False]).groupby('d').head(K)
    r = trade(t.index.values, stop, tp); ok = ~np.isnan(r); t = t[ok]; r = r[ok]
    row = dict(score=score, uni=uni, thr=thr, K=K, mkt=mkt, stop=stop, tp=tp)
    for y in ['2024', '2025', '2026']:
        m = (t.y == y).values; rr = r[m]; eq = 3000.0
        for x in rr: eq += eq / (20 * K) * x
        row[y] = (int(m.sum()), round(float((rr > 0).mean() * 100), 1) if m.any() else 0, round((eq / 3000 - 1) * 100, 1))
    res.append(row)
json.dump(res, open('rules.json', 'w'))
def show(rows, n=8):
    for r in rows[:n]: print({k: r[k] for k in ['score', 'uni', 'thr', 'K', 'mkt', 'stop', 'tp']}, '| 2024', r['2024'], '| 2025', r['2025'], '| 2026 BLIND', r['2026'])
sel = lambda r, acc, nmin: all(r[y][0] >= nmin and r[y][1] >= acc for y in ['2024', '2025'])
print('== chosen on 2024-2025: >=70% right both years, ranked by worse-year profit ==')
show(sorted([r for r in res if sel(r, 70, 100)], key=lambda r: -min(r['2024'][2], r['2025'][2])))
print('== >=65% right both years ==')
show(sorted([r for r in res if sel(r, 65, 100)], key=lambda r: -min(r['2024'][2], r['2025'][2])))
print('== money: >=55% right both years ==')
show(sorted([r for r in res if sel(r, 55, 100)], key=lambda r: -min(r['2024'][2], r['2025'][2])))
