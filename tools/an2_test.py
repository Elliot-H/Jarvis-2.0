import json, gzip, subprocess, pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['pc'] = g['c'].shift(1); F['dv50'] = (F.c * F.v).groupby(F.s).transform(lambda x: x.rolling(50, min_periods=20).mean().shift(1))
F['c5'] = g['c'].shift(-4); F['c20'] = g['c'].shift(-19)   # from the open of day 0
hn = F.h; F['h20'] = hn.groupby(F.s).transform(lambda x: x[::-1].rolling(20, min_periods=1).max()[::-1]); F['l20'] = F.l.groupby(F.s).transform(lambda x: x[::-1].rolling(20, min_periods=1).min()[::-1])
F = F[(F.d >= '2026-04-01')]
sh = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-an2.json')); rows = []
for k, n in enumerate(m['chunks']):
    for s, rs in json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-an2-c{k}.part{i}') for i in range(n)))).items():
        for r in rs: rows.append((s, r[0], r[1], r[3]))
N = pd.DataFrame(rows, columns=['s', 't', 'title', 'ntick']); N['t'] = pd.to_datetime(N.t, utc=True).dt.tz_convert('America/New_York')
print('items', len(N), 'stocks', N.s.nunique(), N.t.min(), N.t.max())
hm = N.t.dt.hour * 60 + N.t.dt.minute
N['d'] = np.where(hm >= 16 * 60, (N.t + pd.Timedelta(days=1)).dt.strftime('%Y-%m-%d'), N.t.dt.strftime('%Y-%m-%d'))
N = N[(hm >= 16 * 60) | (hm < 9 * 60 + 25)]                              # overnight / premarket only
td = np.array(sorted(F.d.unique())); N = N[(N.d >= td[0]) & (N.d <= td[-1])]; N['d'] = td[np.searchsorted(td, N.d.values)]
T = N.title.str.lower()
types = {'earnings/results': r'results|quarter|earnings|revenue', 'beat/raise': r'beat|exceed|raises|record|surge|growth of', 'contract/MOU/order': r'contract|order|agreement|mou|partnership|collaborat',
         'FDA/trial': r'fda|trial|phase|clinical|clearance|approv', 'financing/offering': r'offering|placement|financing|notes|warrant|registered direct|atm', 'reverse split': r'reverse (stock )?split|share consolidation',
         'nasdaq notice': r'nasdaq|deficien|compliance|delist', 'crypto/AI pivot': r'bitcoin|crypto|ethereum|solana|treasury|\bai\b|gpu|data center', 'acquisition/merger': r'acqui|merger|buyout|takeover'}
for k, p in types.items(): N[k] = T.str.contains(p, regex=True)
A = N.groupby(['s', 'd'])[list(types)].any().reset_index(); A['any'] = True
U = F[(F.pc >= 1) & (F.dv50 >= 3e5) & F.c20.notna()].merge(A, on=['s', 'd'], how='left'); U[list(types) + ['any']] = U[list(types) + ['any']].fillna(False).astype(bool)
U['gap'] = U.o / U.pc - 1; U['r0'] = U.c / U.o - 1; U['r5'] = U.c5 / U.o - 1; U['r20'] = U.c20 / U.o - 1; U['up30'] = U.h20 / U.o - 1 >= .3; U['dn20'] = U.l20 / U.o - 1 <= -.2
def show(name, z):
    if len(z) < 20: print(f'{name:40s} n{len(z)}'); return
    print(f'{name:40s} n{len(z):6d}  open->close {z.r0.mean()*100:+.2f}%  5d {z.r5.mean()*100:+.2f}%  20d {z.r20.mean()*100:+.2f}% (median {z.r20.median()*100:+.1f}%)  touch+30% {z.up30.mean()*100:4.1f}%  touch-20% {z.dn20.mean()*100:4.1f}%', flush=True)
show('ALL stock-days (Apr-Nov 2026)', U); show('any overnight headline', U[U['any']]); show('no headline', U[~U['any']])
for k in types: show(k, U[U[k]])
for k in types: show(k + ' & gap 0-10%', U[U[k] & U.gap.between(0, .10)])
for k in ('contract/MOU/order', 'FDA/trial', 'crypto/AI pivot', 'beat/raise'): show(k + ' & gap >= 20%', U[U[k] & (U.gap >= .2)])
U.to_pickle('an2_days.pkl')
