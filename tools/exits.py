# Exit-rule tests on the live picks (daily-swing take profit, -35% stop, 20 days): time stops and letting winners run
import numpy as np, itertools
exec(open('tweaks.py').read().split("def run(")[0])
def sim(p, ent, tp, mode, a, b):
    sl = ent * .65
    for k in range(20):
        o, h, l, c = p[k]
        if np.isnan(c): return (p[k - 1, 3] if k else ent) / ent - 1
        if k and o <= sl: return o / ent - 1
        if l <= sl: return -.35
        if mode == 'trail' and h >= ent * (1 + tp):
            # target reached: keep riding with a floor at +a*tp; sell at +b*tp or at the floor
            floor, top = ent * (1 + a * tp), ent * (1 + b * tp)
            for j in range(k, 20):
                o2, h2, l2, c2 = p[j]
                if np.isnan(c2): return (p[j - 1, 3]) / ent - 1
                if j > k and o2 <= floor: return o2 / ent - 1
                if l2 <= floor and j > k: return floor / ent - 1
                if h2 >= top: return top / ent - 1
            return p[19, 3] / ent - 1
        if k and o >= ent * (1 + tp): return o / ent - 1
        if h >= ent * (1 + tp): return tp
        if mode == 'time' and k == a - 1 and c < ent * (1 - b): return c / ent - 1
    return p[19, 3] / ent - 1
def run(mode, a, b):
    out = {}
    for y in ['2024', '2025', '2026']:
        rs = []
        for i, r in pk[pk.y == y].iterrows():
            p = paths[i]; ent = p[0, 0]
            if np.isnan(ent): continue
            rs.append(sim(p, ent, float(np.clip(r.vol20, .02, .12)), mode, a, b) - .002)
        rs = np.array(rs); eq = 3000.
        for x in rs: eq += eq / 20 * x
        out[y] = (len(rs), round((rs > 0).mean() * 100, 1), round(float(eq / 3000 - 1) * 100, 1), round(float(rs.min()) * 100, 1))
    return out
print('current          ', run('none', 0, 0))
for a, b in itertools.product([5, 8, 10, 12, 15], [0.03, 0.05, 0.08, 0.1]): print(f'time stop day {a:>2} if down >{int(b*100)}%', run('time', a, b))
for a, b in [(0, 2), (0.5, 2), (0.5, 3), (0.25, 1.5), (0.5, 1.5)]: print(f'let winners run: floor +{a}x target, sell at {b}x', run('trail', a, b))
