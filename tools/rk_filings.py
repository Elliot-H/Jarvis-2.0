# Filing-date flags for Rocket (SEC site blocks our servers; Massive's EDGAR index gives filing DATES): for stock s on day d,
# did it file an 8-K (ed1), an offering form (of1: S-1/S-3/F-1/F-3/424B*/EFFECT), or an 8-K disclosure by category (k8a) on d or the
# previous trading day (premarket ignitions: yesterday-after-close or this-morning filings)?
import json, gzip, subprocess, pandas as pd, numpy as np, pickle
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
def load(id_):
    m = json.loads(sh(f'elis/daily/full-{id_}.json')); out = {}
    for k, n in enumerate(m['chunks']): out.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-{id_}-c{k}.part{i}') for i in range(n)))))
    return out
F = {}
for id_ in ('ed1', 'of1', 'k8a'):
    D = load(id_); n = 0
    for s, rows in D.items():
        for r in rows or []:
            if not r or not r[0] or r[0] < '2023-12-01': continue
            if id_ == 'ed1': tag = 'f8k' if str(r[1]).startswith('8-K') else 'f10q'
            elif id_ == 'of1': tag = 'f424' if str(r[1]).startswith('424B') else 'fshelf'
            else: tag = 'k_' + str(r[1] or 'other').lower().replace(' ', '_')[:20]
            F.setdefault((s, r[0][:10]), set()).add(tag); n += 1
    print(id_, 'rows', n)
pickle.dump(F, open('rk_filings.pkl', 'wb'))
from collections import Counter; print(Counter(t for v in F.values() for t in v).most_common(20))
