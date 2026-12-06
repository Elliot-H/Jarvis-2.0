# Robust test harness for Rocket rules: month-window offsets 1..26, both seed sets, 4% cost, with and without each year's best trade.
import pandas as pd, numpy as np
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o', 'h', 'l', 'c']].values) for s, x in PX.groupby('s')}; td = np.array(sorted(PX.d.unique())); del PX
_U = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20']]; RG = {(s, d): r for s, d, r in zip(_U.s, _U.d, _U.range20)}; del _U
def exit_atr(s, d, N=120):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i + N]
    if len(P) < 2: return np.nan, 0
    w = min(.6, max(.25, 5 * (RG.get((s, d)) or .1))); e = P[0, 0]; pk = e
    for k, (o, h, l, c) in enumerate(P):
        st = max(e * (1 - w), pk * (1 - w))
        if k and o <= st: return o / e - 1, k
        if l <= st: return st / e - 1, k
        pk = max(pk, h)
    return P[-1, 3] / e - 1, len(P)
def exit_tp(tp, sl, N):
    def f(s, d):
        D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i + N]
        if len(P) < 2: return np.nan, 0
        e = P[0, 0]
        for k, (o, h, l, c) in enumerate(P):
            if k and o <= e * (1 - sl): return o / e - 1, k
            if k and o >= e * (1 + tp): return o / e - 1, k
            if l <= e * (1 - sl): return -sl, k
            if h >= e * (1 + tp): return tp, k
        return P[-1, 3] / e - 1, len(P)
    return f
def run(picks, exitf, per_m=2, frac=.25, maxopen=4, shift=0, cost=.04, drop_best=False):
    per = {}; last = {}; openq = []; R = []
    for s_, d in zip(picks.s, picks.d):
        m = (pd.Timestamp(d) - pd.Timedelta(days=shift)).strftime('%Y-%m')
        if per.get(m, 0) >= per_m: continue
        if s_ in last and (pd.Timestamp(d) - pd.Timestamp(last[s_])).days < 30: continue
        openq = [x for x in openq if x > d]
        if len(openq) >= maxopen: continue
        r, k = exitf(s_, d)
        if np.isnan(r): continue
        per[m] = per.get(m, 0) + 1; last[s_] = d; openq.append(td[min(np.searchsorted(td, d) + 1 + k, len(td) - 1)]); R.append(r)
    a = np.array(R)
    if drop_best and len(a): a = np.sort(a)[:-1]
    eq = 1.
    for v in a: eq *= 1 + frac * (v - cost)
    return (eq - 1) * 100
def report(name, load, exitf, per_m=2, frac=.25, maxopen=4, sets=(1, 11)):
    cells = []
    for sd in sets:
        for ty in ('2024', '2025', '2026'):
            P = load(sd, ty)
            offs = [run(P, exitf, per_m, frac, maxopen, sh) for sh in (0, 5, 10, 15, 20, 25)]
            nb = [run(P, exitf, per_m, frac, maxopen, sh, drop_best=True) for sh in (0, 5, 10, 15, 20, 25)]
            cells.append((np.median(offs), min(offs), np.median(nb)))
    ok = all(c[0] > 0 and c[1] > -15 and c[2] > 0 for c in cells)
    print(f"{'PASS ' if ok else 'fail '}{name}: " + ' | '.join(f'{c[0]:+.0f}/{c[1]:+.0f}/{c[2]:+.0f}' for c in cells) + '   (median over offsets / worst offset / median without best trade; set1 24 25 26, set11 24 25 26)', flush=True)
    return ok
