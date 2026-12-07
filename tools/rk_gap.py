# Rocket PRE-OPEN study: can the premarket build-up (volume, trades, price, news) flag today's pop before 9:30?
# Rows: pop/near-pop days (pm1, weighted) + random normal days (pm2, weight ~106) = all stock-days 2024-26 in the universe.
# Features use data up to 9:29 ET only. Trade: buy the 9:30 open +1% slippage; exits target/stop on the regular-session path; 2% cost.
import pandas as pd, numpy as np, pickle, json, gzip, subprocess, os, lightgbm as lgb, gc
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
if not os.path.exists('pm3_arr.pkl'):
    m = json.loads(sh('elis/daily/full-pm3.json')); out = {}
    for k, n in enumerate(m['chunks']):
        for kk, v in json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-pm3-c{k}.part{i}') for i in range(n)))).items():
            if v: out[kk] = np.asarray(v, dtype=np.float32)
    pickle.dump(out, open('pm3_arr.pkl', 'wb'), protocol=5); del out; gc.collect()
MB = pickle.load(open('pm1_arr.pkl', 'rb')); MB.update(pickle.load(open('pm2_arr.pkl', 'rb'))); MB.update(pickle.load(open('pm3_arr.pkl', 'rb')))
IT = pd.concat([pd.read_pickle('rk_pop_items.pkl'), pd.read_pickle('rk_pop_ctrl.pkl'), pd.read_pickle('rk_gap_items.pkl')]).drop_duplicates(['s', 'd'])
_P = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']); _P['g'] = _P.o / _P.groupby('s').c.shift(1)
GAP = set(zip(_P.s[_P.g >= 1.08], _P.d[_P.g >= 1.08])); del _P
IT = IT[[(s, d) in GAP for s, d in zip(IT.s, IT.d)]].assign(w=1.0)   # every gap-up >= 8% day, complete (no sampling)
PX = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']); PX['pc'] = PX.groupby('s').c.shift(1)
PX['r1'] = PX.c / PX.pc - 1; PX['r5'] = PX.groupby('s').c.shift(1) / PX.groupby('s').c.shift(6) - 1
PC = {(s, d): (pc, h, r5) for s, d, pc, h, r5 in zip(PX.s, PX.d, PX.pc, PX.h, PX.r5)}; del PX
UU = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20', 'logdv']].sort_values(['s', 'd'])
UU[['r20', 'ldv']] = UU.groupby('s')[['range20', 'logdv']].shift(1); INFO = {(s, d): (r, l) for s, d, r, l in zip(UU.s, UU.d, UU.r20, UU.ldv)}; del UU
NW = pd.read_pickle('news.pkl')[['s', 't']]; NW['u'] = NW.t.astype('int64') // 10**9 if NW.t.dtype != object else NW.t.map(lambda x: x.value // 10**9)
NT = {s: np.sort(g.u.values) for s, g in NW.groupby('s')}; del NW
OFF = {}
rows = []
for s, d, w in zip(IT.s, IT.d, IT.w):
    b = MB.get(f'{s}|{d}'); x = PC.get((s, d))
    if b is None or not x or not x[0] or x[0] <= 0: continue
    pc, dH, r5 = x
    if d not in OFF: OFF[d] = int(pd.Timestamp(d + ' 12:00', tz='UTC').tz_convert('America/New_York').utcoffset().total_seconds() // 60)
    a = b.astype(float); a[:, 0] += OFF[d]; a = a[np.argsort(a[:, 0])]
    reg = a[(a[:, 0] >= 570) & (a[:, 0] < 960)]; pre = a[(a[:, 0] >= 240) & (a[:, 0] < 570)]
    if len(reg) < 5 or abs(reg[:, 2].max() / dH - 1) > .05: continue
    r20, ldv = INFO.get((s, d), (np.nan, np.nan)); v50 = np.expm1(ldv) / pc if ldv == ldv else np.nan
    e = reg[0, 1] * 1.01; hmax = reg[:, 2].max(); cl = reg[-1, 4]
    ex = {}
    for tg in (0.2, 0.5, 1.0):
        for st in (0.1, 0.2, 9):
            at = np.where(reg[:, 2] >= e * (1 + tg))[0]; as_ = np.where(reg[:, 3] <= e * (1 - st))[0]
            a_t = at[0] if len(at) else 10**6; a_s = as_[0] if len(as_) else 10**6
            ex[f'x{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**6 else cl / e - 1)
    pv = pre[:, 5].sum(); p_last = pre[pre[:, 0] >= 510]; p_early = pre[pre[:, 0] < 510]
    ut = int(pd.Timestamp(d, tz='America/New_York').value // 10**9) + 569 * 60
    nt = NT.get(s, np.array([])); k = np.searchsorted(nt, ut)
    rows.append(dict(**ex, s=s, d=d, y=d[:4], w=w, peak=hmax / e - 1, close_ret=cl / e - 1,
        gap=reg[0, 1] / pc - 1, pgap=(pre[-1, 4] / pc - 1) if len(pre) else 0, prehi=(pre[:, 2].max() / pc - 1) if len(pre) else 0,
        prefade=(pre[-1, 4] / pre[:, 2].max() - 1) if len(pre) else 0, prevol=pv / v50 if v50 == v50 and v50 > 0 else np.nan,
        pretr=pre[:, 6].sum(), premin=len(pre), lasthr=p_last[:, 5].sum() / max(pv, 1), pdv=np.log1p(pv * pc),
        px=pc, r20=r20, ldv=ldv, r5=r5, news_min=(ut - nt[k - 1]) / 60 if k else 1e5,
        news_pre=int(k - np.searchsorted(nt, ut - 17.5 * 3600)), news7d=int(k - np.searchsorted(nt, ut - 7 * 86400))))
X = pd.DataFrame(rows); X.to_pickle('rk_gap_X.pkl')
FE = ['gap', 'pgap', 'prehi', 'prefade', 'prevol', 'pretr', 'premin', 'lasthr', 'pdv', 'px', 'r20', 'ldv', 'r5', 'news_min', 'news_pre', 'news7d']
EXS = [c for c in X.columns if c.startswith('x') and '_' in c]
for g in (0.5, 1.0): X[f'p{int(g*100)}'] = (X.peak >= g).astype(float)
print('rows', len(X), 'stock-days represented', X.groupby('y').w.sum().round().to_dict())
for y, z in X.groupby('y'): print(y, f'base: +50% from open {np.average(z.p50, weights=z.w)*100:.2f}%  +100% {np.average(z.p100, weights=z.w)*100:.2f}%  ({np.sum(z.p100*z.w)/12:.0f}/mo)')
for LAB in ('p50', 'p100'):
    for ty in ('2025', '2026'):
        tr = X[X.y < ty]; te = X[X.y == ty].copy(); sc = 0
        for sd in (1, 2, 3):
            m = lgb.train(dict(objective='binary', learning_rate=.03, num_leaves=15, min_child_samples=40, feature_fraction=.8, bagging_fraction=.8, bagging_freq=1, seed=sd, verbose=-1), lgb.Dataset(tr[FE], tr[LAB], weight=tr.w), 400)
            sc = sc + m.predict(te[FE]) / 3
        te['sc'] = sc; te = te.sort_values('sc', ascending=False); tot = te[LAB].mul(te.w).sum()
        for n_mo in (2, 4, 8, 15, 30):
            T = te.head(n_mo * 12)
            if not len(T): continue
            r = {e: np.average(T[e] - 0.02, weights=T.w) * 100 for e in EXS}; best = max(r.items(), key=lambda kv: kv[1])
            print(f'{LAB} {ty} best {n_mo:3d}/mo (n={len(T)}): hit {np.average(T[LAB], weights=T.w)*100:5.1f}%  caught {T[LAB].mul(T.w).sum()/tot*100:4.1f}% of all  '
                  f'| best exit {best[0]} {best[1]:+.1f}%  hold-close {np.average(T.close_ret-0.02, weights=T.w)*100:+.1f}%')
        if ty == '2026': print('top features', pd.Series(m.feature_importance('gain'), FE).sort_values(ascending=False).head(6).round().to_dict())
