"""Elis automatic model experiments (GitHub Actions, one experiment per run, rotating).
Each experiment retrains the 5-seed models for 2024/2025/2026 walk-forward with one change (drop an input, or a model setting),
runs the live PRIME rule on the picks, and compares with the live models (research5.pkl). Appends to models-history.jsonl."""
import os, sys, json, datetime, subprocess
import numpy as np, pandas as pd, lightgbm as lgb, pickle
exec(open('honest.py').read().split("P = dict(")[0])
X0 = X
if os.environ.get('ELIS_ADD'):
    # extra candidate inputs, built from the same universe rows (raw = full loaded panel, sorted by stock and date)
    g_ = raw.groupby('s'); c_ = raw.c
    add = pd.DataFrame(index=raw.index)
    add['ret3'] = c_ / g_['c'].shift(3) - 1; add['ret10'] = c_ / g_['c'].shift(10) - 1
    add['hi20'] = c_ / g_['h'].transform(lambda x: x.rolling(20).max())
    add['updays5'] = (c_ > g_['c'].shift(1)).astype(float).groupby(raw.s).transform(lambda x: x.rolling(5).sum())
    pct_ = g_['c'].pct_change(); add['vol5_20'] = pct_.groupby(raw.s).transform(lambda x: x.rolling(5).std()) / pct_.groupby(raw.s).transform(lambda x: x.rolling(20).std())
    X0 = X0.join(add.loc[X0.index].astype('float32'))
    X0['rk_ret60'] = X0.assign(d=D.d).groupby('d')['ret60'].rank(pct=True).astype('float32')
    X = X0
if os.environ.get('ELIS_SECTOR'):
    import gzip as gz_, json as js_
    sh_ = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
    m_ = js_.loads(sh_('elis/daily/full-dt2.json')); sic_ = {}
    for k_, n_ in enumerate(m_['chunks']):
        for s_, rows_ in js_.loads(gz_.decompress(b''.join(sh_(f'elis/daily/full-dt2-c{k_}.part{i_}') for i_ in range(n_)))).items():
            if rows_ and rows_[0][0]: sic_[s_] = str(rows_[0][0])[:int(os.environ.get('ELIS_SIC_DIGITS', '2'))]
    ind_ = D.s.map(sic_).fillna('?'); key_ = D.d + '|' + ind_
    for r_ in ['ret5', 'ret20', 'ret60']:
        m2 = X0[r_].groupby(key_).transform('mean'); n2 = X0[r_].groupby(key_).transform('count')
        X0['ind_' + r_] = m2.where(n2 >= 3).astype('float32'); X0['rel_' + r_] = (X0[r_] - m2).where(n2 >= 3).astype('float32')
    if os.environ.get('ELIS_INDRANK'):
        X0['ind_rk20'] = X0.assign(d=D.d)['ind_ret20'].groupby(D.d).rank(pct=True).astype('float32')
        X0['in_ind_rk20'] = X0['ret20'].groupby(key_).rank(pct=True).astype('float32')
    if os.environ.get('ELIS_INDCAT'):
        X0['sic2'] = pd.to_numeric(ind_, errors='coerce').astype('float32')
    X = X0; kind, val = 'add', 'industry strength (ind_/rel_ ret5/20/60)'
    print('industry coded', round(float((ind_ != '?').mean()) * 100, 1), '%', flush=True)
if os.environ.get('ELIS_NEWS2'):
    g_ = raw.groupby('s'); nd = (raw.npre + raw.nin).astype(float); tone = (raw.npos - raw.nneg).astype(float)
    add = pd.DataFrame(index=raw.index)
    add['news20'] = nd.groupby(raw.s).transform(lambda x: x.rolling(20, min_periods=20).sum())
    add['tone20'] = tone.groupby(raw.s).transform(lambda x: x.rolling(20, min_periods=20).sum())
    add['pos20'] = raw.npos.astype(float).groupby(raw.s).transform(lambda x: x.rolling(20, min_periods=20).sum())
    add['neg20'] = raw.nneg.astype(float).groupby(raw.s).transform(lambda x: x.rolling(20, min_periods=20).sum())
    add['news_rel'] = nd / nd.groupby(raw.s).transform(lambda x: x.rolling(60, min_periods=60).mean()).replace(0, np.nan)
    X0 = X0.join(add.loc[X0.index].astype('float32')); X = X0; kind, val = 'add', 'news sentiment 20d + news vs own average'
