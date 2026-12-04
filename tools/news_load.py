import json, gzip, subprocess, pandas as pd
sh = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-na1.json')); rows = []
for k, n in enumerate(m['chunks']):
    for s, rs in json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-na1-c{k}.part{i}') for i in range(n)))).items():
        for r in rs: rows.append((s, r[0], r[1], r[2], r[3], r[4]))
N = pd.DataFrame(rows, columns=['s', 't', 'title', 'sent', 'ntick', 'pub']); N['t'] = pd.to_datetime(N.t, utc=True).dt.tz_convert('America/New_York')
N.to_pickle('news.pkl'); print(len(N), 'headlines', N.s.nunique(), 'stocks'); print(N.pub.value_counts().head(10)); print(N.sent.value_counts(dropna=False))
