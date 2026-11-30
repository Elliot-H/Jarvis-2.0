import pandas as pd, numpy as np, lightgbm as lgb, pickle
src = open('honest.py').read().split("P = dict(")[0]; exec(src)
import gzip as _gz, json as _js, subprocess as _sp
_show = lambda p: _sp.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
_m = _js.loads(_show('elis/daily/full-en1.json')); _r = []
for _k, _n in enumerate(_m['chunks']):
    for _s, _rows in _js.loads(_gz.decompress(b''.join(_show(f'elis/daily/full-en1-c{_k}.part{_i}') for _i in range(_n)))).items():
        for _x in _rows: _r.append((_s, _x[0]))
EN = pd.DataFrame(_r, columns=['s', 't']); EN['et'] = pd.to_datetime(EN.t, utc=True).dt.tz_convert('America/New_York')
# news after the 16:00 close counts for the next session's signal date; the signal is built from the close, so use the ET calendar date as published
EN['d'] = EN.et.dt.strftime('%Y-%m-%d'); cnt = EN.groupby(['s', 'd']).size().rename('n').reset_index()
cnt = cnt.sort_values(['s', 'd']); cnt['dt'] = pd.to_datetime(cnt.d)
# earnings day = >= 2 earnings headlines that day and none flagged in the previous 30 days
ev = []
for s_, g_ in cnt[cnt.n >= 2].groupby('s'):
    last = None
    for d_ in g_.dt:
        if last is None or (d_ - last).days > 30: ev.append((s_, d_)); last = d_
EV = pd.DataFrame(ev, columns=['s', 'edt']).sort_values('edt')
print('earnings headlines', len(EN), 'earnings days found', len(EV), 'stocks', EV.s.nunique(), flush=True)
L = D[['d', 's']].copy(); L['dt'] = pd.to_datetime(L.d); L['_i'] = L.index
M = pd.merge_asof(L.sort_values('dt'), EV.rename(columns={'edt': 'last_e'}).assign(k=lambda x: x.last_e), left_on='dt', right_on='k', by='s', direction='backward').set_index('_i').reindex(D.index)
C3 = cnt.copy(); C3['h3'] = C3.groupby('s')['n'].transform(lambda x: x.rolling(3, min_periods=1).sum())
M3 = pd.merge_asof(L.sort_values('dt'), C3[['s', 'dt', 'h3']].rename(columns={'dt': 'k'}).sort_values('k'), left_on='dt', right_on='k', by='s', direction='backward').set_index('_i').reindex(D.index)
X2 = X.copy()
X2['e_since'] = (L.dt - M.last_e).dt.days.astype('float32')
X2['e_next_est'] = (91 - X2.e_since).astype('float32')
X2['e_hits3'] = M3.h3.where((L.dt - M3.k).dt.days <= 3).fillna(0).astype('float32')
K = M.assign(ratio=X2.e_since)
print('earnings coverage rows', round(K.ratio.notna().mean() * 100, 1), '%', flush=True)
F = F.reset_index(drop=True); pos = pd.Series(np.arange(len(F)), index=F.set_index(['d', 's']).index)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
ret20 = (J.c20 / J.o1 - 1); labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7, objective='binary')
def trade_one(p, tp=.04, sl=.35):
    ent = p[0, 0]
    if np.isnan(ent): return np.nan
    for k in range(20):
        o, h, l, c = p[k]
        if np.isnan(c): return (p[k - 1, 3] / ent - 1 if k else 0) - .002
        if k and o <= ent * (1 - sl): return o / ent - 1 - .002
        if k and o >= ent * (1 + tp): return o / ent - 1 - .002
        if l <= ent * (1 - sl): return -sl - .002
        if h >= ent * (1 + tp): return tp - .002
    return p[19, 3] / ent - 1 - .002
for y, VAR in [(yy, vv) for yy in ['2024', '2025', '2026'] for vv in ['all', 'skip-report-in-hold']]:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna()
    for tag, XX in [('without short data', X), ('with earnings', X2)]:
        q = D[te][['d', 's']].copy()
        for name, l in labs.items():
            tr = l.notna() & (D.d < cut); q[name] = lgb.train(P, lgb.Dataset(XX[tr], l[tr]), 300).predict(XX[te])
        q['vol20'] = X.vol20[te].values; q['range'] = X.range[te].values
        c = pd.concat([q.sort_values(['d', k], ascending=[True, False]).groupby('d').head(40) for k in ['up', 'big']]).drop_duplicates(['d', 's'])
        c['combo'] = c.groupby('d')['up'].rank(pct=True) + c.groupby('d')['big'].rank(pct=True)
        c = c.join(X2[['e_since']], how='left') if 'e_since' not in c else c
        base = c[(c.up >= .6) & (c.vol20 >= .02) & (c.range >= .015)]
        pk = (base if VAR == 'all' else base[~base.e_since.between(60, 91)]).sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1)
        rs = []
        for r in pk.itertuples():
            i0 = pos.get((r.d, r.s));
            if i0 is None: continue
            p = np.full((21, 4), np.nan)
            for k in range(1, 22):
                if i0 + k < len(F) and S[i0 + k] == r.s: p[k - 1] = [O[i0 + k], Hh[i0 + k], Lw[i0 + k], C[i0 + k]]
            rs.append(trade_one(p))
        rs = np.array([x for x in rs if not np.isnan(x)]); eq = 3000.
        for x in rs: eq += eq / 20 * x
        print(y, VAR, f'{tag:20}', 'trades', len(rs), 'right', round((rs > 0).mean() * 100, 1), '% avg', round(rs.mean() * 100, 2), '% year', round((eq / 3000 - 1) * 100, 1), '%', flush=True)
