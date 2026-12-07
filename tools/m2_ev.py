import pandas as pd, numpy as np
P = pd.read_pickle('PX.pkl')[['s','d','h','c']]; g = P.groupby('s')
P['oa_p'] = g.c.shift(1) / g.h.transform(lambda z: z.cummax()).groupby(P.s).shift(1)
X = pd.read_pickle('orbx3.pkl'); X = X[X.e.notna()].merge(P[['s','d','oa_p']], on=['s','d'])
for c in ['stopped','t50','t100']: X[c] = X[c].astype(float)
X = X[(X.risk > 0) & (X.risk <= 0.2)].copy()
X['opm'] = X.o / X.pc / (1 + X.pmhi)
def R(q, slip=0.005, fee=0.002, exit='close'):
    ex = np.where(q.stopped == 1, q.xstop, q.xc) if exit == 'close' else q[exit].values
    if exit != 'close': ex = np.where((q.stopped == 1) & (q.xstop < ex), np.minimum(q.xstop, ex), ex)
    r = (1 + ex) / (1 + slip) - 1 - fee
    return r / q.risk
def rep(q, nm, **kw):
    out = []
    for y, gq in q.groupby('y'):
        r = R(gq, **kw); out.append(f"{y}: n{len(gq):3d} R {r.mean():+.2f} w/o best {np.sort(r)[:-1].mean():+.2f} win {(r>0).mean()*100:3.0f}%")
    print(nm.ljust(52), ' | '.join(out))
