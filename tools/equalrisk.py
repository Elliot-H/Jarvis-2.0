import numpy as np, pandas as pd, pickle
for fname in ['research5x.pkl', 'research5x_s2.pkl']:
    src = open('maxsim.py').read().replace("research.pkl", fname); exec(src.split("res = []")[0])
    cand['combo'] = cand.groupby('d')['up'].rank(pct=True) + cand.groupby('d')['big'].rank(pct=True)
    def make(y, vmax=None):
        t = cand[(cand.y == y) & (cand.up >= .6) & (cand.vol20 >= .02) & (cand.range >= .015)]
        if vmax: t = t[t.vol20 <= vmax]
        pk = t.sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1); out = []
        for i, r in pk.iterrows():
            p = paths[i]; ent = p[0, 0]; tp = float(np.clip(r.vol20, .02, .12)); sl = .35
            if np.isnan(ent): continue
            ex = None
            for k in range(20):
                o, h, l, c = p[k]
                if np.isnan(c): ex = (max(k - 1, 0), p[k - 1, 3] if k else ent); break
                if k and o <= ent * (1 - sl): ex = (k, o); break
                if k and o >= ent * (1 + tp): ex = (k, o); break
                if l <= ent * (1 - sl): ex = (k, ent * (1 - sl)); break
                if h >= ent * (1 + tp): ex = (k, ent * (1 + tp)); break
            if ex is None: ex = (19, p[19, 3])
            s0 = ci[r.d]; out.append(dict(sym=r.s, ent_i=s0 + 1, ent=float(ent), ex_i=s0 + 1 + ex[0], ex=float(ex[1]), why='', path=p[:, 3]))
        return out
    print('==', fname)
    for label, vmax, sizes in [('live', None, [0.10]), ('swing<=7%', 0.07, [0.10, 0.12, 0.15])]:
        for size in sizes:
            o = {y: account(y, make(y, vmax), size, monthly=0)[0] for y in ['2024', '2025', '2026']}
            print(f'{label:10} size {size}', {y: (v['right'], round(v['profit'] / 30, 1), v['maxdd']) for y, v in o.items()},
                  'worst acc', min(v['right'] for v in o.values()), 'worst profit', round(min(v['profit'] for v in o.values()) / 30, 1), 'worst DD', max(v['maxdd'] for v in o.values()))
