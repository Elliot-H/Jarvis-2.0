"""Elis multi-day study (LightGBM, walk-forward by year, blind test year).
Data: Massive full-market daily bars + daily news exported by the server to elis-reports (elis/daily/).
Every feature is known at the close of day t. Targets are measured from the close of day t (or next open where noted).
Graded on every stock-day and on the day's most-certain top 1/5/20 picks; profit sim on the newest year with the rule
chosen only on the 3 years before it."""
import gzip, json, subprocess, math, sys
import numpy as np, pandas as pd, lightgbm as lgb

REPO = '/home/claude/jarvis-2.0'; OUT = '/home/claude/elis-gbm'
TOPN = int(sys.argv[1]) if len(sys.argv) > 1 else 1500
subprocess.run(['git', '-C', REPO, 'fetch', '-q', 'origin', '+elis-reports:refs/remotes/origin/elis-reports'], check=True)
show = lambda p: subprocess.run(['git', '-C', REPO, 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
man = json.loads(show('elis/daily/manifest.json'))
TYPES = json.loads(show('elis/daily/tickers.json'))
recs = []
# 2016-2021 from Alpaca (request ap1): same filters as the server's day files (>= $5, >= $5M traded, common stock, top TOPN+400 by $ volume); no news then (NaN)
if 'long' in sys.argv:
    am = json.loads(show('elis/daily/full-ap1.json')); A = []
    for k, n in enumerate(am['chunks']):
        for s_, rows in json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-ap1-c{k}.part{i}') for i in range(n)))).items():
            if TYPES.get(s_) != 'CS': continue
            for r in rows: A.append((r[0], s_, r[1], r[2], r[3], r[4], r[5]))
    A = pd.DataFrame(A, columns=['d', 's', 'o', 'h', 'l', 'c', 'v']); A = A[A.d < '2022-01-01']
    A[['s', 'd', 'o', 'h', 'l', 'c', 'v']].to_pickle(f'{OUT}/alpaca-full.pkl')
    A = A[(A.c >= 5) & (A.c * A.v >= 5e6)]; A['dv'] = A.c * A.v
    A = A.sort_values(['d', 'dv'], ascending=[True, False]).groupby('d').head(TOPN + 400)
    for r in A.itertuples(index=False): recs.append((r.d, r.s, r.o, r.h, r.l, r.c, r.v, np.nan, np.nan, np.nan, np.nan, np.nan))
    print('alpaca rows', len(recs), flush=True); del A
for y in sorted(man['years']):
    m = man['years'][y]
    days = json.loads(gzip.decompress(b''.join(show(f'elis/daily/{y}.part{i}') for i in range(m['parts']))))
    for d in days:
        n = d.get('n') or {}
        b = sorted([kv for kv in d['b'].items() if TYPES.get(kv[0]) == 'CS'], key=lambda kv: -kv[1][3] * kv[1][4])[:TOPN + 400]
        for s, v in b:
            nn = n.get(s, [0, 0, 0, 0, 0]); recs.append((d['d'], s, *v[:5], *nn))
    print(y, len(recs), flush=True)
df = pd.DataFrame(recs, columns=['d', 's', 'o', 'h', 'l', 'c', 'v', 'npre', 'nin', 'npost', 'npos', 'nneg'])
del recs
for k in ['o', 'h', 'l', 'c', 'v']: df[k] = df[k].astype('float32')
for k in ['npre', 'nin', 'npost', 'npos', 'nneg']: df[k] = df[k].astype('float32')
df = df.sort_values(['s', 'd']).reset_index(drop=True)
g = df.groupby('s', sort=False)
# consecutive-day check: features only use rows of the same stock (gaps in listing are rare at this liquidity)
pc = g['c'].shift(1)
f = pd.DataFrame(index=df.index)
f['ret1'] = df.c / pc - 1
for k in [5, 20, 60]: f[f'ret{k}'] = df.c / g['c'].shift(k) - 1
f['mom12_1'] = g['c'].shift(21) / g['c'].shift(252) - 1
f['gap'] = df.o / pc - 1
f['intraday'] = df.c / df.o - 1
f['clv'] = ((df.c - df.l) / (df.h - df.l).replace(0, np.nan)).astype('float32')
f['range'] = (df.h - df.l) / df.c
f['vol20'] = g['c'].transform(lambda x: x.pct_change().rolling(20).std())
f['vratio'] = df.v / g['v'].transform(lambda x: x.rolling(20).mean().shift(1))
f['dv'] = np.log1p(df.c * df.v)
f['hi52'] = df.c / g['h'].transform(lambda x: x.rolling(252, min_periods=120).max())
f['lo52'] = df.c / g['l'].transform(lambda x: x.rolling(252, min_periods=120).min())
f['ma50'] = df.c / g['c'].transform(lambda x: x.rolling(50).mean())
f['ma200'] = df.c / g['c'].transform(lambda x: x.rolling(200, min_periods=150).mean())
# news known by the close (pre + session), the after-close news (known before the next open), recent news load
f['news_day'] = df.npre + df.nin; f['news_post'] = df.npost; f['news_tone'] = df.npos - df.nneg
f['news5'] = g['npre'].transform(lambda x: x.rolling(5).sum()) + g['nin'].transform(lambda x: x.rolling(5).sum())
f['tone5'] = (df.npos - df.nneg).groupby(df.s).transform(lambda x: x.rolling(5).sum())
# event day (earnings-like): big volume + big gap; drift since the last event
ev = (f['vratio'] > 3) & (f['gap'].abs() > 0.04)
f['event_today'] = ev.astype('float32') * np.sign(f['gap'])
evret = (df.c / df.o - 1 + f['gap']).where(ev)
f['last_event_move'] = evret.groupby(df.s).ffill()
evk = ev.astype(int).groupby(df.s).cumsum()
f['days_since_event'] = (~ev).astype(int).groupby([df.s, evk]).cumsum().where(f['last_event_move'].notna())
# market context (equal-weight universe) and cross-sectional ranks
mk = f.assign(d=df.d).groupby('d')
for k in ['ret1', 'ret5', 'ret20']: f[f'mkt_{k}'] = mk[k].transform('mean'); f[f'rk_{k}'] = mk[k].rank(pct=True)
f['breadth50'] = (f['ma50'] > 1).groupby(df.d).transform('mean')
f['rk_vratio'] = f.assign(d=df.d).groupby('d')['vratio'].rank(pct=True)
f['rk_news'] = f.assign(d=df.d).groupby('d')['news_day'].rank(pct=True)
f['dow'] = pd.to_datetime(df.d).dt.dayofweek
FEATS = list(f.columns)
f = f.astype('float32')

# targets (from the close of day t; R uses the next open for the trade)
c = df.c; nxt = lambda k: g['c'].shift(-k)
T = pd.DataFrame(index=df.index)
T['up1'] = (nxt(1) > c).astype(float).where(nxt(1).notna())
T['up5'] = (nxt(5) > c).astype(float).where(nxt(5).notna())
T['up20'] = (nxt(20) > c).astype(float).where(nxt(20).notna())
mret5 = (nxt(5) / c - 1).groupby(df.d).transform('mean')
T['beat5'] = ((nxt(5) / c - 1) > mret5).astype(float).where(nxt(5).notna())
mret20 = (nxt(20) / c - 1).groupby(df.d).transform('mean')
T['beat20'] = ((nxt(20) / c - 1) > mret20).astype(float).where(nxt(20).notna())
# first touch within 10 days of +X% vs -X% from the next open (same-day double touch -> unknown)
o1 = g['o'].shift(-1)
for X in [0.03, 0.05]:
    res = pd.Series(np.nan, index=df.index)
    open_ = res.isna()
    for k in range(1, 11):
        hk, lk = g['h'].shift(-k), g['l'].shift(-k)
        upk, dnk = hk >= o1 * (1 + X), lk <= o1 * (1 - X)
        res = res.where(~(open_ & upk & ~dnk), 1.0); res = res.where(~(open_ & dnk & ~upk), 0.0)
        open_ = open_ & ~(upk | dnk)
    T[f'sw{int(X * 100)}'] = res
# R for the sim: hold 5 days from the next open, stop at 1 x 20-day daily vol, 0.1% round-trip cost
c5 = nxt(5); stop = (f['vol20'].astype(float) * 1).clip(lower=0.01)
T['rL5'] = ((c5 / o1 - 1) - 0.001) / stop; T['rS5'] = ((1 - c5 / o1) - 0.001) / stop

df['y'] = df.d.str[:4]
keep = f['ret20'].notna() & (f['vol20'] >= 0.012) & (df.groupby('d')['v'].rank(ascending=False) <= TOPN).values
X = f[keep]; D = df.loc[keep, ['d', 's', 'y']]; TT = T[keep]
print('rows', len(X), 'features', len(FEATS), flush=True)
if 'final' in sys.argv:
    lab = TT['up20']; tr = lab.notna()
    m = lgb.train(P_FINAL := dict(objective='binary', learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7), lgb.Dataset(X[tr], lab[tr]), num_boost_round=300)
    dm = m.dump_model()
    def node(n):
        if 'leaf_value' in n: return n['leaf_value']
        return [n['split_feature'], n['threshold'], 1 if n['default_left'] else 0, {'None': 0, 'Zero': 1, 'NaN': 2}[n['missing_type']], node(n['left_child']), node(n['right_child'])]
    model = dict(kind='lightgbm-binary', target='up20 (close in 20 trading days above today close)', features=FEATS, trainedThrough=str(D.d[tr].max()), rows=int(tr.sum()), trees=[node(t['tree_structure']) for t in dm['tree_info']])
    json.dump(model, open(f'{OUT}/swing20-model.json', 'w'), separators=(',', ':'))
    last = D.d.max(); sel = D.d == last
    chk = X[sel].copy(); chk['s'] = D.s[sel].values; chk['p'] = m.predict(X[sel]); chk.to_csv(f'{OUT}/swing20-check.csv', index=False)
    print('final model', model['trainedThrough'], model['rows'], 'check day', last, int(sel.sum()), flush=True); sys.exit(0)
if 'dump' in sys.argv: pd.to_pickle((X, D, TT, df[['d','s','o','h','l','c','v']]), f'{OUT}/daily-built' + ('-long' if 'long' in sys.argv else '') + '.pkl'); sys.exit(0)
P = dict(objective='binary', learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2)
years = sorted(D.y.unique()); res = {}
for tgt in ['up1', 'up5', 'up20', 'beat5', 'beat20', 'sw3', 'sw5']:
    lab = TT[tgt]; per = {}
    for y in years:
        # train only on years before y, minus a 1-month gap so no target overlaps the test year
        tr = lab.notna() & (D.y < y) & (D.d < f'{y}-01-01'); te = lab.notna() & (D.y == y)
        tr &= D.d < (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d')
        if tr.sum() < 300000 or te.sum() < 50000: continue
        m = lgb.train(P, lgb.Dataset(X[tr], lab[tr]), num_boost_round=300)
        p = m.predict(X[te]); right = ((p >= 0.5) == (lab[te] == 1)).values
        q = pd.DataFrame({'d': D.d[te].values, 'cert': np.abs(p - 0.5), 'right': right}).sort_values(['d', 'cert'], ascending=[True, False])
        top = lambda k: round(q.groupby('d').head(k)['right'].mean() * 100, 1)
        hi = q[q.cert >= q.cert.quantile(0.99)]
        per[y] = dict(n=int(te.sum()), all=round(right.mean() * 100, 1), top1=top(1), top5=top(5), top20=top(20), top1pct=round(hi.right.mean() * 100, 1), base=round(lab[te].mean() * 100, 1))
        print(tgt, y, per[y], flush=True)
        if tgt == 'up5': imp = sorted(zip(FEATS, m.feature_importance('gain')), key=lambda t: -t[1])[:12]
    if per:
        v = list(per.values()); res[tgt] = dict(per=per, avg={k: round(sum(x[k] for x in v) / len(v), 1) for k in ['all', 'top1', 'top5', 'top20', 'top1pct', 'base']}, worst={k: min(x[k] for x in v) for k in ['all', 'top1', 'top5', 'top20', 'top1pct']})
        print('AVG', tgt, res[tgt]['avg'], 'WORST', res[tgt]['worst'], flush=True)
json.dump(res, open(f'{OUT}/daily-accuracy.json', 'w'), indent=1)
try: print('TOP FEATURES (up5)', [(a, int(b)) for a, b in imp])
except NameError: pass

# profit sim: 5-day hold from next open, side = model call on "long R > short R"; rule chosen on the 3 years before the newest
lab = (TT.rL5 > TT.rS5).astype(float).where(TT.rL5.notna())
simY = years[-1]; prior = years[-4:-1]; preds = {}
for y in prior + [simY]:
    tr = lab.notna() & (D.d < (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=10)).strftime('%Y-%m-%d')); te = lab.notna() & (D.y == y)
    if tr.sum() < 300000: continue
    m = lgb.train(P, lgb.Dataset(X[tr], lab[tr]), num_boost_round=300)
    t = D[te].copy(); t['p'] = m.predict(X[te]); t['cert'] = (t.p - 0.5).abs(); t['R'] = np.where(t.p >= 0.5, TT.rL5[te], TT.rS5[te]); preds[y] = t
def account(ys, K, th, risk=0.01, start=3000.0):
    # one new batch of K positions every 5 trading days (non-overlapping holds), each risking `risk` of equity
    eq = start; peak = start; dd = 0; n = w = 0; R = 0.0; months = {}
    for y in ys:
        if y not in preds: continue
        t = preds[y]; ds = sorted(t.d.unique())[::5]; t = t[t.d.isin(ds) & (t.cert >= th)].sort_values(['d', 'cert'], ascending=[True, False]).groupby('d').head(K)
        for d, grp in t.groupby('d'):
            pnl = sum(eq * risk * r for r in grp.R.clip(-3, 10)); eq += pnl
            for r in grp.R: n += 1; w += r > 0; R += r
            peak = max(peak, eq); dd = max(dd, (peak - eq) / peak); months[d[:7]] = round(months.get(d[:7], 0) + pnl, 2)
    return dict(end=round(eq, 2), ret=round((eq / start - 1) * 100, 1), trades=n, win=round(w / max(n, 1) * 100, 1), avgR=round(R / max(n, 1), 3), maxDD=round(dd * 100, 1), months=months)
best = None
for K in [1, 3, 5, 10]:
    for th in [0, 0.02, 0.05, 0.1]:
        a = account(prior, K, th)
        if a['trades'] >= 60 and (best is None or a['avgR'] * math.sqrt(a['trades']) > best[0]): best = (a['avgR'] * math.sqrt(a['trades']), K, th, a)
if best:
    _, K, th, a = best
    out = dict(rule=dict(perBatch=K, minCert=th, hold='5 days'), chosenOn=dict(years=prior, **{k: v for k, v in a.items() if k != 'months'}), sim=account([simY], K, th), simYear=simY)
    json.dump(out, open(f'{OUT}/daily-sim.json', 'w'), indent=1); print('SIM', json.dumps(out), flush=True)
print('DONE')
