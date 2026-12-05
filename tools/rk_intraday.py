# Rocket stage 2 (Owner 2026-12-05: "catch early flags, then zoom in with if-this-then-that"): Rocket alerts are the watch list; on the
# 5 trading days after an alert, buy only when a minute-chart trigger fires. Then a hard stop from the trigger, plus the ATR5 trailing
# stop on daily bars (max 120 days). Rules are picked on 2024-25 and checked blind on 2026.
import pandas as pd, numpy as np, json, gzip, subprocess, itertools
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-m1a.json')); MB = {}
for k, n in enumerate(m['chunks']): MB.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-m1a-c{k}.part{i}') for i in range(n)))))
print('minute stock-days', len(MB), 'with bars', sum(1 for v in MB.values() if v), flush=True)
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o', 'h', 'l', 'c']].values) for s, x in PX.groupby('s')}; td = np.array(sorted(PX.d.unique())); del PX
UU = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20', 'logdv', 'c']]; INFO = {(s, d): (r, np.expm1(l) / c) for s, d, r, l, c in zip(UU.s, UU.d, UU.range20, UU.logdv, UU.c)}; del UU
AL = pd.read_pickle('rk_m1_alerts.pkl'); AL['y'] = AL.d.str[:4]

def et_min(hhmm, d):
    h, mi = int(hhmm[:2]), int(hhmm[3:]); t = pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York')
    return h * 60 + mi + int(t.utcoffset().total_seconds() // 60)

def bars(s, d):
    b = MB.get(f'{s}|{d}') or []
    if not b: return None
    a = np.array([[et_min(x[0], d), x[1], x[2], x[3], x[4], x[5], x[6] or x[4]] for x in b], float)
    return a[np.argsort(a[:, 0])]

def trigger(rule, a, pc, v50):
    """return (entry_price, stop_price, minute_index) or None. a: [min, o, h, l, c, v, vw]"""
    reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]; pre = a[a[:, 0] < 570]
    if len(reg) < 30 or not v50 or not pc: return None
    t = reg[:, 0] - 570; cv = np.cumsum(reg[:, 5]); vw = np.cumsum(reg[:, 6] * reg[:, 5]) / np.maximum(cv, 1)
    kind, p1, p2 = rule
    if kind == 'orb':
        N, X = p1, p2; orr = reg[t < N]
        if not len(orr): return None
        hi, lo = orr[:, 2].max(), orr[:, 3].min()
        for i in np.where(t >= N)[0]:
            if reg[i, 0] >= 900: break
            if reg[i, 2] > hi and cv[i] >= X * v50 * (t[i] + 1) / 390:
                return max(reg[i, 1], hi * 1.001), lo, i
    elif kind == 'gap':
        G, V = p1, p2; o = reg[0, 1]
        if o / pc - 1 < G or pre[:, 5].sum() < V * v50: return None
        i = np.where(t >= 15)[0][0]; c15 = reg[i - 1, 4]
        if c15 > vw[i - 1] and c15 > o: return c15, min(reg[:i, 3].min(), pre[:, 3].min() if len(pre) else 1e9), i - 1
    elif kind == 'vwap':
        D = p1; dipped = False
        for i in range(len(reg)):
            if t[i] > 90: break
            if reg[i, 3] < vw[i] * (1 - D): dipped = True
            if dipped and t[i] >= 5 and reg[i, 4] > vw[i] and reg[i - 1, 4] <= vw[i - 1]:
                return reg[i, 4], reg[:i + 1, 3].min(), i
    elif kind == 'rvol':
        X = p1; i30 = np.where(t >= 30)[0]
        if not len(i30) or i30[0] == 0 or cv[i30[0] - 1] < X * v50 * 30 / 390: return None
        hod = reg[:i30[0], 2].max()
        for i in i30:
            if reg[i, 0] >= 900: break
            if reg[i, 2] > hod: return max(reg[i, 1], hod * 1.001), reg[:i + 1, 3].min(), i
            hod = max(hod, reg[i, 2])
    return None

def run_trade(s, d, a, e, stop, i, w, N=120):
    reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]
    for k in range(i + 1, len(reg)):
        if reg[k, 3] <= stop: return stop / e - 1, 0
    pk = max(e, reg[i:, 2].max())
    D, A = idx[s]; j = np.searchsorted(D, d, side='right'); P = A[j:j + N]
    for k, (o, h, l, c) in enumerate(P):
        st = max(stop, e * (1 - w), pk * (1 - w))
        if o <= st: return o / e - 1, k + 1
        if l <= st: return st / e - 1, k + 1
        pk = max(pk, h)
    return ((P[-1, 3] if len(P) else reg[-1, 4]) / e - 1), len(P)

RULES = [('orb', N, X) for N in (5, 15, 30) for X in (1, 2, 3)] + [('gap', G, V) for G in (.05, .1, .2) for V in (.1, .3)] + [('vwap', D, 0) for D in (.02, .04)] + [('rvol', X, 0) for X in (1, 2, 3)]
def evaluate(rule):
    tr = []
    for r in AL.itertuples():
        inf = INFO.get((r.s, r.d));
        if not inf: continue
        rng, v50 = inf; w = min(.6, max(.25, 5 * rng)); i0 = np.searchsorted(td, r.d, side='right')
        for k in range(5):
            if i0 + k >= len(td): break
            d = td[i0 + k]; a = bars(r.s, d)
            if a is None: continue
            D_, A_ = idx[r.s]; jd = np.searchsorted(D_, d); jj = jd - 1; pc = A_[jj, 3] if jj >= 0 else None
            if jd >= len(D_) or D_[jd] != d: continue
            reg0 = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]
            if not len(reg0) or abs(reg0[-1, 4] / A_[jd, 3] - 1) > .03: continue   # minute close must match the daily close (split-adjustment mismatch otherwise)
            t = trigger(rule, a, pc, v50)
            if t is None: continue
            e, stop, i = t
            if not (0 < stop < e): continue
            ret, hold = run_trade(r.s, d, a, e, stop, i, w)
            tr.append(dict(y=r.y, d=d, s=r.s, e=e, stop=stop, ret=ret, risk=(e - stop) / e, hold=hold)); break
    return pd.DataFrame(tr)
def book(T, risk_budget, cost, cap=.25, maxpos=10):
    eq = 1.; pk = 1.; mdd = 0; openq = []
    for r in T.sort_values('d').itertuples():
        openq = [x for x in openq if x > r.d]
        if len(openq) >= maxpos: continue
        size = min(cap, risk_budget / max(r.risk, .005)); eq *= 1 + size * (r.ret - cost); pk = max(pk, eq); mdd = max(mdd, 1 - eq / pk)
        openq.append(td[min(np.searchsorted(td, r.d) + r.hold, len(td) - 1)])
    return (eq - 1) * 100, mdd * 100
res = {}
for rule in RULES:
    T = evaluate(rule); res[rule] = T
    if not len(T): print(rule, 'no trades'); continue
    line = []
    for y in ('2024', '2025', '2026'):
        t = T[T.y == y]
        if not len(t): line.append(f'{y}: -'); continue
        b, dd = book(t, .01, .01); a = t.ret.values
        line.append(f'{y}: n{len(a)} win {np.mean(a>0)*100:.0f}% avg {a.mean()*100:+.1f}% x2:{int((a>=1).sum())} x3:{int((a>=2).sum())} book {b:+.0f}% dd {dd:.0f}%')
    print(str(rule), ' | '.join(line), flush=True)
pd.to_pickle(res, 'rk_intraday_res.pkl')
