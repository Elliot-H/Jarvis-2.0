# Rocket item 1: calls instead of shares on Rocket alerts (loss capped at the premium). Data: ro1 (Massive calls ~30/60 days out at
# ~100/105/110% strikes for each alert's entry day, daily bars with vwap, entry-day minute bars).
import pandas as pd, numpy as np, json, gzip, subprocess
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-ro1.json')); O = {}
for k, n in enumerate(m['chunks']): O.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-ro1-c{k}.part{i}') for i in range(n)))))
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o', 'h', 'l', 'c']].values) for s, x in PX.groupby('s')}; td = np.array(sorted(PX.d.unique())); del PX
RG = {(s, d): r for s, d, r in zip(*[pd.read_pickle('rk_U.pkl')[c] for c in ('s', 'd', 'range20')])}
def alerts(sd):
    rows = []
    for ty in ('2024', '2025', '2026'):
        Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values('d'); last = {}
        for s, d in zip(Z.s, Z.d):
            if s in last and (pd.Timestamp(d) - pd.Timestamp(last[s])).days < 30: continue
            last[s] = d; rows.append((s, d))
    return rows
def stock_exit(s, d, w, N=120):
    D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i + N]
    if len(P) < 2: return None
    e = P[0, 0]; pk = e
    for k, (o, h, l, c) in enumerate(P):
        st = max(e * (1 - w), pk * (1 - w))
        if (k and o <= st) or l <= st: return D[i + k]
        pk = max(pk, h)
    return D[i + len(P) - 1]
def opt_trade(x, d1, xday, mode, slip=.02):
    B = pd.DataFrame(x.get('bars') or [], columns=['d', 'o', 'h', 'l', 'c', 'v', 'vw'])
    if B.empty or B.d.iloc[0] != d1: return None
    mn = pd.DataFrame(x.get('min') or [], columns=['t', 'o', 'h', 'l', 'c', 'v', 'vw']); e0 = np.nan
    if len(mn):
        et = pd.to_datetime(mn.t, unit='ms', utc=True).dt.tz_convert('America/New_York'); mm = et.dt.hour * 60 + et.dt.minute
        w = mn[(mm >= 585) & (mm < 630)]
        if len(w) and w.v.sum() > 0: e0 = float((w.vw * w.v).sum() / w.v.sum())
    if not np.isfinite(e0): e0 = B.vw.iloc[0] or B.o.iloc[0]
    if not e0 or e0 <= 0: return None
    e = e0 * (1 + slip); exp_cut = (pd.Timestamp(x['exp']) - pd.Timedelta(days=10)).strftime('%Y-%m-%d')
    if mode == 'stock':
        b2 = B[B.d <= min(xday, exp_cut)]
        if b2.empty: b2 = B.iloc[:1]
        return (b2.vw.iloc[-1] or b2.c.iloc[-1]) * (1 - slip) / e - 1
    tgt = 3.0 if mode == 'x3' else 5.0
    for r in B.itertuples():
        if r.d > exp_cut: break
        if r.h >= e * tgt: return tgt * (1 - slip) - 1
        last = r
    b2 = B[B.d <= exp_cut]; b2 = b2 if len(b2) else B.iloc[:1]
    return (b2.vw.iloc[-1] or b2.c.iloc[-1]) * (1 - slip) / e - 1
for sd in (1, 11):
    for kind in ('30d', '60d'):
        for k in (1.0, 1.1):
            for mode in ('stock', 'x3', 'x5'):
                rows = []
                for s, d in alerts(sd):
                    D, A = idx[s]; i = np.searchsorted(D, d, side='right')
                    if i >= len(D): continue
                    d1 = D[i]; cs = O.get(f'{s}|{d1}')
                    if not cs: continue
                    x = next((c for c in cs if c['target'] == int(kind[:2]) and abs(c['k'] - k) < 1e-6), None)
                    if not x: continue
                    w = min(.6, max(.25, 5 * (RG.get((s, d)) or .1))); xd = stock_exit(s, d, w)
                    if not xd: continue
                    r = opt_trade(x, d1, xd, mode)
                    if r is not None and np.isfinite(r): rows.append((d1, d1[:4], r))
                R = pd.DataFrame(rows, columns=['d', 'y', 'r']).sort_values('d')
                out = []
                for y in ('2024', '2025', '2026'):
                    a = R[R.y == y].r.values
                    if not len(a): out.append(f'{y}: -'); continue
                    eqs = []
                    for f in (.005, .01):
                        eq = 1.; pk = 1.; dd = 0
                        for v in a: eq *= 1 + f * v; pk = max(pk, eq); dd = max(dd, 1 - eq / pk)
                        eqs.append(f'{(eq-1)*100:+.0f}%')
                    out.append(f'{y}: n{len(a)} win {np.mean(a>0)*100:.0f}% avg {a.mean()*100:+.0f}% 3x+ {int((a>=2).sum())} 5x+ {int((a>=4).sum())} book .5%/1% {eqs[0]}/{eqs[1]}')
                print(f'set {sd} {kind} x{k} exit {mode}: ' + ' | '.join(out), flush=True)
