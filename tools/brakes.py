import numpy as np, pandas as pd
src = open('equalrisk.py').read(); head = src.split("    print('==', fname)")[0]
body = "\n".join(l[4:] for l in head.split("for fname in ['research5x.pkl', 'research5x_s2.pkl']:\n")[1].splitlines())
COST = 0.001
def account2(y, trades, size, cond=None, mode='pause', pstop=None, pdays=5, phalf=False):
    days = [d for d in cal if d[:4] == y]; cash = 3000.0; pos, closed, vals = [], [], []; byi = {}; pause_until = -1; peak = cash
    for tr in trades: byi.setdefault(tr['ent_i'], []).append(tr)
    mark = lambda x, i: x['path'][min(i - x['ent_i'], 19)] if not np.isnan(x['path'][min(i - x['ent_i'], 19)]) else x['ent']
    for d in days:
        i = ci[d]
        for ps in [x for x in pos if x['ex_i'] == i]:
            pr = ps['qty'] * ps['ex'] * (1 - COST); cash += pr; pos.remove(ps); closed.append(pr - ps['cost'])
        val = cash + sum(x['qty'] * (mark(x, i - 1) if i > x['ent_i'] else x['ent']) for x in pos)
        peak = max(peak, val)
        if pstop and val < peak * (1 - pstop) and i > pause_until: pause_until = i + pdays; peak = val
        for tr in byi.get(i, []):
            w = 1.0
            bad = cond is not None and cond(tr)
            if bad and mode == 'pause': continue
            if bad and mode == 'half': w = 0.5
            if pstop and i <= pause_until:
                if not phalf: continue
                w *= 0.5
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
    tests = [('brake 8% 5d', .08, 5, False, .10), ('brake 6% 5d', .06, 5, False, .10), ('brake 10% 5d', .10, 5, False, .10), ('brake 8% 3d', .08, 3, False, .10),
             ('brake 8% 10d', .08, 10, False, .10), ('brake 8% half-size 5d', .08, 5, True, .10), ('brake 8% 5d size .12', .08, 5, False, .12)]
    for label, ps, pdays, phalf, size in tests:
        o = {y: account2(y, T[y], size, None, 'pause', ps, pdays, phalf) for y in T}
        print(f'{label:24}', o, 'worst acc', min(v[0] for v in o.values()), 'worst profit', min(v[1] for v in o.values()), 'worst DD', max(v[2] for v in o.values()))
