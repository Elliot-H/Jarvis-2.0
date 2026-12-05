# Options backtest on Elis picks (op1). Buy the call at the entry-day open (+slip), sell when Elis would sell the stock (that day's close, -slip),
# or earlier if the option doubles (sell at +100%). Compare by year, contract type, and as a small-size book.
import pandas as pd, numpy as np, json, gzip, subprocess, pickle, sys
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
ID = sys.argv[2] if len(sys.argv) > 2 else 'mo1'
names = subprocess.run(['git', '-C', '/tmp/er', 'ls-tree', '--name-only', 'FETCH_HEAD', 'elis/daily/'], capture_output=True, text=True).stdout.split()
O = {}; k = 0
while any(x.startswith(f'elis/daily/full-{ID}-c{k}.part') for x in names):
    n = sum(1 for x in names if x.startswith(f'elis/daily/full-{ID}-c{k}.part')); O.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-{ID}-c{k}.part{i}') for i in range(n))))); k += 1
print('chunks', k, 'picks', len(O))
c, P = pickle.load(open('research_big15.pkl', 'rb')); pk = pd.read_pickle('opt_picks2.pkl')
cal = sorted(c.d.unique()); nxt = {d: cal[i + 1] for i, d in enumerate(cal[:-1])}; ci = {d: i for i, d in enumerate(cal)}
def stock_exit(p, tp, sl=.35):
    e = p[0, 0]
    for k in range(20):
        o, h, l, cl = p[k]
        if np.isnan(cl): return max(k - 1, 0), 'gone'
        if k and o <= e * (1 - sl): return k, 'stop'
        if k and o >= e * (1 + tp): return k, 'tp'
        if l <= e * (1 - sl): return k, 'stop'
        if h >= e * (1 + tp): return k, 'tp'
    return 19, 'time'
rows = []
SLIP = float(sys.argv[1]) if len(sys.argv) > 1 else .05
for i, r in pk.iterrows():
    d1 = nxt.get(r.d); p = P[i]
    if d1 is None or np.isnan(p[0, 0]): continue
    big = 't15' if r.t15_20 >= .75 else ('t10' if r.t10_10 >= .75 else '')
    tp = .15 if big == 't15' else (.10 if big == 't10' else float(np.clip(.75 * r.vol20, .03, .12))); k, why = stock_exit(p, tp)
    if big == 't10' and k > 9: k, why = 9, 'time'
    xday = cal[ci[d1] + k] if ci[d1] + k < len(cal) else None
    st_ret = (p[0, 0] * (1 + tp) if why == 'tp' else p[k, 3]) / p[0, 0] - 1
    for x in O.get(f'{r.s}|{d1}', []):
        B = pd.DataFrame(x.get('bars') or [], columns=['d', 'o', 'h', 'l', 'c', 'v', 'vw'])
        if B.empty or B.d.iloc[0] != d1: continue
        mn = pd.DataFrame(x.get('min') or [], columns=['t', 'o', 'h', 'l', 'c', 'v', 'vw'])
        if len(mn):
            et = pd.to_datetime(mn.t, unit='ms', utc=True).dt.tz_convert('America/New_York'); mm = et.dt.hour * 60 + et.dt.minute
            w = mn[(mm >= 585) & (mm < 600)]
            e0 = float((w.vw * w.v).sum() / w.v.sum()) if len(w) and w.v.sum() > 0 else np.nan
        else: e0 = np.nan
        if not np.isfinite(e0): continue
        e = e0 * (1 + SLIP)
        if not e > 0: continue
        # A: exit with the stock (close of Elis's exit day, or last bar before it)
        b2 = B[B.d <= xday] if xday else B; xa = (b2.vw.iloc[-1] if b2.vw.iloc[-1] else b2.c.iloc[-1]) * (1 - SLIP)
        fresh = bool(xday) and (ci.get(b2.d.iloc[-1], -99) >= ci.get(xday, 0) - 2)
        # B: exit with the stock, but take +100% on the option if reached first
        hit = B[(B.d <= (xday or B.d.iloc[-1])) & (B.h >= e * 2)]
        xb = e * 2 * (1 - SLIP) if len(hit) else xa
        rows.append(dict(big=big, y=d1[:4], s=r.s, d=d1, kind=f"{x['target']}d x{x['k']}", stock=st_ret, why=why, ra=xa / e - 1, rb=xb / e - 1, prem=B.o.iloc[0] / p[0, 0], vol=B.v.iloc[0], fresh=fresh))
R = pd.DataFrame(rows); R.to_pickle('opt_res.pkl')
if len(sys.argv) > 3 and 'liquid' in sys.argv[3]: R = R[R.fresh & (R.vol >= 10)]
if len(sys.argv) > 3 and 'big' in sys.argv[3]: R = R[R.big != '']; print('big-move picks only'); print('liquid only (exit-day price within 2 days, entry volume >= 10)')
print('picks with option data', R.groupby('kind').s.size().to_dict())
print('\nstock trade (same picks): avg', round(R.drop_duplicates(['s', 'd']).stock.mean() * 100, 2), '% win', round((R.drop_duplicates(['s', 'd']).stock > 0).mean() * 100, 1))
g = R.groupby(['kind', 'y']).agg(n=('ra', 'size'), opt_avg=('ra', 'mean'), opt_med=('ra', 'median'), win=('ra', lambda x: (x > 0).mean()), lost_all=('ra', lambda x: (x < -.8).mean()), avg_tp100=('rb', 'mean'), stock=('stock', 'mean'))
print((g * [1, 100, 100, 100, 100, 100, 100]).round(1).to_string())
# book: Elis's own schedule (one entry per pick day, each bet = f of equity in option premium); compounding by entry date order (approx: P&L booked at entry)
for kind in sorted(R.kind.unique()):
    for f in (.03, .05, .10):
        out = []
        for y in sorted(R.y.unique()):
            Z = R[(R.kind == kind) & (R.y == y)].sort_values('d'); eq = 1.
            for r_ in Z.ra.values: eq *= 1 + f * r_
            out.append(f'{y} {(eq - 1) * 100:+.0f}%')
        print(f'{kind:10s} {int(f*100)}% per pick: ' + ' | '.join(out), flush=True)
