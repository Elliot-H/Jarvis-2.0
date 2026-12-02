import pandas as pd, numpy as np, pickle, itertools
cand, paths = pickle.load(open('research5.pkl', 'rb'))
X, D, TT, raw = pd.read_pickle('daily-built.pkl'); cal = sorted(D.d.unique()); ci = {d: i for i, d in enumerate(cal)}
cand['combo'] = cand.groupby('d')['up'].rank(pct=True) + cand.groupby('d')['big'].rank(pct=True)
COST = 0.001
def make_trades(y, tp, sl, minup, uni):
    t = cand[(cand.y == y) & (cand.up >= minup)]
    if uni == 'moving': t = t[(t.vol20 >= .02) & (t.range >= .015)]
    picks = t.sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1); out = []
    for i, r in picks.iterrows():
        p = paths[i]; ent = p[0, 0]
        if np.isnan(ent): continue
        ex = None
        for k in range(20):
            o, h, l, c = p[k]
            if np.isnan(c): ex = (max(k - 1, 0), p[k - 1, 3] if k else ent, 'data end/delisted'); break
            if k > 0 and o <= ent * (1 - sl): ex = (k, o, 'stop'); break
            if tp and k > 0 and o >= ent * (1 + tp): ex = (k, o, 'take profit'); break
            if l <= ent * (1 - sl): ex = (k, ent * (1 - sl), 'stop'); break
            if tp and h >= ent * (1 + tp): ex = (k, ent * (1 + tp), 'take profit'); break
        if ex is None: ex = (19, p[19, 3], '20 days')
        s0 = ci[r.d]; out.append(dict(sym=r.s, ent_i=s0 + 1, ent=float(ent), ex_i=s0 + 1 + ex[0], ex=float(ex[1]), why=ex[2], path=p[:, 3]))
    return out
def account(y, trades, size, monthly=300, start=3000.0):
    days = [d for d in cal if d[:4] == y]; cash, contrib = start, start; pos, closed, vals = [], [], []; byi = {}
    for tr in trades: byi.setdefault(tr['ent_i'], []).append(tr)
    month = days[0][:7]
    mark = lambda x, i: x['path'][min(i - x['ent_i'], 19)] if not np.isnan(x['path'][min(i - x['ent_i'], 19)]) else x['ent']
    for d in days:
        i = ci[d]
        if d[:7] != month: month = d[:7]; cash += monthly; contrib += monthly
        for ps in [x for x in pos if x['ex_i'] == i]:
            pr = ps['qty'] * ps['ex'] * (1 - COST); cash += pr; pos.remove(ps); closed.append(pr - ps['cost'])
        val = cash + sum(x['qty'] * (mark(x, i - 1) if i > x['ent_i'] else x['ent']) for x in pos)
        for tr in byi.get(i, []):
            amt = min(size * val, cash); qty = int(amt / (tr['ent'] * (1 + COST)))
            if qty < 1: continue
            cost = qty * tr['ent'] * (1 + COST); cash -= cost
            if tr['ex_i'] == i: pr = qty * tr['ex'] * (1 - COST); cash += pr; closed.append(pr - cost)
            else: pos.append({**tr, 'qty': qty, 'cost': cost})
        vals.append((d, cash + sum(x['qty'] * mark(x, i) for x in pos), contrib))
    v = pd.DataFrame(vals, columns=['d', 'value', 'contrib']); dd = float(((v.value.cummax() - v.value) / v.value.cummax()).max())
    c = np.array(closed); return dict(end=round(v.value.iloc[-1]), contrib=int(contrib), profit=round(v.value.iloc[-1] - contrib), trades=len(c), right=round(float((c > 0).mean() * 100), 1) if len(c) else 0, maxdd=round(dd * 100, 1)), v
res = []
for tp, sl, minup, uni, size in itertools.product([0.04, 0.08, 0.12, 0.2, None], [0.25, 0.35], [0.5, 0.6], ['moving', 'all'], [0.2, 0.33, 0.5]):
    row = dict(tp=tp, sl=sl, minup=minup, uni=uni, size=size)
    for y in ['2024', '2025']: row[y] = account(y, make_trades(y, tp, sl, minup, uni), size)[0]
    res.append(row)
res.sort(key=lambda r: -min(r['2024']['profit'], r['2025']['profit']))
print('top rules by worst of 2024/2025 profit (each year: $3k + $300/month):')
for r in res[:6]: print({k: r[k] for k in ['tp', 'sl', 'minup', 'uni', 'size']}, '2024', r['2024'], '2025', r['2025'])
best = res[0]; tr = make_trades('2026', best['tp'], best['sl'], best['minup'], best['uni']); a, v = account('2026', tr, best['size'])
print('\nCHOSEN', {k: best[k] for k in ['tp', 'sl', 'minup', 'uni', 'size']}, '\n2026 BLIND:', a)
v['m'] = v.d.str[:7]; print(v.groupby('m').last()[['value', 'contrib']].round(0).to_string())
# for reference: current Prime-80 at the same sizing
a2, _ = account('2026', make_trades('2026', 0.04, 0.35, 0.6, 'moving'), best['size']); print('\nPrime-80 rule at the same size, 2026:', a2)
