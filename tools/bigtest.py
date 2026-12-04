import pickle, numpy as np, pandas as pd, sys
PK = sys.argv[1] if len(sys.argv) > 1 else 'research_big15.pkl'
cand, paths = pickle.load(open(PK, 'rb'))
cal = sorted(cand.d.unique()); ci = {d: i for i, d in enumerate(cal)}
cand = cand.assign(sc=cand.groupby('d').up.rank(pct=True) + 2 * cand.groupby('d').big.rank(pct=True))
elig = cand[(cand.up >= .55) & (cand.vol20 >= .02) & (cand.range >= .015)]
def ex(p, tp, sl, N):
    ent = p[0, 0]
    for k in range(N):
        o, h, l, c = p[k]
        if np.isnan(c): return max(k - 1, 0), (p[k - 1, 3] if k else ent)
        if k and o <= ent * (1 - sl): return k, o
        if k and o >= ent * (1 + tp): return k, o
        if l <= ent * (1 - sl): return k, ent * (1 - sl)
        if h >= ent * (1 + tp): return k, ent * (1 + tp)
    return N - 1, p[N - 1, 3]
def book(pk, y, tpf, N, size=1/7, start=80000., brake=.08):
    pk = pk[(pk.d >= f'{int(y)-1}-12-31') & (pk.d < f'{y}-12-31')]; days = [d for d in cal if d[:4] == y]; tr = {}
    for i, r in pk.iterrows():
        p = paths[i]
        if np.isnan(p[0, 0]): continue
        tp, n = tpf(r); k, x = ex(p, tp, .35, n); tr[ci[r.d] + 1] = dict(e=p[0, 0], xi=ci[r.d] + 1 + k, x=x, p=p[:, 3])
    cash = start; pos = []; peak = hi = start; pause = 0; mdd = 0; n = w = 0
    for d in days:
        i = ci[d]
        eq = lambda: cash + sum(q['q'] * (q['p'][min(i - q['i'], 19)] if not np.isnan(q['p'][min(i - q['i'], 19)]) else q['e']) for q in pos)
        E = eq()
        if pause > 0: pause -= 1
        elif E < peak * (1 - brake): pause = 5; peak = E
        if pause == 0 and i in tr:
            t_ = tr[i]; qn = int(min(size * E, cash) / t_['e'])
            if qn > 0: cash -= qn * t_['e'] * 1.001; pos.append(dict(q=qn, i=i, **t_))
        keep = []
        for q in pos:
            if q['xi'] <= i: cash += q['q'] * q['x'] * .999; n += 1; w += q['x'] > q['e'] * 1.002
            else: keep.append(q)
        pos = keep; E = eq(); hi = max(hi, E); mdd = max(mdd, 1 - E / hi); peak = max(peak, E)
    return (E / start - 1) * 100, mdd * 100, w / max(n, 1) * 100, n
live = elig.sort_values(['d', 'sc'], ascending=[True, False]).groupby('d').head(1)
res = {'live': [book(live, y, lambda r: (float(np.clip(.75 * r.vol20, .03, .12)), 20), 20) for y in ('2024', '2025', '2026')]}
for L, X, N in (('t6_10', .06, 10), ('t10_10', .10, 10), ('t10_20', .10, 20), ('t15_20', .15, 20)):
    for thr in (.5, .6, .7, .8):
        e = elig[elig[L] >= thr]
        if not len(e): continue
        pk = e.sort_values(['d', L], ascending=[True, False]).groupby('d').head(1)
        res[f'{L} pick>={thr}'] = [book(pk, y, lambda r, X=X, N=N: (X, N), N) for y in ('2024', '2025', '2026')]
        # hybrid: live pick; bigger target only if its big-move score clears thr
        res[f'live+{L}>={thr} tp'] = [book(live, y, lambda r, X=X, N=N, L=L, thr=thr: (X, N) if r[L] >= thr else (float(np.clip(.75 * r.vol20, .03, .12)), 20), 20) for y in ('2024', '2025', '2026')]
for k, v in res.items():
    print(f'{k:24s}', ' '.join(f'{a:+.0f}/{b:.0f}/{c:.0f}/{n}' for a, b, c, n in v), ' minAcc', round(min(x[2] for x in v), 1), flush=True)
