# Ignition: minute-chart features of each alert day (days 1-5 after a Rocket alert). Label: the stock doubles within 20 trading days
# from the next open. Walk-forward: train on earlier years, test on the next. Does the minute chart tell which day starts the run?
import pandas as pd, numpy as np, lightgbm as lgb
exec(open('rk_intraday.py').read().split("RULES = [")[0])
rows = []
for r in AL.itertuples():
    inf = INFO.get((r.s, r.d))
    if not inf: continue
    rng, v50 = inf; i0 = np.searchsorted(td, r.d, side='right'); D_, A_ = idx[r.s]
    for k in range(5):
        if i0 + k >= len(td): break
        d = td[i0 + k]; a = bars(r.s, d)
        if a is None: continue
        jd = np.searchsorted(D_, d)
        if jd >= len(D_) or D_[jd] != d or jd == 0: continue
        reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]; pre = a[a[:, 0] < 570]
        if len(reg) < 60 or abs(reg[-1, 4] / A_[jd, 3] - 1) > .03: continue
        pc = A_[jd - 1, 3]; o, c = reg[0, 1], reg[-1, 4]; h, l = reg[:, 2].max(), reg[:, 3].min()
        t = reg[:, 0] - 570; cv = np.cumsum(reg[:, 5]); vw = np.cumsum(reg[:, 6] * reg[:, 5]) / np.maximum(cv, 1)
        f1 = reg[t < 60]; vday = reg[:, 5].sum()
        if not len(f1): continue
        fut = A_[jd + 1:jd + 21]
        if len(fut) < 5: continue
        lab = float(fut[:, 1].max() >= 2 * fut[0, 0])
        rows.append(dict(s=r.s, d=d, y=d[:4], k=k, lab=lab,
            gap=o / pc - 1, ret=c / pc - 1, clv=(c - l) / (h - l + 1e-9), rng=(h - l) / pc / max(rng, 1e-3),
            rv1=f1[:, 5].sum() / (v50 * 60 / 390 + 1), rvd=vday / (v50 + 1), pre=pre[:, 5].sum() / (v50 + 1),
            vwhold=np.mean(reg[:, 4] > vw), late=(c / reg[t < 330][-1, 4] - 1) if (t < 330).any() else 0,
            hod_late=float(np.argmax(reg[:, 2]) > len(reg) * .7), f1ret=f1[-1, 4] / o - 1))
X = pd.DataFrame(rows); FE = ['k', 'gap', 'ret', 'clv', 'rng', 'rv1', 'rvd', 'pre', 'vwhold', 'late', 'hod_late', 'f1ret']
print('alert-days', len(X), 'base 2x-in-20d rate by year', X.groupby('y').lab.mean().round(3).to_dict())
for ty in ('2025', '2026'):
    tr = X[X.y < ty]; te = X[X.y == ty].copy(); sc = np.zeros(len(te))
    for sd in (1, 2, 3):
        m = lgb.train(dict(objective='binary', learning_rate=.03, num_leaves=15, min_child_samples=50, feature_fraction=.8, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1), lgb.Dataset(tr[FE], tr.lab), 300)
        sc += m.predict(te[FE])
    te['sc'] = sc; te['dec'] = pd.qcut(te.sc.rank(method='first'), 10, labels=False)
    print(ty, 'test: 2x rate by score decile (0=low..9=high):', te.groupby('dec').lab.mean().round(3).tolist(), 'base', round(te.lab.mean(), 3))
X.to_pickle('rk_ignite.pkl')