if os.environ.get('ELIS_SI'):
    SI = pd.read_pickle('si.pkl').drop_duplicates(['s', 'd']).sort_values(['s', 'd'])
    SI['si_chg'] = SI.groupby('s')['si'].pct_change().clip(-1, 5); SI['si_chg3'] = SI.groupby('s')['si'].pct_change(3).clip(-1, 5)
    SI['avail'] = (pd.to_datetime(SI.d) + pd.Timedelta(days=12))
    L_ = D[['d', 's']].copy(); L_['dt'] = pd.to_datetime(L_.d); L_['_i'] = L_.index
    M_ = pd.merge_asof(L_.sort_values('dt'), SI[['s', 'avail', 'si', 'dtc', 'si_chg', 'si_chg3']].sort_values('avail'), left_on='dt', right_on='avail', by='s', direction='backward').set_index('_i').reindex(D.index)
    X0['si_dtc'] = M_.dtc.astype('float32'); X0['si_chg'] = M_.si_chg.astype('float32'); X0['si_chg3'] = M_.si_chg3.astype('float32')
    X0['si_adv'] = (M_.si / raw.v.reindex(D.index)).astype('float32'); X0['si_age'] = ((L_.dt - M_.avail).dt.days).reindex(D.index).astype('float32')
    X0['si_rk'] = X0.assign(d=D.d).groupby('d')['si_dtc'].rank(pct=True).astype('float32'); X = X0; kind, val = 'add', 'short interest'
if os.environ.get('ELIS_SV'):
    SV = pd.read_pickle('sv.pkl').drop_duplicates(['s', 'd']).sort_values(['s', 'd'])
    SV['ratio'] = (SV.sv / SV.tv.replace(0, np.nan)).clip(0, 1); gsv = SV.groupby('s')['ratio']
    SV['sv5'] = gsv.transform(lambda x: x.rolling(5, min_periods=3).mean()); SV['sv20'] = gsv.transform(lambda x: x.rolling(20, min_periods=10).mean())
    K_ = D[['d', 's']].merge(SV[['d', 's', 'ratio', 'sv5', 'sv20']], on=['d', 's'], how='left'); K_.index = D.index
    X0['sv_ratio'] = K_.ratio.astype('float32'); X0['sv5'] = K_.sv5.astype('float32'); X0['sv_chg'] = (K_.sv5 - K_.sv20).astype('float32')
    X = X0; kind, val = 'add', 'short volume (2024+)'
if os.environ.get('ELIS_DIV'):
    import gzip as gz2, json as js2
    sh2 = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
    mm = js2.loads(sh2('elis/daily/full-dv1.json')); dr = []
    for k2, n2_ in enumerate(mm['chunks']):
        for s2, rows2 in js2.loads(gz2.decompress(b''.join(sh2(f'elis/daily/full-dv1-c{k2}.part{i2}') for i2 in range(n2_)))).items():
            for r2 in rows2:
                if r2[0] and r2[1]: dr.append((s2, r2[0], float(r2[1]), r2[3] or r2[0]))
    DV = pd.DataFrame(dr, columns=['s', 'ex', 'cash', 'decl']); DV['ex'] = pd.to_datetime(DV.ex); DV['decl'] = pd.to_datetime(DV.decl, errors='coerce').fillna(DV.ex)
    L2 = D[['d', 's']].copy(); L2['dt'] = pd.to_datetime(L2.d); L2['_i'] = L2.index; L2 = L2.sort_values('dt')
    nxt_ = pd.merge_asof(L2, DV.sort_values('ex').rename(columns={'ex': 'k'})[['s', 'k', 'decl']], left_on='dt', right_on='k', by='s', direction='forward').set_index('_i').reindex(D.index)
    days_ = (nxt_.k - pd.to_datetime(D.d)).dt.days.where(nxt_.decl <= pd.to_datetime(D.d))
    X0['div_days'] = days_.astype('float32')
    DV['cum'] = DV.groupby('s')['cash'].cumsum(); prv = pd.merge_asof(L2, DV.sort_values('ex').rename(columns={'ex': 'k'})[['s', 'k', 'cum']], left_on='dt', right_on='k', by='s', direction='backward').set_index('_i').reindex(D.index)
    L3 = L2.copy(); L3['dt'] = L3.dt - pd.Timedelta(days=365); prv1 = pd.merge_asof(L3.sort_values('dt'), DV.sort_values('ex').rename(columns={'ex': 'k'})[['s', 'k', 'cum']], left_on='dt', right_on='k', by='s', direction='backward').set_index('_i').reindex(D.index)
    ttm = prv.cum.fillna(0) - prv1.cum.fillna(0)
    X0['div_yield'] = (ttm / raw.c.reindex(D.index)).astype('float32')
    X = X0; kind, val = 'add', 'dividends (days to declared ex-date, trailing yield)'
    print('dividend rows', len(DV), 'payers share', round(float((X0.div_yield > 0).mean()) * 100, 1), '%', flush=True)
