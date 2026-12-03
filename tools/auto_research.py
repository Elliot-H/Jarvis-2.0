"""Elis automatic research (runs on GitHub Actions every 6 hours, also locally).
Tests variations of the live PRIME rule on honest walk-forward picks (5-seed average models, research5.pkl) and keeps
only variants that beat the live rule in EVERY test year (2024, 2025, 2026) on both accuracy and profit.
Output: auto-results.json (published to elis-reports: elis/research/latest.json)."""
import json, itertools, time, datetime, os
import numpy as np, pandas as pd, pickle
cand, paths = pickle.load(open(__import__('os').environ.get('ELIS_BASE_PKL', 'research5.pkl'), 'rb'))
X, D, TT, raw = pd.read_pickle('daily-built.pkl'); cal = sorted(D.d.unique()); ci = {d: i for i, d in enumerate(cal)}
YEARS = ['2024', '2025', '2026']
rk_up = cand.groupby('d')['up'].rank(pct=True); rk_big = cand.groupby('d')['big'].rank(pct=True)
LIVE = dict(minUp=0.55, w=2.0, vmin=0.02, rmin=0.015, tpk=0.75, tpMin=0.03, tpMax=0.12, stop=0.35, size=0.10)
def trade(p, tp, sl):
    ent = p[0, 0]
    if np.isnan(ent): return np.nan
    for k in range(20):
        o, h, l, c = p[k]
        if np.isnan(c): return (p[k - 1, 3] if k else ent) / ent - 1 - .002
        if k and o <= ent * (1 - sl): return o / ent - 1 - .002
        if k and o >= ent * (1 + tp): return o / ent - 1 - .002
        if l <= ent * (1 - sl): return -sl - .002
        if h >= ent * (1 + tp): return tp - .002
    return p[19, 3] / ent - 1 - .002
def evaluate(c):
    t = cand[(cand.up >= c['minUp']) & (cand.vol20 >= c['vmin']) & (cand.range >= c['rmin'])].copy()
    t['score'] = rk_up[t.index] + c['w'] * rk_big[t.index]
    pk = t.sort_values(['d', 'score'], ascending=[True, False]).groupby('d').head(1); out = {}
    for y in YEARS:
        rs = []
        for i, r in pk[pk.y == y].iterrows():
            x = trade(paths[i], float(np.clip(c['tpk'] * r.vol20, c['tpMin'], c['tpMax'])), c['stop'])
            if not np.isnan(x): rs.append(x)
        rs = np.array(rs)
        if not len(rs): out[y] = (0, 0.0, -100.0); continue
        # ladder: each pick gets `size` of the account, held ~a week (same as the live sizing check)
        eq = 1.0
        for x in rs: eq *= 1 + c['size'] * x / 2.3
        out[y] = (int(len(rs)), round(float((rs > 0).mean() * 100), 1), round(float(eq - 1) * 100, 1))
    return out
t0 = time.time(); base = evaluate(LIVE); print('live', base, flush=True)
grid = dict(minUp=[0.55, 0.6, 0.65], w=[0.5, 1.0, 2.0], vmin=[0.015, 0.02, 0.025], tpk=[0.75, 1.0, 1.25], tpMin=[0.015, 0.02, 0.03], tpMax=[0.08, 0.12], stop=[0.3, 0.35, 0.45])
keys = list(grid); found = []; n = 0
for vals in itertools.product(*[grid[k] for k in keys]):
    c = {**LIVE, **dict(zip(keys, vals))}
    if c == LIVE: continue
    r = evaluate(c); n += 1
    better = all(r[y][1] >= base[y][1] and r[y][2] >= base[y][2] and r[y][0] >= 0.8 * base[y][0] for y in YEARS) and any(r[y][1] > base[y][1] or r[y][2] > base[y][2] for y in YEARS)
    if better: found.append(dict(rule={k: c[k] for k in keys}, result=r, gain=round(min(r[y][2] - base[y][2] for y in YEARS), 1), accGain=round(min(r[y][1] - base[y][1] for y in YEARS), 1)))
    if n % 100 == 0: print(n, 'tested', len(found), 'better', round(time.time() - t0), 's', flush=True)
found.sort(key=lambda f: (-f['accGain'], -f['gain']))
out = dict(at=datetime.datetime.utcnow().isoformat() + 'Z', live=dict(rule=LIVE, result=base), tested=n, better=len(found), top=found[:15],
           note='better = >= live accuracy and >= live profit in every year 2024-2026 (and >= 80% of its trades); not yet adopted - reviewed before going live')
json.dump(out, open('auto-results.json', 'w'), indent=1); print('done', n, 'tested', len(found), 'better', round(time.time() - t0), 's')
