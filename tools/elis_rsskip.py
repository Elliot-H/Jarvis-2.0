# Elis: skip picks whose stock had a reverse-split or Nasdaq/NYSE deficiency headline in the prior 30 days. Book sim at 1/7, both model sets.
import pandas as pd, numpy as np, pickle, re
N = pd.read_pickle('news.pkl'); N = N[N.ntick <= 3]
pat = re.compile(r'reverse (stock )?split|minimum bid|bid price (requirement|deficiency)|deficiency notice|non-?compliance|delisting notice|notice of delisting|regain compliance', re.I)
N = N[N.title.str.contains(pat, na=False)]; N['d'] = N.t.astype(str).str[:10]
print('flag headlines', len(N), 'stocks', N.s.nunique())
flag = N.groupby('s').d.apply(lambda x: np.array(sorted(x.unique()), dtype='datetime64[D]')).to_dict()
import book
def flagged(s, d):
    a = flag.get(s)
    if a is None: return False
    t = np.datetime64(d); i = np.searchsorted(a, t, 'right'); return i > 0 and (t - a[i - 1]) <= np.timedelta64(30, 'D')
for pkl in ('research_big15.pkl', 'research_big15b.pkl'):
    cand, paths = pickle.load(open(pkl, 'rb'))
    f = np.array([flagged(s, d) for s, d in zip(cand.s, cand.d)]); print(pkl, 'flagged candidate rows', f.sum())
    c2 = cand.copy(); c2.loc[f, 'up'] = 0  # drop flagged picks (fails the up >= .55 filter)
    pickle.dump((c2, paths), open('/tmp/rsskip.pkl', 'wb'))
    for y in ('2024', '2025', '2026'):
        a = book.run(pkl, y); b = book.run('/tmp/rsskip.pkl', y)
        print(f'  {y}: live {a[0]:+.1f}% dd {a[1]:.0f}% acc {a[2]:.0f}% n{a[3]} | skip-flagged {b[0]:+.1f}% dd {b[1]:.0f}% acc {b[2]:.0f}% n{b[3]}', flush=True)
