import json, gzip, subprocess, pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['r1'] = g['c'].pct_change()
sh = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-an1.json')); rows = []
for k, n in enumerate(m['chunks']):
    for s, rs in json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-an1-c{k}.part{i}') for i in range(n)))).items():
        for r in rs: rows.append((s, r[0], r[1], r[2], r[3]))
BZ = pd.DataFrame(rows, columns=['s', 't', 'title', 'src', 'ntick']); BZ['t'] = pd.to_datetime(BZ.t, utc=True).dt.tz_convert('America/New_York'); BZ.to_pickle('bz_news.pkl')
print('benzinga items', len(BZ), 'stocks with any', BZ.s.nunique())
MN = pd.read_pickle('news.pkl'); MN = MN[MN.s.isin(BZ.s.unique())]
E = pd.read_pickle('rockets_60_2x.pkl'); E = E[(E.d >= '2023-01-01') & (E.c >= 1) & (E.mult >= 3)]
out = []
for e in E.itertuples():
    x = F[F.s == e.s].reset_index(drop=True); i = x.d.searchsorted(e.d); w = x.iloc[i:i + 60]
    if not len(w): continue
    j = w.r1.idxmax(); jd = x.d[j]; t_open = pd.Timestamp(jd + ' 09:30').tz_localize('America/New_York'); t0 = pd.Timestamp(x.d[max(0, j - 10)]).tz_localize('America/New_York')
    b = BZ[(BZ.s == e.s) & (BZ.t >= t0) & (BZ.t < t_open + pd.Timedelta(hours=6.5))]; mm = MN[(MN.s == e.s) & (MN.t >= t0) & (MN.t < t_open + pd.Timedelta(hours=6.5))]
    bpre = b[b.t < t_open]; last = (t_open - bpre.t.max()).total_seconds() / 3600 if len(bpre) else np.nan
    out.append(dict(s=e.s, jd=jd, jump=x.r1[j], bz=len(b) > 0, bz_pre=len(bpre) > 0, massive=len(mm) > 0, hrs_before_open=last, title=(bpre.sort_values('t').title.iloc[-1] if len(bpre) else (b.title.iloc[0] if len(b) else ''))))
C = pd.DataFrame(out); C.to_pickle('bz_coverage.pkl')
print(f'events {len(C)}: Benzinga headline by end of jump day {C.bz.mean()*100:.0f}% | before the jump-day open {C.bz_pre.mean()*100:.0f}% | Massive {C.massive.mean()*100:.0f}%')
print('hours between last pre-open Benzinga headline and the open: median', round(float(C.hrs_before_open.median()), 1), ' share within 16h (overnight/premarket):', round(float((C.hrs_before_open <= 16).mean()) * 100))
print(C[C.bz_pre].sort_values('jump', ascending=False).head(40)[['s', 'jd', 'jump', 'hrs_before_open', 'title']].round(2).to_string(index=False))
