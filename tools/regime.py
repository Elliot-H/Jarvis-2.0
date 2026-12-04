import pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
spy = F[F.s == 'SPY'][['d', 'c']].set_index('d').c if (F.s == 'SPY').any() else None
print('SPY rows', 0 if spy is None else len(spy), flush=True)
F['r'] = g['c'].pct_change(); F['dv'] = F.c * F.v
liq = F[(F.c >= 5) & (F.dv >= 5e6)]
eq = (1 + liq.groupby('d').r.median().fillna(0).clip(-.2, .2)).cumprod()
lo52 = F.c <= g['c'].transform(lambda x: x.rolling(252, min_periods=60).min())
R = pd.DataFrame({'eq': eq})
if spy is not None: R['spy'] = spy.reindex(R.index).ffill()
base = R['spy'] if spy is not None else R['eq']
R['above50'] = (base / base.rolling(50).mean() - 1); R['above200'] = (base / base.rolling(200).mean() - 1)
R['mvol20'] = base.pct_change().rolling(20).std() * np.sqrt(252)
R['newlow'] = F[(F.c >= 5)].assign(lo=lo52).groupby('d').lo.mean().reindex(R.index)
R.to_pickle('regime.pkl'); print(R.loc[['2022-03-01', '2022-06-15', '2022-10-14', '2024-06-03', '2025-04-08']].round(3) if '2025-04-08' in R.index else R.tail())
