import numpy as np, pandas as pd, sys
for fname in ['research5x.pkl', 'research5x_s2.pkl']:
    src = open('auto_research_x.py').read().replace('research5x.pkl', fname); exec(src.split("t0 = time.time()")[0])
    px = raw.set_index(['d', 's']).c; cand['px'] = px.reindex(pd.MultiIndex.from_frame(cand[['d', 's']])).values
    def trade2(p, tp, sl=.35):
        ent = p[0, 0]
        if np.isnan(ent): return np.nan, 0
        for k in range(20):
            o, h, l, c = p[k]
            if np.isnan(c): return (p[k - 1, 3] if k else ent) / ent - 1 - .002, k
            if k and o <= ent * (1 - sl): return o / ent - 1 - .002, k
            if k and o >= ent * (1 + tp): return o / ent - 1 - .002, k
            if l <= ent * (1 - sl): return -sl - .002, k
            if h >= ent * (1 + tp): return tp - .002, k
        return p[19, 3] / ent - 1 - .002, 19
    t = cand[(cand.up >= .6) & (cand.vol20 >= .02) & (cand.range >= .015)].copy(); t['score'] = rk_up[t.index] + rk_big[t.index]
    pk = t.sort_values(['d', 'score'], ascending=[True, False]).groupby('d').head(1)
    def ev(gapmax=None, norepeat=False, cap=None):
        out = {}
        for y in YEARS:
            rs = []; held = []
            for i, r in pk[pk.y == y].iterrows():
                di = ci[r.d]; held = [h for h in held if h[1] >= di]
                if gapmax is not None and paths[i][0, 0] / r.px - 1 > gapmax: continue
                if norepeat and any(h[0] == r.s for h in held): continue
                if cap is not None and len(held) >= cap: continue
                x, k = trade2(paths[i], float(np.clip(r.vol20, .02, .12)))
                if np.isnan(x): continue
                rs.append(x); held.append((r.s, di + 1 + k))
            rs = np.array(rs); eq = 1.0
            for x in rs: eq *= 1 + .1 * x / 2.3
            out[y] = (len(rs), round(float((rs > 0).mean() * 100), 1), round(float(eq - 1) * 100, 1))
        return out
    print('==', fname); print('live          ', ev())
    for g in [0.02, 0.04]: print(f'skip gap>{g:.0%}   ', ev(gapmax=g))
    print('no repeats    ', ev(norepeat=True))
    for c in [6, 8]: print(f'cap {c} open    ', ev(cap=c))
