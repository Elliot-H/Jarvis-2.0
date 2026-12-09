# Rocket live alerts (Owner 2026-12-05: second process for BIG winners, paper). Runs each weekday morning (GitHub Actions) or by hand.
# Reads only the elis-reports branch: full-v1 daily bars (history to ~2026-11-28) + elis/rocket/bars days (server, each evening),
# full-na1 news + elis/rocket/news days, full-si1 + elis/rocket/si short interest, fl1 float, dt2 listing dates, sp1 splits.
# Builds the same features as tools/rk_build.py, scores with the committed big3 models (stock triples within 60 trading days),
# and writes rocket_picks.json: today's alerts = scores in the top 0.2% of the last 60 trading days (rows the models never trained on).
# Usage: python tools/rocket_live.py [--ref origin/elis-reports] [--out rocket_picks.json] [--asof YYYY-MM-DD] [--train]
import pandas as pd, numpy as np, lightgbm as lgb, json, gzip, subprocess, sys, os, gc, re, argparse
ap = argparse.ArgumentParser(); ap.add_argument('--ref', default='origin/elis-reports'); ap.add_argument('--repo', default='.')
ap.add_argument('--out', default='rocket_picks.json'); ap.add_argument('--asof', default=''); ap.add_argument('--train', default='')
ap.add_argument('--keep', type=int, default=420); A_ = ap.parse_args()
HERE = os.path.dirname(os.path.abspath(__file__))
show = lambda p: subprocess.run(['git', '-C', A_.repo, 'show', f'{A_.ref}:{p}'], capture_output=True, check=True).stdout
names = subprocess.run(['git', '-C', A_.repo, 'ls-tree', '-r', '--name-only', A_.ref, 'elis/rocket/'], capture_output=True, text=True).stdout.split()
def chunks(id_):
    m = json.loads(show(f'elis/daily/full-{id_}.json'))
    for k, n in enumerate(m['chunks']): yield json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-{id_}-c{k}.part{i}') for i in range(n))))
def rocket_files(kind):
    out = {}
    for p in names:
        m = re.match(rf'elis/rocket/{kind}/(\d{{4}}-\d{{2}}-\d{{2}})\.json\.gz\.part(\d+)$', p)
        if m: out.setdefault(m.group(1), []).append((int(m.group(2)), p))
    return {d: json.loads(gzip.decompress(b''.join(show(p) for _, p in sorted(v)))) for d, v in sorted(out.items())}
f32 = lambda x: x.astype('float32')
log = lambda *a: print(*a, flush=True)

# ---------- 1. daily bars ----------
recs = []
for j in chunks('v1'):
    for s, rows in j.items():
        for r in rows: recs.append((s, *r))
F = pd.DataFrame(recs, columns=['s', 'd', 'o', 'h', 'l', 'c', 'v']); del recs
ud = pd.Series(pd.to_datetime(F.d.unique())); nxt = ud + pd.Timedelta(days=1)   # v1 stored summer-time days one day early
dst = nxt.dt.tz_localize('America/New_York', ambiguous=False, nonexistent='shift_forward').map(lambda t: bool(t.dst()))
F['d'] = F.d.map(dict(zip(ud.dt.strftime('%Y-%m-%d'), np.where(dst, nxt.dt.strftime('%Y-%m-%d'), ud.dt.strftime('%Y-%m-%d')))))
SY = set(F.s.unique()); last_v1 = F.d.max()
RB = rocket_files('bars'); add = []
for d, b in RB.items():
    if d <= last_v1: continue
    for s, r in b.items():
        if s in SY and r[3]: add.append((s, d, r[0], r[1], r[2], r[3], r[4]))
F = pd.concat([F, pd.DataFrame(add, columns=['s', 'd', 'o', 'h', 'l', 'c', 'v'])], ignore_index=True)
F = F.drop_duplicates(['s', 'd']).sort_values(['s', 'd']).reset_index(drop=True)
if A_.asof: F = F[F.d <= A_.asof]
log('bars', len(F), 'last v1 day', last_v1, 'rocket days after it', sum(1 for d in RB if d > last_v1), 'latest', F.d.max())
# keep the last KEEP trading days for features; the all-time high per stock (offath) comes from the full history
days = np.array(sorted(F.d.unique())); start = days[-A_.keep] if not A_.train and len(days) > A_.keep else days[0]
hmax_before = F[F.d < start].groupby('s').h.max()
F = F[F.d >= start].reset_index(drop=True)
F[['o', 'h', 'l', 'c', 'v']] = F[['o', 'h', 'l', 'c', 'v']].astype('float32'); gc.collect()

