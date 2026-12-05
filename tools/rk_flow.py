# Options flow as a Rocket tell (Massive ov1: per stock per day [date, callVol, putVol, callNotional, putNotional, callVol<=30d, callTrades]).
# All features use day d's options activity (known at d's close); outcome = 3x within 60 trading days from the next open (mult).
import pandas as pd, numpy as np, json, gzip, subprocess, sys
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True).stdout
names = subprocess.run(['git', '-C', '/tmp/er', 'ls-tree', '--name-only', 'FETCH_HEAD', 'elis/daily/'], capture_output=True, text=True).stdout.split()
O = {}; k = 0
while any(x.startswith(f'elis/daily/full-ov1-c{k}.part') for x in names):
    n = sum(1 for x in names if x.startswith(f'elis/daily/full-ov1-c{k}.part'))
    O.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-ov1-c{k}.part{i}') for i in range(n))))); k += 1
print('chunks', k, 'symbols', len(O), 'with options', sum(1 for v in O.values() if v and v['days']))
R = [(s, *r) for s, v in O.items() if v for r in v['days']]
F = pd.DataFrame(R, columns=['s', 'd', 'cv', 'pv', 'cn', 'pn', 'cv30', 'ct']).sort_values(['s', 'd'])
g = F.groupby('s')
F['cv20'] = g.cv.transform(lambda z: z.shift(1).rolling(20, min_periods=5).mean())
F['cvz'] = F.cv / (F.cv20 + 1)
F['cv3z'] = g.cv.transform(lambda z: z.rolling(3).sum()) / (3 * F.cv20 + 1)
F['cpr'] = (F.cv + 1) / (F.pv + 1); F['short'] = F.cv30 / (F.cv + 1)
F['first'] = g.cumcount()
U = pd.read_pickle('/home/claude/elis-gbm/rk_U.pkl')[['s', 'd', 'mult', 'logdv', 'logp']]
U = U[U.s.isin(O.keys()) & (U.d >= '2023-01-01')]
X = U.merge(F, on=['s', 'd'], how='left')
X['has'] = X.cv.notna(); X['cn_dv'] = X.cn / np.expm1(X.logdv)
X['x3'] = X.mult >= 3; X['y'] = X.d.str[:4]
def lift(mask, nm, base=None):
    base = X.has if base is None else base
    out = []
    for y in ('2023', '2024', '2025', '2026'):
        t = X[(X.y == y) & base]; m = mask[t.index]
        if m.sum() < 20: out.append(f'{y}: n{int(m.sum())}'); continue
        r1, r0 = t.x3[m].mean(), t.x3[~m].mean(); out.append(f'{y}: n{int(m.sum())} {r1*100:.2f}% vs {r0*100:.2f}% (x{r1/max(r0,1e-9):.1f})')
    print(f'{nm:46s} ' + ' | '.join(out), flush=True)
print('stock-days', len(X), 'with options activity', X.has.mean().round(3))
lift(X.has, 'any options traded that day', base=X.d.notna())
for z in (3, 5, 10): lift(X.cvz >= z, f'call volume >= {z}x its 20d average')
for z in (3, 5): lift(X.cv3z >= z, f'3-day call volume >= {z}x normal')
lift(X.cpr >= 3, 'calls >= 3x puts')
lift((X.cvz >= 5) & (X.cpr >= 3), 'call surge 5x AND calls >= 3x puts')
lift((X.cvz >= 5) & (X.short >= .7), 'call surge 5x mostly short-dated')
lift(X.cn_dv >= .1, 'call $ >= 10% of stock $ volume')
lift(X['first'] <= 20, 'options newly listed (first 20 days)')
import json as _j
ctrl = set(_j.load(open('/tmp/ov1.json'))['syms'][-600:])
print('--- random control stocks only ---')
X0 = X; X = X0[X0.s.isin(ctrl)]
lift(X.cv3z >= 3, '3-day call volume >= 3x normal')
lift(X.cn_dv >= .1, 'call $ >= 10% of stock $ volume')
lift(X.cpr >= 3, 'calls >= 3x puts')
X = X0
X.to_pickle('/home/claude/elis-gbm/rk_flow.pkl')