if os.environ.get('ELIS_PEER'):
    import gzip as gz3, json as js3
    sh3 = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
    m3 = js3.loads(sh3('elis/daily/full-rl1.json')); pr = []
    for k3, n3 in enumerate(m3['chunks']):
        for s3, rows3 in js3.loads(gz3.decompress(b''.join(sh3(f'elis/daily/full-rl1-c{k3}.part{i3}') for i3 in range(n3)))).items():
            for r3 in rows3: pr.append((s3, r3[0]))
    PR = pd.DataFrame(pr, columns=['s', 'peer']).drop_duplicates()
    base_ = pd.DataFrame({'d': D.d.values, 's': D.s.values, 'r5': X0.ret5.values, 'r20': X0.ret20.values, 'i': D.index.values})
    j3 = base_[['d', 's', 'i']].merge(PR, on='s').merge(base_[['d', 's', 'r5', 'r20']].rename(columns={'s': 'peer'}), on=['d', 'peer'])
    agg = j3.groupby('i').agg(p5=('r5', 'mean'), p20=('r20', 'mean'), pn=('r5', 'count'))
    agg = agg.reindex(D.index)
    X0['peer_r5'] = agg.p5.astype('float32'); X0['peer_r20'] = agg.p20.astype('float32')
    X0['rel_peer_r20'] = (X0.ret20 - agg.p20).astype('float32'); X0['peer_n'] = agg.pn.astype('float32')
    X = X0; kind, val = 'add', 'peer momentum (related companies)'
    print('peer pairs', len(PR), 'rows with peers', round(float(agg.pn.notna().mean()) * 100, 1), '%', flush=True)
if os.environ.get('ELIS_AGE'):
    import gzip as gz4, json as js4
    sh4 = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
    m4 = js4.loads(sh4('elis/daily/full-dt2.json')); ld = {}
    for k4, n4 in enumerate(m4['chunks']):
        for s4, rows4 in js4.loads(gz4.decompress(b''.join(sh4(f'elis/daily/full-dt2-c{k4}.part{i4}') for i4 in range(n4)))).items():
            if rows4 and rows4[0][3]: ld[s4] = rows4[0][3]
    lds = pd.to_datetime(D.s.map(ld), errors='coerce')
    X0['list_age'] = ((pd.to_datetime(D.d) - lds).dt.days / 365).astype('float32')
    X = X0; kind, val = 'add', 'years since listing'
    print('listing dates', round(float(lds.notna().mean()) * 100, 1), '%', flush=True)
if os.environ.get('ELIS_SPLIT'):
    import gzip as gz5, json as js5
    sh5 = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
    m5 = js5.loads(sh5('elis/daily/full-sp1.json')); sp = []
    for k5, n5 in enumerate(m5['chunks']):
        for s5, rows5 in js5.loads(gz5.decompress(b''.join(sh5(f'elis/daily/full-sp1-c{k5}.part{i5}') for i5 in range(n5)))).items():
            for r5 in rows5:
                if r5[0] and r5[1] and r5[2]: sp.append((s5, r5[0], float(r5[2]) / float(r5[1])))
    SP = pd.DataFrame(sp, columns=['s', 'ex', 'ratio']); SP['ex'] = pd.to_datetime(SP.ex)
    L5 = D[['d', 's']].copy(); L5['dt'] = pd.to_datetime(L5.d); L5['_i'] = L5.index
    M5 = pd.merge_asof(L5.sort_values('dt'), SP.sort_values('ex').rename(columns={'ex': 'k'}), left_on='dt', right_on='k', by='s', direction='backward').set_index('_i').reindex(D.index)
    X0['split_days'] = (pd.to_datetime(D.d) - M5.k).dt.days.astype('float32'); X0['split_ratio'] = M5.ratio.astype('float32')
    X = X0; kind, val = 'add', 'splits (days since last split, ratio)'
    print('splits', len(SP), 'rows with a past split', round(float(M5.k.notna().mean()) * 100, 1), '%', flush=True)