# ---------- 2. features (same as rk_build.py) ----------
c, v = F.c, F.v; g = F.groupby('s')
F['r1'] = g['c'].pct_change()
roll = lambda x, w, fn, mp=None: x.groupby(F.s).transform(lambda z: getattr(z.rolling(w, min_periods=mp or w // 2), fn)())
F['dv50'] = f32(roll(c * v, 50, 'mean')); F['vol20'] = f32(roll(F.r1, 20, 'std')); F['range20'] = f32(roll((F.h - F.l) / c, 20, 'mean'))
for w in (5, 20, 60): F[f'ret{w}'] = f32(g['c'].pct_change(w))
F['hi252'] = f32(c / roll(F.h, 252, 'max', 120)); F['lo252'] = f32(c / roll(F.l, 252, 'min', 120)); F['hi60'] = f32(c / roll(F.h, 60, 'max'))
F['vsurge'] = f32(v / roll(v, 50, 'mean')); F['vsurge5'] = f32(roll(v, 5, 'mean') / roll(v, 50, 'mean'))
F['squeeze'] = f32(F.range20 / roll((F.h - F.l) / c, 60, 'mean')); F['logp'] = f32(np.log(c)); F['logdv'] = f32(np.log1p(F.dv50))
F['gap'] = f32(F.o / g['c'].shift(1) - 1); F['upday'] = f32(roll((F.r1 > 0).astype(float), 20, 'mean'))
lv = np.log1p(v); F['vacc'] = f32(roll(lv, 5, 'mean') - roll(lv, 20, 'mean')); F['vup'] = f32(roll((g['v'].diff() > 0).astype(float), 10, 'mean'))
ceil20 = g['h'].shift(1).groupby(F.s).transform(lambda z: z.rolling(20, min_periods=10).max())
brk = (c > ceil20).astype(float); F['brk20'] = f32(roll(brk, 20, 'mean', 10)); F['brk60'] = f32(roll(brk, 60, 'mean', 30))
lvl = ceil20.groupby(F.s).shift(5); F['floorhold'] = f32(roll(F.l, 5, 'min', 3) / lvl)
F['hlow'] = f32(roll((g['l'].diff() > 0).astype(float), 10, 'mean'))
F['brkvol'] = f32((brk * F.vsurge).groupby(F.s).transform(lambda z: z.rolling(20, min_periods=10).max()))
F['offath'] = f32(c / np.maximum(g['h'].cummax(), F.s.map(hmax_before).fillna(0)))
fl = {}
for j in chunks('fl1'):
    for s_, r_ in j.items():
        if r_ and r_[-1][1]: fl[s_] = float(r_[-1][1])
ld = {}
for j in chunks('dt2'):
    for s, r in j.items():
        if r and r[0][3]: ld[s] = r[0][3]
F['age'] = f32((pd.to_datetime(F.d) - pd.to_datetime(F.s.map(ld), errors='coerce')).dt.days / 365)
si = []
for j in chunks('si1'):
    for s, rows in j.items():
        for r in rows: si.append((s, *r))
for d, rows in rocket_files('si').items():
    for r in rows: si.append(tuple(r))
SI = pd.DataFrame(si, columns=['s', 'd', 'si', 'adv', 'dtc']).drop_duplicates(['s', 'd']).sort_values(['s', 'd']); del si
SI['si_chg'] = SI.groupby('s').si.pct_change().clip(-1, 5); SI['avail'] = pd.to_datetime(SI.d) + pd.Timedelta(days=12)
L = F[['s', 'd']].copy(); L['dt'] = pd.to_datetime(L.d); L['_i'] = L.index
M = pd.merge_asof(L.sort_values('dt'), SI[['s', 'avail', 'si', 'dtc', 'si_chg']].sort_values('avail'), left_on='dt', right_on='avail', by='s', direction='backward').set_index('_i').reindex(F.index)
F['si_dtc'] = f32(M.dtc); F['si_chg'] = f32(M.si_chg); F['si_v'] = f32(M.si / roll(v, 20, 'mean')); F['si_float'] = f32(M.si / F.s.map(fl)); del SI, M, L; gc.collect()
# news: headline counts by category; a headline counts for the trading day of (ET time + 8.5 h)
cats = {'n_fda': r'\bFDA\b|approv|clinical|trial|phase [123]', 'n_deal': r'acquir|merger|buyout|takeover|definitive agreement', 'n_contract': r'contract|award|order|partner|collaborat',
        'n_dilute': r'offering|private placement|warrant|registered direct|reverse split', 'n_crypto': r'bitcoin|crypto|ethereum|\bAI\b', 'n_squeeze': r'squeeze|short interest'}
nr = []
for j in chunks('na1'):
    for s, rs in j.items():
        if s in SY:
            for r in rs: nr.append((s, r[0], r[1]))
for d, j in rocket_files('news').items():
    for s, rs in j.items():
        if s in SY:
            for r in rs: nr.append((s, r[0], r[1]))
N = pd.DataFrame(nr, columns=['s', 't', 'title']).drop_duplicates(['s', 't', 'title']); del nr
N['t'] = pd.to_datetime(N.t, utc=True).dt.tz_convert('America/New_York'); N['d'] = (N.t + pd.Timedelta(hours=8, minutes=30)).dt.strftime('%Y-%m-%d')
td = np.array(sorted(F.d.unique())); N = N[(N.d >= td[0]) & (N.d <= td[-1])]; N['d'] = td[np.searchsorted(td, N.d.values)]
for k, p in cats.items(): N[k] = N.title.str.contains(p, case=False, regex=True)
N['n_all'] = True; NA = N.groupby(['s', 'd'])[list(cats) + ['n_all']].sum().reset_index(); del N
F = F.merge(NA, on=['s', 'd'], how='left'); del NA
for k in list(cats) + ['n_all']:
    F[k] = F[k].fillna(0); F[k + '5'] = f32(F.groupby('s')[k].transform(lambda z: z.rolling(5, min_periods=1).sum())); F[k + '20'] = f32(F.groupby('s')[k].transform(lambda z: z.rolling(20, min_periods=1).sum()))
# reverse split in the last 365 days -> excluded
rs = []
for j in chunks('sp1'):
    for s, r in j.items():
        for x in r:
            if x[0] and x[1] and x[2] and x[1] > x[2]: rs.append((s, pd.Timestamp(x[0])))
RSP = pd.DataFrame(rs, columns=['s', 'k']).sort_values('k'); L = F[['s', 'd']].copy(); L['dt'] = pd.to_datetime(L.d); L['_i'] = L.index
Mb = pd.merge_asof(L.sort_values('dt'), RSP, left_on='dt', right_on='k', by='s', direction='backward').set_index('_i').reindex(F.index)
F['rs365'] = ((pd.to_datetime(F.d) - Mb.k).dt.days <= 365); del L, Mb
FE = ['vacc', 'vup', 'brk20', 'brk60', 'floorhold', 'hlow', 'brkvol', 'offath', 'si_float', 'vol20', 'range20', 'ret5', 'ret20', 'ret60', 'hi252', 'lo252', 'hi60', 'vsurge', 'vsurge5', 'squeeze', 'logp', 'logdv', 'gap', 'upday', 'age', 'si_dtc', 'si_chg', 'si_v'] + [k + w for k in list(cats) + ['n_all'] for w in ('5', '20')]
U = F.loc[(F.c >= 1) & (F.dv50 >= 3e5) & (F.offath >= 0.2) & ~F.rs365].copy()
for c_ in ('logp', 'logdv', 'si_v', 'si_float', 'vsurge', 'ret20', 'lo252', 'age', 'si_dtc'): U['p_' + c_] = U.groupby('d')[c_].rank(pct=True).astype('float32')
# the model was trained with these exact columns (rk_U.pkl order minus labels)
COLS = json.load(open(os.path.join(HERE, 'rocket_model_cols.json')))
for c_ in COLS:
    if c_ not in U: U[c_] = np.nan
log('universe rows', len(U), 'today', U.d.max(), 'stocks today', int((U.d == U.d.max()).sum()))

# ---------- 3. score + gate ----------
sc = np.zeros(len(U))
mods = [lgb.Booster(model_file=os.path.join(HERE, f'rocket_model_s{k}.txt')) for k in (1, 2, 3)]
X = U[COLS].values.astype('float32')
for m in mods: sc += m.predict(X)
U['score'] = sc / len(mods)
today = U.d.max(); recent = np.array(sorted(U.d.unique()))[-61:-1]
thr = float(np.quantile(U[U.d.isin(recent)].score, .998))
T = U[(U.d == today) & (U.score >= thr)].sort_values('score', ascending=False)
# 'strong' = top 20% of alerts (about the top 0.04% of all scores): the patient 3x plan only buys these
thr_strong = float(np.quantile(U[U.d.isin(recent)].score, .9996))
# 'buy' = top 40% of alerts (score >= 99.92nd percentile): Perfect Storm +25% plan (Owner OK 2026-12-08)
thr_buy = float(np.quantile(U[U.d.isin(recent)].score, .9992))
out = {'date': today, 'generated': pd.Timestamp.utcnow().isoformat(), 'threshold': thr, 'threshold_strong': thr_strong, 'threshold_buy': thr_buy, 'universe': int((U.d == today).sum()),
       'alerts': [{'s': r.s, 'score': round(float(r.score), 4), 'strong': bool(r.score >= thr_strong), 'buy': bool(r.score >= thr_buy), 'close': float(r.c), 'range20': round(float(r.range20), 4), 'offath': round(float(r.offath), 3),
                   'logdv': round(float(r.logdv), 2), 'ret20': round(float(r.ret20), 3) if pd.notna(r.ret20) else None, 'n_all5': float(r.n_all5)} for r in T.itertuples()],
       'top10': [{'s': r.s, 'score': round(float(r.score), 4), 'close': float(r.c)} for r in U[U.d == today].nlargest(10, 'score').itertuples()]}
json.dump(out, open(A_.out, 'w'), indent=1)
log('alerts', len(out['alerts']), 'threshold', round(thr, 4), [a['s'] for a in out['alerts']])
if os.environ.get('ROCKET_DUMP'): U.to_pickle(os.environ['ROCKET_DUMP'])
