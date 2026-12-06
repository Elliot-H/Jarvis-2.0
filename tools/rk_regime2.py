import pandas as pd, numpy as np
exec(open('rk_short.py').read().split("def ride_tp")[0])
U = pd.read_pickle('rk_U.pkl')[['s','d','ret20','logdv','c']]
P = pd.read_pickle('rk_PX.pkl')[['s','d','c']].sort_values(['s','d']); P['ma50'] = P.groupby('s').c.transform(lambda z: z.rolling(50).mean())
U = U.merge(P[['s','d','ma50']], on=['s','d'], how='left')
G = U.groupby('d').agg(n100=('ret20', lambda x: (x >= 1).sum()), dv=('logdv', lambda x: np.expm1(x).sum()), br=('c', 'size')).reset_index()
br = U.assign(a=U.c > U.ma50).groupby('d').a.mean().rename('breadth'); G = G.merge(br, left_on='d', right_index=True)
G = G.sort_values('d'); G['n100s'] = G.n100.rolling(10).mean(); G['dvt'] = G.dv.rolling(20).mean() / G.dv.rolling(120).mean()
for c in ('n100s', 'dvt', 'breadth'): G[c + '_hi'] = G[c] > G[c].rolling(250, min_periods=120).median().shift(1)
GD = G.set_index('d')
def simr(sd, ty, per_m, frac, maxopen, gate, shift, cost=.04, drop_best=False):
    Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values(['d','sc'], ascending=[True, False]); per={}; last={}; openq=[]; R=[]
    for s_, d in zip(Z.s, Z.d):
        if gate and not bool(GD.at[d, gate]) if d in GD.index else False: continue
        m = (pd.Timestamp(d) - pd.Timedelta(days=shift)).strftime('%Y-%m')
        if per.get(m,0) >= per_m: continue
        if s_ in last and (pd.Timestamp(d)-pd.Timestamp(last[s_])).days < 30: continue
        openq = [x for x in openq if x > d]
        if len(openq) >= maxopen: continue
        w = min(.6, max(.25, 5 * (RG.get((s_, d)) or .1))); r, k = ride_w(s_, d, w)
        if np.isnan(r): continue
        per[m] = per.get(m,0)+1; last[s_] = d; openq.append(td[min(np.searchsorted(td,d)+1+k, len(td)-1)]); R.append(r)
    a = np.array(R)
    if drop_best and len(a): a = np.sort(a)[:-1]
    eq = 1.
    for v in a: eq *= 1 + frac*(v - cost)
    return (eq-1)*100
for gate in (None, 'n100s_hi', 'dvt_hi', 'breadth_hi'):
    for pm, fr, mo in ((2, .25, 4), (12, .05, 20)):
        res = np.array([[simr(sd, ty, pm, fr, mo, gate, sh) for sd in (1,11) for ty in ('2024','2025','2026')] for sh in (0,5,10,15,20,25)])
        worst = res.min(axis=0); med = np.median(res, axis=0)
        print(f'{str(gate):11s} {pm}/mo: median over offsets ' + ' '.join(f'{v:+.0f}' for v in med) + ' | worst offset ' + ' '.join(f'{v:+.0f}' for v in worst), flush=True)