FEATS = list(X0.columns)
EXPS = [('drop', f) for f in FEATS] + [('param', p) for p in [{'num_leaves': 31}, {'num_leaves': 127}, {'learning_rate': 0.03, 'rounds': 500}, {'min_data_in_leaf': 200}, {'min_data_in_leaf': 2000}, {'feature_fraction': 0.6}, {'lambda_l2': 50.0}, {'rounds': 150}, {'num_leaves': 255}, {'num_leaves': 127, 'rounds': 500, 'learning_rate': 0.03}, {'num_leaves': 127, 'min_data_in_leaf': 1000}, {'rounds': 500}]]
SEEDS = [int(x) for x in os.environ.get('ELIS_SEEDS', '1,2,3,4,5').split(',')]
k = int(os.environ.get('GITHUB_RUN_NUMBER', sys.argv[1] if len(sys.argv) > 1 else 0)) % len(EXPS); kind, val = EXPS[k]
if os.environ.get('ELIS_ADD') and k == 999 % len(EXPS): pass
if os.environ.get('ELIS_ADD_ONLY'): kind, val = 'add', 'ret3,ret10,hi20,updays5,vol5_20,rk_ret60'
print('experiment', k, kind, val, flush=True)
X = X0.drop(columns=[val]) if kind == 'drop' and not os.environ.get('ELIS_TARGET') else X0
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=4, objective='binary')
rounds = 300
if kind == 'param': rounds = val.get('rounds', 300); P.update({a: b for a, b in val.items() if a != 'rounds'})
ret20 = (J.c20 / J.o1 - 1); labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
if os.environ.get('ELIS_TARGET') == 'hit':
    # label = the trade Elis actually makes: from the next open, does the high reach +daily swing (2-12%) within 20 days?
    gF = F.groupby('s')['h']; hmax = pd.concat([gF.shift(-k) for k in range(1, 21)], axis=1).max(axis=1, skipna=False).astype('float32')
    Fh = F[['d', 's']].assign(hmax=hmax.values)
    H = D[['d', 's']].merge(Fh, on=['d', 's'], how='left'); H.index = D.index
    tp_ = np.clip(X0.vol20.astype(float), .02, .12)
    labs['up'] = (H.hmax >= J.o1 * (1 + tp_)).astype(float).where(H.hmax.notna() & J.o1.notna())
    print('hit-target rate', round(float(labs['up'].mean()) * 100, 1), '%', flush=True)
    kind, val = 'target', 'hit +daily swing within 20d'
if os.environ.get('ELIS_TARGET') in ('big3', 'big8'):
    th_ = 0.03 if os.environ['ELIS_TARGET'] == 'big3' else 0.08
    labs['big'] = (ret20 > th_).astype(float).where(ret20.notna()); kind, val = 'target', f'big = 20-day return > {th_:.0%}'
if os.environ.get('ELIS_TARGET') == 'up10':
    c10_ = F.groupby('s')['c'].shift(-10); H10 = D[['d', 's']].merge(F[['d', 's']].assign(c10=c10_.values, cn=F.c.values), on=['d', 's'], how='left'); H10.index = D.index
    labs['up'] = (H10.c10 > H10.cn).astype(float).where(H10.c10.notna()); kind, val = 'target', 'up = higher in 10 days'
if os.environ.get('ELIS_TARGET') == 'bighit':
    gF = F.groupby('s')['h']; hmax = pd.concat([gF.shift(-k) for k in range(1, 21)], axis=1).max(axis=1, skipna=False).astype('float32')
    H = D[['d', 's']].merge(F[['d', 's']].assign(hmax=hmax.values), on=['d', 's'], how='left'); H.index = D.index
    labs['big'] = (H.hmax >= J.o1 * 1.05).astype(float).where(H.hmax.notna() & J.o1.notna())
    print('touch +5% rate', round(float(labs['big'].mean()) * 100, 1), '%', flush=True); kind, val = 'target', 'big = touches +5% within 20d'
