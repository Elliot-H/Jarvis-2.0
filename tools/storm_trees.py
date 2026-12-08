# Better trees: new information (shares outstanding / market cap, short interest, listing age, offerings, float) on clean daily data.
import json, gzip, numpy as np, pandas as pd
D = '/tmp/er/elis/daily/'
def chunks(i):
    m = json.load(open(D + f'full-{i}.json'))
    for k, n in enumerate(m['chunks']): yield json.loads(gzip.decompress(b''.join(open(D + f'full-{i}-c{k}.part{j}', 'rb').read() for j in range(n))))
P = pd.read_pickle('/home/claude/rk/PXf.pkl')[['s','d','o','h','l','c','v','pc','dv50','v50','ret']]
P = P[P.d >= '2022-03-01'].reset_index(drop=True); g = P.groupby('s')
P['bad'] = ((P.o/P.pc >= 2.5) | (P.o/P.pc <= .4) | (P.c/P.pc >= 4) | (P.c/P.pc <= .25)).astype(np.int8)
e = g.o.shift(-1) * 1.01
mh = pd.concat([g.h.shift(-k) for k in range(1, 21)], axis=1).max(axis=1); bb = pd.concat([g.bad.shift(-k) for k in range(1, 21)], axis=1).max(axis=1)
P['m20'] = mh / e; P['b20'] = bb
for k in (1, 5, 20, 60): P[f'r{k}'] = P.c / g.c.shift(k) - 1
P['vs'] = P.v / P.v50; P['oa'] = P.c / g.h.cummax(); P['cir'] = (P.c - P.l) / (P.h - P.l).replace(0, np.nan)
P['vol20'] = g.ret.transform(lambda z: z.rolling(20).std())
P['dt'] = pd.to_datetime(P.d)
def asof(rows, name, lag_days=0, cols=None):
    df = pd.DataFrame(rows, columns=['s', 'k'] + cols); df['k'] = pd.to_datetime(df.k) + pd.Timedelta(days=lag_days)
    return df.sort_values('k')
# shares outstanding (sh1: [date, shares, ?, marketcap]) -> known from that date (+45 days filing lag)
R = [(s, r[0], r[1]) for c in chunks('sh1') for s, rows in c.items() for r in rows if r and r[1]]
SH = asof(R, 'sh', 45, ['shares'])
# short interest (si1: [settlement, SI, avgvol, dtc]) -> published ~10 days after settlement
R = [(s, r[0], r[1], r[3]) for c in chunks('si1') for s, rows in c.items() for r in rows if r]
SI = asof(R, 'si', 10, ['si', 'dtc'])
# offerings / shelf filings (of1: [date, form]) -> count in the prior 90 days
R = [(s, r[0], r[1]) for c in chunks('of1') for s, rows in c.items() for r in rows if r and r[0] and r[0] >= '2021-06-01']
OF = pd.DataFrame(R, columns=['s', 'k', 'form']); OF['k'] = pd.to_datetime(OF.k) + pd.Timedelta(days=1)
LIST = {s: rows[0][3] for c in chunks('dt2') for s, rows in c.items() if rows and rows[0] and rows[0][3]}
FL = {s: rows[-1][1] for c in chunks('fl1') for s, rows in c.items() if rows}
P = P.sort_values('dt')
P = pd.merge_asof(P, SH.rename(columns={'k': 'dt'}), on='dt', by='s', direction='backward')
P = pd.merge_asof(P, SI.rename(columns={'k': 'dt'}), on='dt', by='s', direction='backward')
for days in (30, 90):
    OFc = OF.copy(); OFc['cnt'] = 1; OFc = OFc.sort_values('k')
    x = []
    for s, gg in P.groupby('s'):
        f = OFc[OFc.s == s].k.values
        if not len(f): x.append(pd.Series(0, index=gg.index)); continue
        t = gg.dt.values; hi = np.searchsorted(f, t, side='right'); lo = np.searchsorted(f, t - np.timedelta64(days, 'D'), side='left')
        x.append(pd.Series(hi - lo, index=gg.index))
    P[f'of{days}'] = pd.concat(x)
P['mcap'] = P.c * P.shares; P['si_sh'] = P.si / P.shares; P['age'] = (P.dt - pd.to_datetime(P.s.map(LIST), errors='coerce')).dt.days
P['float_now'] = P.s.map(FL); P['fl_sh'] = P.float_now / P.shares
P['x2'] = ((P.m20 >= 2) & (P.b20 == 0)).astype(np.int8); P['x3'] = ((P.m20 >= 3) & (P.b20 == 0)).astype(np.int8)
P['y'] = P.d.str[:4]
P = P[(P.c >= 1) & (P.dv50 >= 2e5) & P.m20.notna()]
P.drop(columns=['dt']).to_pickle('/home/claude/rk/trees.pkl'); print(P.shape, P[['mcap','si_sh','age','of90','fl_sh']].notna().mean().round(2).to_dict())
