# WHY #1 fix: buy a short-dated CALL instead of the stock on the top-scored pop triggers (walk-forward scores, 2025/2026 unseen).
# Real option trades (Massive 1-min aggs). Entry: first option trade within 10 min after the trigger minute, at max(open, vwap) +5% (spread).
# Exit same day: sell at 2x / 3x / 5x of entry (if the minute high reaches it, filled at -5%), else the last trade before 15:55 at -5%.
import pandas as pd, numpy as np, json, gzip, subprocess, sys
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
ID = sys.argv[1] if len(sys.argv) > 1 else 'po1'
m = json.loads(sh(f'elis/daily/full-{ID}.json')); O = {}
for k, n in enumerate(m['chunks']): O.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-{ID}-c{k}.part{i}') for i in range(n)))))
IT = pd.read_pickle('rk_popopt_items.pkl')
def etms(d, minute): return int(pd.Timestamp(d, tz='America/New_York').value // 10**6) + minute * 60000
rows = []
for r in IT.itertuples():
    picks = O.get(f'{r.s}|{r.d}') or []
    t0 = etms(r.d, 570 + int(r.tmin) + 1); tend = etms(r.d, 955)
    exps = sorted({p['exp'] for p in picks})
    for p in picks:
        b = np.array(p.get('min') or [], float)
        if not len(b): continue
        b = b[(b[:, 0] >= t0) & (b[:, 0] <= tend)]
        if not len(b) or b[0, 0] > t0 + 10 * 60000: continue
        e = max(b[0, 1], b[0, 6]) * 1.05
        if e <= 0.02: continue
        hi = b[1:, 2].max() / e if len(b) > 1 else 0; last = b[-1, 4] * 0.95 / e - 1
        res = {f'r{x}': (x * 0.95 - 1 if hi >= x else last) for x in (2, 3, 5)}
        rows.append(dict(s=r.s, d=r.d, y=r.y, w=r.w, sc=r.sc, stock_peak=r.peak, which=f"e{exps.index(p['exp'])+1}_k{p['k']}", cost=e, opt_peak=hi, hold=last, **res, vol=b[:, 5].sum()))
X = pd.DataFrame(rows); X.to_pickle(f'rk_popopt_{ID}.pkl')
print('option trades', len(X), 'stock-days with an option fill', X.groupby(['s', 'd']).ngroups, 'of', len(IT))
for (y, wh), z in X.groupby(['y', 'which']):
    if len(z) < 20: continue
    print(f'{y} {wh:10s} n={len(z):4d} | call reached 2x {np.mean(z.opt_peak >= 2)*100:4.0f}% 3x {np.mean(z.opt_peak >= 3)*100:4.0f}% '
          f'| avg sell@2x {z.r2.mean()*100:+5.0f}% sell@3x {z.r3.mean()*100:+5.0f}% sell@5x {z.r5.mean()*100:+5.0f}% hold {z.hold.mean()*100:+5.0f}% | w/o best5 @3x {np.sort(z.r3.values)[:-5].mean()*100:+5.0f}%')
for y, z in X.groupby('y'):
    z = z.sort_values('sc', ascending=False)
    for top in (0.25, 0.5, 1.0):
        q = z[z.sc >= z.sc.quantile(1 - top)]
        print(f'{y} top {top:.0%} of the picks with options: n={len(q)} | 2x {np.mean(q.opt_peak >= 2)*100:.0f}% | avg @2x {q.r2.mean()*100:+.0f}% @3x {q.r3.mean()*100:+.0f}% hold {q.hold.mean()*100:+.0f}%')
