# Owner 2026-12-06 22:41: map the 2x/3x runs (start, time to peak, upside left by entry level, fade), then find the flags at the
# START of a run one by one and stacked (chosen on 2024 only), and blind-test on 2025/2026: accuracy among the stocks WE flag.
import pandas as pd, numpy as np, itertools
X = pd.read_pickle('rk_pop_X_10all.pkl')
X['big'] = (X.peak >= 0.5).astype(float)            # from our entry, +50% or more still left
EXS = [c for c in X.columns if (c.startswith('x') and '_' in c and c[1].isdigit()) or c in ('t10', 't20')]
A = lambda z, c: np.average(z[c], weights=z.w) if len(z) else np.nan
print('=== A. ANATOMY of the runs that reached 2x the prior close (2024-26) ===')
R = X[X.x2 == 1]
print('runs', len(R), {y: int(n) for y, n in R.groupby('y').size().items()}, f'(~{len(R)/35:.0f}/month)')
print('minutes from the +10% moment to the high of day: median', R.tpeak.median(), '| 25%', R.tpeak.quantile(.25), '| 75%', R.tpeak.quantile(.75))
print('upside left after buying at the +10% moment: median', f'{R.peak.median()*100:.0f}%', '| share where >= +50% left', f'{(R.peak >= .5).mean()*100:.0f}%')
print('how they end: close vs the high of day median', f'{((R.cl / R.hmax) - 1).median()*100:.0f}%')
for lv in ('15', '30', '50'):
    try:
        Y = pd.read_pickle(f'rk_pop_X_{lv}.pkl'); Y = Y[Y.hmax >= 2 * Y.px] if 'px' in Y else Y
        print(f'buy at the +{lv}% moment instead: median upside left {Y.peak.median()*100:.0f}% (runs that reached 2x)')
    except Exception as e: pass
print('when runs start (minutes after 9:30, the +10% moment):', R.tmin.describe()[['25%', '50%', '75%']].to_dict())
print('\n=== B. FLAGS at the +10% moment (chosen on 2024; accuracy = share of FLAGGED stocks with +50% more upside) ===')
FE = ['tmin', 'gap', 'fromopen', 'px', 'rvol', 'prevol', 'pretr', 'trades', 'tr5', 'vacc', 'vwap', 'mom5', 'mom15', 'prehi', 'nhigh10', 'r20', 'ldv', 'news_min', 'news24', 'news7d']
T24 = X[X.y == '2024']; base = A(T24, 'big'); print('base (all +10% moments) 2024:', f'{base*100:.1f}%', '2025:', f'{A(X[X.y=="2025"],"big")*100:.1f}%', '2026:', f'{A(X[X.y=="2026"],"big")*100:.1f}%')
flags = {}
for f in FE:
    v = T24[f].dropna()
    for q in (0.1, 0.25, 0.75, 0.9):
        th = v.quantile(q); nm = f'{f}{"<=" if q < .5 else ">="}{th:.3g}'
        flags[nm] = (lambda z, f=f, th=th, lo=q < .5: (z[f] <= th) if lo else (z[f] >= th))
single = []
for nm, fn in flags.items():
    z = T24[fn(T24)]
    if z.w.sum() < 300: continue
    single.append((nm, A(z, 'big'), z.w.sum()))
single = sorted(single, key=lambda t: -t[1])
print('single flags, best 12 on 2024 (precision, flagged per year):')
for nm, p, n in single[:12]:
    out = []
    for y in ('2025', '2026'):
        z = X[X.y == y]; z = z[flags[nm](z)]; out.append(f'{y} {A(z, "big")*100:4.1f}%')
    print(f'  {nm:22s} 2024 {p*100:4.1f}% (n~{n:.0f}) | blind ' + ' '.join(out))
# stacking: greedy AND, 2024 only, keep >= 40 flagged a year
chosen = []; cur = T24
for step in range(5):
    best = None
    for nm, fn in flags.items():
        if nm in chosen or any(nm.split('<')[0].split('>')[0] == c.split('<')[0].split('>')[0] for c in chosen): continue
        z = cur[fn(cur)]
        if z.w.sum() < 40: continue
        p = A(z, 'big')
        if best is None or p > best[1]: best = (nm, p)
    if best is None or best[1] <= A(cur, 'big') + 0.005: break
    chosen.append(best[0]); cur = cur[flags[best[0]](cur)]
    line = []
    for y in ('2024', '2025', '2026'):
        z = X[X.y == y]
        for c in chosen: z = z[flags[c](z)]
        r = {e: A(z, e) * 100 - 2 for e in EXS}; b = max(r.items(), key=lambda kv: kv[1]) if len(z) else ('-', np.nan)
        line.append(f'{y}: {z.w.sum()/12:5.1f}/mo hit {A(z, "big")*100:4.1f}% 2x-day {A(z, "x2")*100:4.1f}% best exit {b[0]} {b[1]:+.1f}%')
    print(f'STACK {len(chosen)}: {" & ".join(chosen)}\n    ' + '\n    '.join(line))
