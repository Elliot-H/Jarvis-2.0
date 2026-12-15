# NEWS A/B (2026-12-15): research_live15 + good/bad/sentiment news inputs. Elis rule research: honest data (full history incl. crashes), walk-forward models, rules chosen on 2024-2025, 2026 blind.
import pandas as pd, numpy as np, lightgbm as lgb, json, pickle
src = open('honest.py').read().split("P = dict(")[0]; exec(src)
import subprocess
import gzip as gz_, json as js_
sh_ = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m_ = js_.loads(sh_('elis/daily/full-dt2.json')); sic_ = {}
for k_, n_ in enumerate(m_['chunks']):
    for s_, rows_ in js_.loads(gz_.decompress(b''.join(sh_(f'elis/daily/full-dt2-c{k_}.part{i_}') for i_ in range(n_)))).items():
        if rows_ and rows_[0][0]: sic_[s_] = str(rows_[0][0])[:2]
ind_ = D.s.map(sic_).fillna('?'); key_ = D.d + '|' + ind_
for r_ in ['ret5', 'ret20', 'ret60']:
    m2 = X[r_].groupby(key_).transform('mean'); n2 = X[r_].groupby(key_).transform('count')
    X['ind_' + r_] = m2.where(n2 >= 3).astype('float32'); X['rel_' + r_] = (X[r_] - m2).where(n2 >= 3).astype('float32')
SI = pd.read_pickle('si.pkl').drop_duplicates(['s', 'd']).sort_values(['s', 'd'])
SI['si_chg'] = SI.groupby('s')['si'].pct_change().clip(-1, 5); SI['si_chg3'] = SI.groupby('s')['si'].pct_change(3).clip(-1, 5)
SI['avail'] = (pd.to_datetime(SI.d) + pd.Timedelta(days=12))
L_ = D[['d', 's']].copy(); L_['dt'] = pd.to_datetime(L_.d); L_['_i'] = L_.index
M_ = pd.merge_asof(L_.sort_values('dt'), SI[['s', 'avail', 'si', 'dtc', 'si_chg', 'si_chg3']].sort_values('avail'), left_on='dt', right_on='avail', by='s', direction='backward').set_index('_i').reindex(D.index)
X['si_dtc'] = M_.dtc.astype('float32'); X['si_chg'] = M_.si_chg.astype('float32'); X['si_chg3'] = M_.si_chg3.astype('float32')
X['si_adv'] = (M_.si / raw.v.reindex(D.index)).astype('float32'); X['si_age'] = ((L_.dt - M_.avail).dt.days).reindex(D.index).astype('float32')
X['si_rk'] = X.assign(d=D.d).groupby('d')['si_dtc'].rank(pct=True).astype('float32')
ld = {}
for k_, n_ in enumerate(m_['chunks']):
    for s_, rows_ in js_.loads(gz_.decompress(b''.join(sh_(f'elis/daily/full-dt2-c{k_}.part{i_}') for i_ in range(n_)))).items():
        if rows_ and rows_[0][3]: ld[s_] = rows_[0][3]
X['list_age'] = ((pd.to_datetime(D.d) - pd.to_datetime(D.s.map(ld), errors='coerce')).dt.days / 365).astype('float32')

# --- NEWS INPUTS (Owner 2026-12-15): good/bad headline counts and Massive sentiment, as model inputs ---
import re as re_
NW = pd.read_pickle('news.pkl')[['s', 't', 'title', 'sent']]
NW = NW[NW.s.isin(set(D.s.unique()))].copy()
BAD_ = r'public offering|registered direct|private placement|at-the-market|pric(e|es|ed|ing) .{0,40}offering|reverse (stock )?split|delist|deficiency|minimum bid|non-?compliance|bankrupt|chapter 11|going concern|downgrade|cuts? (guidance|outlook|price target)|miss(es|ed)? (estimates|expectations)|lawsuit|investigation|subpoena|fraud'
GOOD_ = r'(beats?|tops?|exceeds?) .{0,30}(estimates|expectations|consensus)|record (revenue|quarter|results)|upgrade|raises? (guidance|outlook|price target)|initiates? .{0,20}buy|contract|partnership|award(ed)?|acquire|merger|(fda|ema) (approv|clear)'
NW['bad'] = NW.title.str.contains(BAD_, case=False, regex=True).astype('int8')
NW['good'] = (NW.title.str.contains(GOOD_, case=False, regex=True) & (NW.bad == 0)).astype('int8')
NW['pos'] = NW.sent.str.startswith('positive', na=False).astype('int8'); NW['neg'] = NW.sent.str.startswith('negative', na=False).astype('int8')
tt = NW.t.dt.tz_localize(None)
# a headline counts for signal day d if published before d 16:00 ET; after 16:00 it counts for the next day
NW['day'] = (tt + pd.Timedelta(hours=8)).dt.normalize()
DN = NW.groupby(['s', 'day'])[['bad', 'good', 'pos', 'neg']].sum(); DN['n'] = NW.groupby(['s', 'day']).size()
DN = DN.reset_index().sort_values(['s', 'day'])
L2 = D[['s', 'd']].copy(); L2['day'] = pd.to_datetime(L2.d); L2['_i'] = np.arange(len(L2))
out = {}
for w in (1, 7, 30):
    G = DN.copy(); G = G.set_index('day').groupby('s')[['bad', 'good', 'pos', 'neg', 'n']].rolling(f'{w}D').sum().reset_index()
    M = pd.merge_asof(L2.sort_values('day'), G.sort_values('day'), on='day', by='s', direction='backward', tolerance=pd.Timedelta(days=w - 1) if w > 1 else pd.Timedelta(0)).sort_values('_i')
    for k in ('bad', 'good', 'pos', 'neg', 'n'): X[f'nw_{k}{w}'] = M[k].fillna(0).values.astype('float32')
