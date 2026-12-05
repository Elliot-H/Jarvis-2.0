import pandas as pd, numpy as np
U = pd.read_pickle('rk_U2.pkl')
PX = pd.read_pickle('rk_PX.pkl'); g = PX.groupby('s')
PX['b1_30'] = g['c'].transform(lambda z: (z < 1).astype(float).rolling(30, min_periods=1).sum()).astype('float32')
PX['min30'] = g['c'].transform(lambda z: z.rolling(30, min_periods=1).min()).astype('float32')
U = U.merge(PX[['s','d','b1_30','min30']], on=['s','d'], how='left'); del PX
P = pd.concat([pd.read_pickle(f'rk_gbm2_lab_{sd}_{ty}.pkl').assign(set=sd, y=ty) for sd in (1,11,21) for ty in ('2024','2025','2026')])
P = P.merge(U.drop(columns=['c','ret','y']), on=['s','d'], how='left')
P['cryp'] = P.n_crypto20 > 0; P['dil'] = P.n_dilute20 > 0; P['b1'] = P.b1_30 > 0; P['news'] = P.n_all20 > 0; P['sq'] = P.n_squeeze20 > 0
print('picks', len(P))
cols = ['c','logdv','age','si_float','turn20','ret20','ret60','offath','vsurge','n_all20','n_crypto20','n_dilute20','b1_30','dsh','gaphold']
print(P.groupby('y')[cols].median().T.round(3))
print('\nshare of picks / avg trade (raw ret) by flag:')
for f in ('cryp','dil','b1','news','sq'):
    t = P.groupby(['y', f]).ret.agg(['size','mean']).unstack(f)
    print(f, '\n', t.round(3))
# price buckets
P['pb'] = pd.cut(P.c, [0,1.5,2,3,5,10,1e9])
print(P.groupby(['y','pb'], observed=True).ret.agg(['size','mean']).unstack('y').round(3))
# universe-wide: how did every eligible stock-day do per year (to see if the whole small-cap pool broke)
print('\nuniverse avg 60d trade ret by year, all / price<3:', U.groupby(U.d.str[:4]).ret.mean().round(3).to_dict(), U[U.c<3].groupby(U.d.str[:4]).ret.mean().round(3).to_dict())
P.to_pickle('rk_why26.pkl')
