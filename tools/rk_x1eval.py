import pandas as pd, numpy as np
PX = pd.read_pickle('rk_PX.pkl'); idx = {s: (x.d.values, x[['o','h','l','c']].values) for s, x in PX.groupby('s')}; del PX
def one(s, d, mode):
    D, A = idx[s]; i = np.searchsorted(D, d, side='left')
    if i+1 >= len(A): return np.nan, np.nan
    c0 = A[i,3]; o,h,l,c = A[i+1]
    if mode == 'close':          # buy at today's close, sell next day at 2x (or the open if it gapped past 2x), else next close
        e = c0; x = o if o >= 2*e else (2*e if h >= 2*e else c)
    else:                        # buy at next open, sell same day at 2x, else that day's close
        e = o; x = 2*e if h >= 2*e else c
    return (x/e - 1 if e > 0 else np.nan), (h/e - 1 if e > 0 else np.nan)
for st in ('1','11'):
  for ty in ('2024','2025','2026'):
    Z = pd.read_pickle(f'rk_gbm15_x2_3_{st}_{ty}.pkl').sort_values('sc', ascending=False)
    for mode in ('open','close'):
      out=[]
      for top in (200, 50, 20):
        T = Z.head(top); R = np.array([one(s, d, mode) for s, d in zip(T.s, T.d)]); r = R[:,0]-0.04; pk = R[:,1]
        out.append(f'top{top}: avg {np.nanmean(r)*100:+5.1f}% win {np.nanmean(r>0)*100:2.0f}% peak≥100% {np.nanmean(pk>=1)*100:4.1f}% peak≥50% {np.nanmean(pk>=.5)*100:4.1f}%')
      print(f'set{st} {ty} buy@{mode:5s} |', ' | '.join(out))
