# Theme heat (causal, from closes): within the same 2-digit SIC group, how many stocks are running (20d +50%) and the group's median 20d return; plus market-wide count of runners.
import pandas as pd, numpy as np, json
U = pd.read_pickle('rk_U.pkl'); sic = json.load(open('sic2.json'))
U['g'] = U.s.map(sic).fillna('xx')
U['run'] = (U.ret20 > .5).astype('float32'); U['run5'] = (U.ret5 > .3).astype('float32') if 'ret5' in U else U['run']
G = U.groupby(['d', 'g']).agg(g_n=('s', 'size'), g_run=('run', 'sum'), g_run5=('run5', 'sum'), g_med20=('ret20', 'median')).reset_index()
G['g_runfrac'] = G.g_run / G.g_n
U = U.merge(G, on=['d', 'g'], how='left')
U['g_run_ex'] = U.g_run - U.run  # others in the group, not this stock
mk = U.groupby('d').run.sum().rename('mkt_run'); U = U.merge(mk, left_on='d', right_index=True)
U['g_run_10d'] = U.sort_values('d').groupby(['g'])['g_run'].transform(lambda z: z.rolling(10, min_periods=1).mean())
for c in ('g_n', 'g_run', 'g_run5', 'g_med20', 'g_runfrac', 'g_run_ex', 'mkt_run', 'g_run_10d'): U[c] = U[c].astype('float32')
U = U.drop(columns=['g', 'run', 'run5'])
U.to_pickle('rk_U4.pkl'); print(U.shape)
U['y'] = U.d.str[:4]; U['x3'] = U.mult >= 3
U['b'] = pd.cut(U.g_run_ex, [-1, 0, 1, 3, 999])
print(U[U.y >= '2023'].groupby(['b', 'y'], observed=True).x3.mean().unstack('y').mul(100).round(2))
