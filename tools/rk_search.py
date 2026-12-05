# Rocket search, no look-ahead. Train 2023-24, blind 2025-26. Metric: compounded book (1/4 size, first 2 signals/month, 6% cost) vs random picks.
import pandas as pd, numpy as np, itertools, gc, sys
U = pd.read_pickle('rk_U.pkl'); U = U[U.ret.notna() | (U.d >= '2026-09-01')].copy()
U['y'] = U.d.str[:4]; U['m'] = U.d.str[:7]
FE = [c for c in U.columns if c not in ('s', 'd', 'c', 'mult', 'lab', 'ret', 'y', 'm', 'big')]
for c in FE: U['p_' + c] = U.groupby('d')[c].rank(pct=True).astype('float32')
U = U.sort_values(['d', 's']).reset_index(drop=True); gc.collect()
COST = .06
def book(Z, frac=.25):
    # Z: candidate rows sorted by date; take first 2 per month, skip stock already held (approx: one entry per stock per 60 trading days)
    eq = 1.; n = 0; held = {}; per = {}
    for s, d, m, r in zip(Z.s.values, Z.d.values, Z.m.values, Z.ret.values):
        if per.get(m, 0) >= 2 or np.isnan(r): continue
        if s in held and held[s] > d: continue
        held[s] = str(pd.Timestamp(d) + pd.Timedelta(days=90))[:10]; per[m] = per.get(m, 0) + 1
        eq *= 1 + frac * (r - COST); n += 1
    return (eq - 1) * 100, n
def rnd(Mk, y, seeds=20):
    Z = U[Mk & (U.y == y)]
    if not len(Z): return np.nan
    out = []
    for sd in range(seeds):
        z = Z.sample(frac=1, random_state=sd).sort_values('m', kind='stable'); out.append(book(z)[0])
    return np.median(out)
YRS = ['2023', '2024', '2025', '2026']
def evalrule(rule):
    mk = np.ones(len(U), bool)
    for c, hi, q in rule: mk &= (U['p_' + c].values >= q) if hi else (U['p_' + c].values <= q)
    return mk
def score(mk, yrs):
    return [book(U[mk & (U.y == y).values])[0] for y in yrs]
# stage 1: single conditions ranked by mean trade return on 2023-24 (net cost), then combos
TR = (U.y.isin(['2023', '2024'])).values & U.ret.notna().values
conds = [(c, hi, q) for c in FE for hi in (True, False) for q in ((.9, .95) if hi else (.1, .05))]
st = []
for cd in conds:
    mk = evalrule([cd]) & TR
    if mk.sum() < 300: continue
    r = U.ret.values[mk]; st.append((float(np.mean(r)), float((r >= .99).mean()), int(mk.sum()), cd))
st.sort(key=lambda x: -x[0]); print('top single conditions (2023-24, mean raw trade return):'); [print(f'  {a*100:+.1f}% dbl {b*100:.1f}% n{n} {cd}') for a, b, n, cd in st[:25]]
top = [x[3] for x in st[:22]]
res = []
for k in (2, 3):
    for rule in itertools.combinations(top, k):
        if len({c for c, _, _ in rule}) < k: continue
        mk = evalrule(rule)
        if (mk & TR).sum() < 40: continue
        s23, s24 = score(mk, ['2023', '2024'])
        res.append((min(s23, s24), s23, s24, rule))
res.sort(key=lambda x: -x[0])
print('\nbest by worst train year (book, 6% cost) -> blind 2025/2026 vs random from universe:', flush=True)
base = np.ones(len(U), bool)
rb = {y: rnd(base, y) for y in YRS}; print('  random universe:', {y: round(v) for y, v in rb.items()})
for mn, s23, s24, rule in res[:25]:
    mk = evalrule(rule); b25, b26 = score(mk, ['2025', '2026'])
    print(f'  train {s23:+6.0f}% {s24:+6.0f}% | BLIND {b25:+6.0f}% {b26:+6.0f}% | n{int(mk.sum())} ' + ' & '.join(f"{c} {'top' if hi else 'bot'} {int(round((1-q if hi else q)*100))}%" for c, hi, q in rule), flush=True)
pd.to_pickle(res[:200], 'rk_res.pkl')
