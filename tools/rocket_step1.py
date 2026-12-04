# Rocket hunt step 1: find every big winner (+100% / +300% within 20/60 trading days) on the full honest history.
import pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['o1'] = g['o'].shift(-1)
hn = g['h'].shift(-1)
for H in (20, 60):
    F[f'hi{H}'] = hn.groupby(F.s).transform(lambda x: x[::-1].rolling(H, min_periods=1).max()[::-1]).astype('float32')
F['dv50'] = (F.c * F.v).groupby(F.s).transform(lambda x: x.rolling(50, min_periods=20).mean()).astype('float32')
U = F[(F.c >= 1) & (F.dv50 >= 1e6) & F.o1.notna()].copy()
for H in (20, 60): U[f'mult{H}'] = U[f'hi{H}'] / U.o1
print('rows in universe', len(U), 'stocks', U.s.nunique(), flush=True)
def events(col, x):
    f = U[U[col] >= x].sort_values(['s', 'd']).copy()
    dt = pd.to_datetime(f.d); gap = dt.groupby(f.s).diff().dt.days
    f['ev'] = (gap.isna() | (gap > 30)).cumsum()       # a run of flagged days = one event; first day = the setup day
    return f.groupby('ev').agg(s=('s', 'first'), d=('d', 'first'), mult=(col, 'max'), c=('c', 'first')).reset_index(drop=True)
for col, x in (('mult20', 2), ('mult60', 2), ('mult60', 4), ('mult60', 10)):
    e = events(col, x); e['y'] = e.d.str[:4]
    print(f'\n{col} >= {x}x: events per year', e.groupby('y').size().to_dict(), flush=True)
    if x >= 4: print(e.sort_values('mult', ascending=False).head(15).round(1).to_string(index=False))
e2 = events('mult60', 2); e2.to_pickle('rockets_60_2x.pkl')
print('\nBYND events:', e2[e2.s == 'BYND'].round(2).to_string(index=False))
print('GME events:', e2[e2.s == 'GME'].round(2).to_string(index=False))