cand0, paths = pickle.load(open(os.environ.get('ELIS_BASE_PKL', 'research5.pkl'), 'rb'))
F = F.reset_index(drop=True); pos = pd.Series(np.arange(len(F)), index=F.set_index(['d', 's']).index)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
def trade(p, tp, sl=.35):
    ent = p[0, 0]
    if np.isnan(ent): return np.nan
    for j in range(20):
        o, h, l, c = p[j]
        if np.isnan(c): return (p[j - 1, 3] if j else ent) / ent - 1 - .002
        if j and o <= ent * (1 - sl): return o / ent - 1 - .002
        if j and o >= ent * (1 + tp): return o / ent - 1 - .002
        if l <= ent * (1 - sl): return -sl - .002
        if h >= ent * (1 + tp): return tp - .002
    return p[19, 3] / ent - 1 - .002
def score(q):
    c = pd.concat([q.sort_values(['d', a], ascending=[True, False]).groupby('d').head(40) for a in ['up', 'big']]).drop_duplicates(['d', 's'])
    c['combo'] = c.groupby('d')['up'].rank(pct=True) + c.groupby('d')['big'].rank(pct=True)
    pk = c[(c.up >= .6) & (c.vol20 >= .02) & (c.range >= .015)].sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1); rs = []
    for r in pk.itertuples():
        i0 = pos.get((r.d, r.s))
        if i0 is None: continue
        p = np.full((21, 4), np.nan)
        for j in range(1, 22):
            if i0 + j < len(F) and S[i0 + j] == r.s: p[j - 1] = [O[i0 + j], Hh[i0 + j], Lw[i0 + j], C[i0 + j]]
        x = trade(p, float(np.clip(r.vol20, .02, .12)))
        if not np.isnan(x): rs.append(x)
    rs = np.array(rs); eq = 1.0
    for x in rs: eq *= 1 + 0.1 * x / 2.3
    return int(len(rs)), round(float((rs > 0).mean() * 100), 1), round(float(eq - 1) * 100, 1)
res, base = {}, {}
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna()
    q = D[te][['d', 's']].copy()
    for name, l in labs.items():
        tr = l.notna() & (D.d < cut)
        hl = float(os.environ.get('ELIS_DECAY', '0'))
        wts = None if not hl else (0.5 ** ((pd.Timestamp(cut) - pd.to_datetime(D.d[tr])).dt.days / (365 * hl))).values
        q[name] = np.mean([lgb.train({**P, 'seed': sd}, lgb.Dataset(X[tr], l[tr], weight=wts), rounds).predict(X[te]) for sd in SEEDS], axis=0)
    q['vol20'] = X0.vol20[te].values; q['range'] = X0.range[te].values
    res[y] = score(q)
    if os.environ.get('ELIS_EARLY') and y == '2024':
        b24 = score(cand0[cand0.y == '2024'][['d', 's', 'up', 'big', 'vol20', 'range']].copy())
        if res[y][1] < b24[1] or res[y][2] < b24[2]: print('EARLY FAIL', kind, val, res[y], 'live', b24, flush=True); sys.exit(0)
    qb = cand0[cand0.y == y][['d', 's', 'up', 'big', 'vol20', 'range']]
    print(y, 'experiment', res[y], flush=True)
# baseline from the live-model candidates (same scoring)
for y in ['2024', '2025', '2026']:
    qb = cand0[cand0.y == y][['d', 's', 'up', 'big', 'vol20', 'range']].copy(); base[y] = score(qb)
better = all(res[y][1] >= base[y][1] and res[y][2] >= base[y][2] for y in res) and any(res[y][1] > base[y][1] or res[y][2] > base[y][2] for y in res)
rec = dict(at=datetime.datetime.utcnow().isoformat() + 'Z', experiment=k, kind=kind, value=val, result=res, live=base, better=better)
json.dump(rec, open('auto-model.json', 'w')); print(json.dumps(rec))
