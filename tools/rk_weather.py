import pandas as pd, numpy as np
P = pd.read_pickle('rk_why26.pkl')
P['mom'] = pd.cut(P.ret60, [-9,-.3,-.1,0,.2,.5,99])
print(P.groupby(['mom','y'], observed=True).ret.agg(['size','mean']).unstack('y').round(3))
U = pd.read_pickle('rk_U2.pkl')[['s','d','ret','lab','c','ret60']]
td = np.array(sorted(U.d.unique()))
# rocket weather: of stock-days that STARTED 60 trading days ago (outcome now known), what share doubled? causal.
W = U.groupby('d').agg(dbl=('lab','mean'), avg=('ret','mean')).reset_index()
W['dbl_known'] = W.dbl.shift(60); W['avg_known'] = W.avg.shift(60)
W['dbl_s'] = W.dbl_known.rolling(20).mean(); W['avg_s'] = W.avg_known.rolling(20).mean()
# also: share of universe making new 60d highs today (breadth of momentum), causal
U['up60'] = U.ret60 > .5
W = W.merge(U.groupby('d').up60.mean().rename('hot').reset_index(), on='d'); W['hot_s'] = W.hot.rolling(10).mean()
W['m'] = W.d.str[:7]
print(W.groupby('m')[['dbl_s','avg_s','hot_s']].last().iloc[12::2].round(3).to_string())
W[['d','dbl_s','avg_s','hot_s']].to_pickle('rk_weather.pkl')
