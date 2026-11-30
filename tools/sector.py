import json, gzip, subprocess, numpy as np, pandas as pd
exec(open('maxsim.py').read().split("res = []")[0])
show = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
man = json.loads(show('elis/daily/full-dt2.json')); sic = {}
for k, n in enumerate(man['chunks']):
    for s, rows in json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-dt2-c{k}.part{i}') for i in range(n)))).items():
        if rows and rows[0][0]: sic[s] = str(rows[0][0])[:2]
print('stocks with industry code', len(sic))
for cap in [None, 1, 2, 3]:
    out = {}
    for y in ['2024', '2025', '2026']:
        tr = make_trades(y, 0.04, 0.35, 0.6, 'moving')
        if cap:
            kept, openl = [], []
            for t in tr:
                openl = [o for o in openl if o['ex_i'] >= t['ent_i']]; sec = sic.get(t['sym'], '?' + t['sym'])
                if sum(1 for o in openl if o['sec'] == sec) >= cap: continue
                t = {**t, 'sec': sec}; kept.append(t); openl.append(t)
            tr = kept
        a = account(y, tr, 0.05)[0]; out[y] = (a['trades'], a['right'], a['profit'], a['maxdd'])
    print('cap', cap, '(trades, right%, profit $ with $300/mo, maxDD%)', out)
