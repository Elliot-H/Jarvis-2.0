import numpy as np, pandas as pd
src = open('equalrisk.py').read(); head = src.split("    print('==', fname)")[0]
body = "\n".join(l[4:] for l in head.split("for fname in ['research5x.pkl', 'research5x_s2.pkl']:\n")[1].splitlines())
COST = 0.001
def account2(y, trades, size, cond=None, mode='pause', pstop=None):
    days = [d for d in cal if d[:4] == y]; cash = 3000.0; pos, closed, vals = [], [], []; byi = {}; pause_until = -1; peak = cash
    for tr in trades: byi.setdefault(tr['ent_i'], []).append(tr)
    mark = lambda x, i: x['path'][min(i - x['ent_i'], 19)] if not np.isnan(x['path'][min(i - x['ent_i'], 19)]) else x['ent']
    for d in days:
        i = ci[d]
        for ps in [x for x in pos if x['ex_i'] == i]:
            pr = ps['qty'] * ps['ex'] * (1 - COST); cash += pr; pos.remove(ps); closed.append(pr - ps['cost'])
        val = cash + sum(x['qty'] * (mark(x, i - 1) if i > x['ent_i'] else x['ent']) for x in pos)
        peak = max(peak, val)
        if pstop and val < peak * (1 - pstop) and i > pause_until: pause_until = i + 5; peak = val
        for tr in byi.get(i, []):
            w = 1.0
            bad = cond is not None and cond(tr)
            if bad and mode == 'pause': continue
            if bad and mode == 'half': w = 0.5
            if pstop and i <= pause_until: continue
            amt = min(size * w * val, cash); qty = int(amt / (tr['ent'] * (1 + COST)))
            if qty < 1: continue
            cost = qty * tr['ent'] * (1 + COST); cash -= cost
            if tr['ex_i'] == i: pr = qty * tr['ex'] * (1 - COST); cash += pr; closed.append(pr - cost)
            else: pos.append({**tr, 'qty': qty, 'cost': cost})
        vals.append(cash + sum(x['qty'] * mark(x, i) for x in pos))
    v = np.array(vals); dd = float(np.max(1 - v / np.maximum.accumulate(v))); c = np.array(closed)
    return round(float((c > 0).mean() * 100), 1), round(float(v[-1] / 3000 - 1) * 100, 1), round(dd * 100, 1)
for fname in ['research5x.pkl', 'research5x_s2.pkl']:
    exec(body)
    mk = cand.set_index(['d', 's'])[['mkt_ret20', 'breadth50']]
    def make2(y):
        tr = make(y); out = []
        for t in tr:
            d = cal[t['ent_i'] - 1]; m = mk.loc[(d, t['sym'])]
            out.append({**t, 'm20': float(m.mkt_ret20), 'br': float(m.breadth50)})
        return out
    T = {y: make2(y) for y in ['2024', '2025', '2026']}
    print('==', fname)
    tests = [('live', None, 'pause', None), ('pause mkt20<-3%', lambda t: t['m20'] < -.03, 'pause', None), ('pause mkt20<-5%', lambda t: t['m20'] < -.05, 'pause', None),
             ('pause breadth<.35', lambda t: t['br'] < .35, 'pause', None), ('half mkt20<-3%', lambda t: t['m20'] < -.03, 'half', None), ('half breadth<.35', lambda t: t['br'] < .35, 'half', None),
             ('portfolio stop 8%', None, 'pause', .08), ('portfolio stop 12%', None, 'pause', .12)]
    for label, cond, mode, ps in tests:
        o = {y: account2(y, T[y], 0.1, cond, mode, ps) for y in T}
        print(f'{label:20}', o, 'worst acc', min(v[0] for v in o.values()), 'worst profit', min(v[1] for v in o.values()), 'worst DD', max(v[2] for v in o.values()))
