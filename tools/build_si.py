# rebuild si.pkl (short interest per stock) from the elis-reports data request si1
import json, gzip, subprocess, pandas as pd
show = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
man = json.loads(show('elis/daily/full-si1.json')); recs = []
for k, n in enumerate(man['chunks']):
    for s, rows in json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-si1-c{k}.part{i}') for i in range(n)))).items():
        for r in rows: recs.append((s, *r))
pd.DataFrame(recs, columns=['s', 'd', 'si', 'adv', 'dtc']).to_pickle('si.pkl'); print('si rows', len(recs))
