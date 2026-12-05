# Rocket walk-forward model: learn which stock-days lead to big 60-day trades. Train only on years before the test year (with a 60-day gap).
import pandas as pd, numpy as np, lightgbm as lgb, gc
U = pd.read_pickle('rk_U2.pkl'); U['y'] = U.d.str[:4]; U['m'] = U.d.str[:7]
# MARKET MOOD (causal): which kind of stock has been paying off lately? Outcomes of trades that started 60+ trading days ago, averaged over 60 days.
_td = np.array(sorted(U.d.unique())); _g = U.assign(lo=U.offath < .3, hiA=U.offath > .7, cheap=U.c < 3, nonews=U.n_all20 == 0, mom=U.ret60 > .2, dip=U.ret60 < -.2)
MM = pd.DataFrame({'d': _td})
for k in ('lo', 'hiA', 'cheap', 'nonews', 'mom', 'dip'):
    MM['mm_' + k] = _g[_g[k]].groupby('d').ret.mean().reindex(_td).shift(60).rolling(60, min_periods=20).mean().values
MM['mm_all'] = _g.groupby('d').ret.mean().reindex(_td).shift(60).rolling(60, min_periods=20).mean().values
MM['mm_dbl'] = _g.groupby('d').lab.mean().reindex(_td).shift(60).rolling(60, min_periods=20).mean().values
MM['mm_lo_hi'] = MM.mm_lo - MM.mm_hiA; MM['mm_mom_dip'] = MM.mm_mom - MM.mm_dip
U = U.merge(MM.astype({c: 'float32' for c in MM.columns if c != 'd'}), on='d', how='left'); del _g
FE = [c for c in U.columns if c not in ('s', 'd', 'c', 'mult', 'lab', 'ret', 'y', 'm', 'big')]
for c in ('logp', 'logdv', 'si_v', 'si_float', 'vsurge', 'ret20', 'lo252', 'age', 'si_dtc'): U['p_' + c] = U.groupby('d')[c].rank(pct=True).astype('float32'); FE.append('p_' + c)
U = U.sort_values(['d', 's']).reset_index(drop=True); gc.collect()
tdays = np.array(sorted(U.d.unique()))
def book(Z, cost, frac=.25, per_m=2):
    eq = 1.; held = {}; per = {}; rs = []
    for s, d, m, r in zip(Z.s.values, Z.d.values, Z.m.values, Z.ret.values):
        if per.get(m, 0) >= per_m or np.isnan(r): continue
        if held.get(s, '') > d: continue
        i = np.searchsorted(tdays, d); held[s] = tdays[min(i + 60, len(tdays) - 1)]; per[m] = per.get(m, 0) + 1
        eq *= 1 + frac * (r - cost); rs.append(r)
    a = np.array(rs); return (eq - 1) * 100, len(a), (a >= .99).mean() * 100 if len(a) else 0, (a > 0).mean() * 100 if len(a) else 0
import sys
U['big3'] = (U.mult >= 3).astype(float).where(U.ret.notna())
JOBS = [(a.split(':')[0], tuple(int(x) for x in a.split(':')[1].split(','))) for a in sys.argv[1:]]
for target, seeds in [(j[0], j[1]) for j in JOBS]:
  if True:
    out = []
    for ty in ('2024', '2025', '2026'):
        cut = tdays[np.searchsorted(tdays, f'{ty}-01-01') - 61]
        TR = U[(U.d < cut) & U.ret.notna()]; TE = U[U.y == ty].copy()
        yv = TR[target].values if target in ('lab', 'big3') else np.clip(TR.ret.values, -.3, 1.0)
        sc = np.zeros(len(TE))
        for sd in seeds:
            prm = dict(objective='binary' if target in ('lab', 'big3') else 'regression', learning_rate=.03, num_leaves=31, min_child_samples=500, feature_fraction=.7, bagging_fraction=.7, bagging_freq=1, seed=sd, verbose=-1)
            mdl = lgb.train(prm, lgb.Dataset(TR[FE].values.astype('float32'), yv), 400)
            sc += mdl.predict(TE[FE].values.astype('float32'))
        TE['sc'] = sc
        # causal threshold: only buy when today's best score beats the top 0.2% of all scores seen in the trailing 250 days of this test year (first month uses training-period scores)
        hist = np.zeros(0); thr_by_day = {}
        for d, z in TE.groupby('d', sort=True):
            thr_by_day[d] = np.quantile(hist, .998) if len(hist) > 2000 else np.inf
            hist = np.concatenate([hist[-250 * 3000:], z.sc.values])
        TE['ok'] = TE.sc >= TE.d.map(thr_by_day)
        Z = TE[TE.ok].sort_values(['d', 'sc'], ascending=[True, False])
        r2 = book(Z, .02); r6 = book(Z, .06); rnd = book(TE.sample(frac=1, random_state=0).sort_values('d', kind='stable'), .06)
        out.append(f'{ty}: cost2% {r2[0]:+.0f}% cost6% {r6[0]:+.0f}% trades {r6[1]} doubled {r6[2]:.0f}% wins {r6[3]:.0f}% (random {rnd[0]:+.0f}%)')
        TE[TE.ok][['s', 'd', 'sc', 'ret', 'c']].to_pickle(f'rk_gbm5_{target}_{seeds[0]}_{ty}.pkl')
    print(target, seeds, *out, sep='\n  ', flush=True)
