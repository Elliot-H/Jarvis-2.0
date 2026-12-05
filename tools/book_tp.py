TP = [.75, .03, .12]
"""Day-by-day book sim for the live Elis rule, with exit/entry variants. Usage: python3 book.py"""
import pickle, numpy as np
def exits(p, tp, sl, tl=None, trail=None):
    ent = p[0, 0]; best = ent
    for k in range(20):
        o, h, l, c = p[k]
        if np.isnan(c): return max(k - 1, 0), (p[k - 1, 3] if k else ent)
        stop = ent * (1 - sl)
        if trail and best >= ent * (1 + trail[0]): stop = max(stop, best * (1 - trail[1]))
        if k and o <= stop: return k, o
        if k and o >= ent * (1 + tp): return k, o
        if l <= stop: return k, stop
        if h >= ent * (1 + tp): return k, ent * (1 + tp)
        best = max(best, h)
        if tl and k == tl and c < ent: return k, c
    return 19, p[19, 3]
def run(pkl, y, size=1/7, brake=.08, tl=None, trail=None, second=False, start=80000.):
    cand, paths = pickle.load(open(pkl, 'rb'))
    cand = cand.assign(sc=cand.groupby('d').up.rank(pct=True) + 2 * cand.groupby('d').big.rank(pct=True))
    t = cand[(cand.up >= .55) & (cand.vol20 >= .02) & (cand.range >= .015)]
    pk = t.sort_values(['d', 'sc'], ascending=[True, False]).groupby('d').head(2 if second else 1)
    cal = sorted(cand.d.unique()); ci = {d: i for i, d in enumerate(cal)}
    pk = pk[(pk.d >= f'{int(y)-1}-12-31') & (pk.d < f'{y}-12-31')]; days = [d for d in cal if d[:4] == y]
    tr = {}
    for i, r in pk.iterrows():
        p = paths[i]
        if np.isnan(p[0, 0]): continue
        k, x = exits(p, float(np.clip(TP[0] * r.vol20, TP[1], TP[2])), .35, tl, trail)
        tr.setdefault(ci[r.d] + 1, []).append(dict(e=p[0, 0], xi=ci[r.d] + 1 + k, x=x, p=p[:, 3]))
    cash = start; pos = []; peak = hi = start; pause = 0; mdd = 0; n = w = 0
    for d in days:
        i = ci[d]
        eq = lambda: cash + sum(q['q'] * (q['p'][min(i - q['i'], 19)] if not np.isnan(q['p'][min(i - q['i'], 19)]) else q['e']) for q in pos)
        E = eq()
        if pause > 0: pause -= 1
        elif E < peak * (1 - brake): pause = 5; peak = E
        if pause == 0:
            for j, t_ in enumerate(tr.get(i, [])):
                if j == 1 and cash < 2 * size * E: break  # second pick only with idle cash
                qn = int(min(size * E, cash) / t_['e'])
                if qn > 0: cash -= qn * t_['e'] * 1.001; pos.append(dict(q=qn, i=i, **t_))
        keep = []
        for q in pos:
            if q['xi'] <= i: cash += q['q'] * q['x'] * .999; n += 1; w += q['x'] > q['e'] * 1.002
            else: keep.append(q)
        pos = keep; E = eq(); hi = max(hi, E); mdd = max(mdd, 1 - E / hi); peak = max(peak, E)
    return (E / start - 1) * 100, mdd * 100, w / max(n, 1) * 100, n
if __name__ == '__main__':
    V = {'live': {}, 'loser10': dict(tl=10), 'loser5': dict(tl=5), 'loser15': dict(tl=15), 'trail2/3': dict(trail=(.02, .03)), 'trail3/5': dict(trail=(.03, .05)), 'second': dict(second=True), 'second+loser10': dict(second=True, tl=10)}
    for name, kw in V.items():
        out = []
        for pkl in ('research_live15.pkl', 'research_live15b.pkl'):
            for y in ('2024', '2025', '2026'):
                r = run(pkl, y, **kw); out.append(f'{r[0]:+.0f}/{r[1]:.0f}/{r[2]:.0f}')
        print(f'{name:16s}', ' '.join(out), flush=True)
