import pandas as pd, numpy as np, json, gzip, subprocess
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['dv50'] = (F.c * F.v).groupby(F.s).transform(lambda x: x.rolling(50, min_periods=20).mean())
sh = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
spl = []
m = json.loads(sh('elis/daily/full-sp1.json'))
for k, n in enumerate(m['chunks']):
    for s, r in json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-sp1-c{k}.part{i}') for i in range(n)))).items():
        for x in r:
            if x[0]: spl.append((s, x[0], x[1], x[2]))
SP = pd.DataFrame(spl, columns=['s', 'k', 'fr', 'to'])
A = pd.read_pickle('news_agg.pkl')
N = pd.read_pickle('news.pkl')[['s', 't', 'title']]
for name in ('rocket_v3_picks.pkl', 'rocket_v3b_picks.pkl'):
    R = pd.read_pickle(name); R['rk'] = R.groupby('d').cumcount(); T = R[R.rk == 0].sort_values('d').reset_index(drop=True)
    T['thr'] = T.score.shift(1).rolling(250, min_periods=120).quantile(1 - 24 / 250)
    sel = T[T.score >= T.thr].merge(F[['s', 'd', 'dv50']], on=['s', 'd'], how='left')
    sel['hit'] = sel.mult >= 2
    sel['rsplit_next90'] = [((SP.s == s) & (SP.k > d) & (SP.k <= str(pd.Timestamp(d) + pd.Timedelta(days=120))[:10]) & (SP.fr > SP.to)).any() for s, d in zip(sel.s, sel.d)]
    sel['rsplit_prev365'] = [((SP.s == s) & (SP.k <= d) & (SP.k > str(pd.Timestamp(d) - pd.Timedelta(days=365))[:10]) & (SP.fr > SP.to)).any() for s, d in zip(sel.s, sel.d)]
    sel = sel.merge(A[['s', 'd', 'n_dilute', 'n_all']], on=['s', 'd'], how='left').fillna({'n_dilute': 0, 'n_all': 0})
    print(f'\n=== {name}')
    for y in ('2023', '2024', '2025', '2026'):
        z = sel[sel.y == y]
        if not len(z): continue
        print(f"{y}: n{len(z)} doubled {z.hit.mean()*100:.0f}%  median price ${z.c.median():.2f}  median $vol/day {z.dv50.median()/1e6:.1f}M  reverse split in prior year {z.rsplit_prev365.mean()*100:.0f}%  reverse split within 120d after {z.rsplit_next90.mean()*100:.0f}%  stocks {z.s.nunique()}")
    print(sel[sel.y == '2026'][['d', 's', 'c', 'score', 'mult', 'dv50', 'rsplit_prev365', 'rsplit_next90']].round(2).to_string(index=False))
