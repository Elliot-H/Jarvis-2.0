# Rocket alerts as a watch list: buy only after the first +20% day on 2x+ volume within 20 trading days of the alert (next open). Exit: ATR5 trail.
import pandas as pd, numpy as np
exec(open('rk_ride2.py').read().split("rows = []")[0])
U = pd.read_pickle('rk_U.pkl')[['s', 'd', 'vsurge']]; VS = {s: dict(zip(x.d.values, x.vsurge.values)) for s, x in U.groupby('s')}; del U
MM = pd.read_pickle('rk_U3.pkl')[['s', 'd', 'mult']]; MULT = {(s, d): m for s, d, m in zip(MM.s, MM.d, MM.mult)}; del MM
rows = []
for sd in (1, 11):
    for ty in ('2024', '2025', '2026'):
        Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values('d'); Z['dt'] = pd.to_datetime(Z.d); keep = []; last = {}
        for s, t in zip(Z.s, Z.dt):
            if s in last and (t - last[s]).days < 30: keep.append(False); continue
            last[s] = t; keep.append(True)
        Z = Z[np.array(keep)]
        for gate, vmin in ((.2, 2), (.15, 1.5), (.3, 3), (0, 0)):
            r_, x3 = [], []
            for s, d in zip(Z.s, Z.d):
                D, A = idx[s]; i = np.searchsorted(D, d, side='right')
                trig = None
                if gate == 0: trig = d
                else:
                    for k in range(i, min(i + 20, len(D))):
                        if k == 0: continue
                        if A[k, 3] / A[k - 1, 3] - 1 >= gate and VS.get(s, {}).get(D[k], 0) >= vmin: trig = D[k]; break
                if trig is None: continue
                r_.append(ride(s, trig, 'atr5')); x3.append(MULT.get((s, trig), np.nan) >= 3)
            r_ = np.array(r_, float)
            rows.append(dict(set=sd, y=ty, rule=f'+{int(gate*100)}% day on {vmin}x vol' if gate else 'buy at alert', n=len(r_), avg=np.nanmean(r_) * 100, win=np.nanmean(r_ > 0) * 100, x3=np.mean(x3) * 100, big=np.nanmean(r_ >= 1.5) * 100))
R = pd.DataFrame(rows)
print(R.pivot_table(index='rule', columns=['y', 'set'], values=['n', 'avg', 'x3']).round(0).to_string())
