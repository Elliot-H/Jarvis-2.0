import numpy as np, pandas as pd, itertools
exec(open('maxsim.py').read().split("def make_trades")[0])
base = cand[(cand.up >= .6) & (cand.vol20 >= .02) & (cand.range >= .015)]
pk = base.sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1)
def run(tpk, lim, sl=.35):
    out = {}
    for y in ['2024', '2025', '2026']:
        rs = []
        for i, r in pk[pk.y == y].iterrows():
            p = paths[i]; o0 = p[0, 0]
            if np.isnan(o0): continue
            ent = o0
            if lim:  # limit buy below the open, valid that day only
                lp = o0 * (1 - lim)
                if p[0, 2] > lp: continue
                ent = lp
            tp = 0.04 if tpk is None else float(np.clip(tpk * r.vol20, 0.02, 0.12)); ex = None
            for k in range(20):
                o, h, l, c = p[k]
                if np.isnan(c): ex = (p[k - 1, 3] if k else ent); break
                if k and o <= ent * (1 - sl): ex = o; break
                if k and o >= ent * (1 + tp): ex = o; break
                if l <= ent * (1 - sl): ex = ent * (1 - sl); break
                if (k or not lim) and h >= ent * (1 + tp): ex = ent * (1 + tp); break
            if ex is None: ex = p[19, 3]
            rs.append(ex / ent - 1 - .002)
        rs = np.array(rs); eq = 3000.
        for x in rs: eq += eq / 20 * x
        out[y] = (len(rs), round((rs > 0).mean() * 100, 1), round((eq / 3000 - 1) * 100, 1))
    return out
rows = []
for tpk, lim in itertools.product([None, 1, 1.5, 2, 3], [0, 0.005, 0.01, 0.02]): rows.append((tpk, lim, run(tpk, lim)))
for tpk, lim, o in sorted(rows, key=lambda r: -min(r[2]['2024'][1], r[2]['2025'][1])):
    print(f"target {'4% fixed' if tpk is None else f'{tpk}x daily swing':16} buy {'at open' if not lim else f'{lim*100:.1f}% below':12}", '| 2024', o['2024'], '| 2025', o['2025'], '| 2026 BLIND', o['2026'])