# v2 (2026-12-15): feed volume swings 5x across years (410k headlines 2022, 88k 2025) and sentiment exists only from mid-2024,
# so raw counts teach the feed's quirks. Keep only relative inputs: busy-ness vs the stock's own normal, shares of good/bad, and
# sentiment shares left blank (NaN) before the feed had sentiment.
G90 = DN.copy().set_index('day').groupby('s')[['n']].rolling('90D').sum().reset_index()
M90 = pd.merge_asof(L2.sort_values('day'), G90.sort_values('day'), on='day', by='s', direction='backward', tolerance=pd.Timedelta(days=89)).sort_values('_i')
base = (M90.n.fillna(0).values / 90 * 7 + 0.5).astype('float32')
NWC = {}
NWC['nw_busy7'] = (X.nw_n7.values + 0.5) / base
NWC['nw_busy1'] = (X.nw_n1.values + 0.07) / (base / 7)
for w in (1, 7, 30):
    n_ = X[f'nw_n{w}'].values
    NWC[f'nw_goodsh{w}'] = np.where(n_ > 0, X[f'nw_good{w}'].values / np.maximum(n_, 1), np.nan)
    NWC[f'nw_badsh{w}'] = np.where(n_ > 0, X[f'nw_bad{w}'].values / np.maximum(n_, 1), np.nan)
    rated = X[f'nw_pos{w}'].values + X[f'nw_neg{w}'].values
    has = pd.to_datetime(D.d).values >= np.datetime64('2024-08-01')
    NWC[f'nw_tone{w}'] = np.where(has & (rated > 0), (X[f'nw_pos{w}'].values - X[f'nw_neg{w}'].values) / np.maximum(rated, 1), np.nan)
X.drop(columns=[c for c in X.columns if c.startswith('nw_')], inplace=True)
for k, v in NWC.items(): X[k] = np.asarray(v, dtype='float32')
X['nw_good7'] = X.nw_goodsh7; X['nw_bad7'] = X.nw_badsh7; X['nw_net7'] = X.nw_tone7
print('news inputs added', [c for c in X.columns if c.startswith('nw_')], flush=True)
F = F.reset_index(drop=True); Fi = F.set_index(['d', 's']).index
pos = pd.Series(np.arange(len(F)), index=Fi)
O, Hh, Lw, C, S = F.o.values, F.h.values, F.l.values, F.c.values, F.s.values
ret20 = (J.c20 / J.o1 - 1)
labs = {'up': lab, 'big': (ret20 > 0.05).astype(float).where(ret20.notna())}
P = dict(learning_rate=0.05, num_leaves=63, min_data_in_leaf=500, feature_fraction=0.8, bagging_fraction=0.7, bagging_freq=1, lambda_l2=10.0, verbose=-1, num_threads=2, seed=7)
preds = []
for y in ['2024', '2025', '2026']:
    cut = (pd.Timestamp(f'{y}-01-01') - pd.Timedelta(days=35)).strftime('%Y-%m-%d'); te = (D.y == y) & J.o1.notna()
    q = D[te][['d', 's', 'y']].copy()
    for name, l in labs.items():
        tr = l.notna() & (D.d < cut)
        q[name] = np.mean([lgb.train({**P, 'objective': 'binary', 'seed': sd}, lgb.Dataset(X[tr], l[tr]), 300).predict(X[te]) for sd in range(1, 16)], axis=0)
    for k in ['vol20', 'range', 'breadth50', 'mkt_ret20', 'mkt_ret5', 'ret5', 'ret20', 'hi52', 'news_day', 'days_since_event', 'nw_good7', 'nw_bad7', 'nw_net7']: q[k] = X[k][te].values
    preds.append(q); print(y, 'models done', flush=True)
Q = pd.concat(preds)
# candidates: top 40 per day by any score; their next-21-row price paths from the full history
cand = pd.concat([Q.sort_values(['d', c], ascending=[True, False]).groupby('d').head(40) for c in ['up', 'big']]).drop_duplicates(['d', 's'])
p0 = pos.reindex(pd.MultiIndex.from_frame(cand[['d', 's']])).values
paths = np.full((len(cand), 21, 4), np.nan, dtype=np.float32)
for k in range(1, 22):
    idx = p0 + k; ok = (idx < len(F)); idx2 = np.where(ok, idx, 0); same = ok & (S[idx2] == cand.s.values)
    for j, A in enumerate([O, Hh, Lw, C]): paths[:, k - 1, j] = np.where(same, A[idx2], np.nan)
cand = cand.reset_index(drop=True)
pickle.dump((cand, paths), open('research_news15v2.pkl', 'wb')); print('candidates', len(cand))
