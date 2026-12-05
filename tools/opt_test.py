# Options backtest on Elis picks (op1). Buy the call at the entry-day open (+slip), sell when Elis would sell the stock (that day's close, -slip),
# or earlier if the option doubles (sell at +100%). Compare by year, contract type, and as a small-size book.
import pandas as pd, numpy as np, json, gzip, subprocess, pickle, sys
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-op1.json')); print('manifest', m)
O = json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-op1-c0.part{i}') for i in range(m['chunks'][0]))))
c, P = pickle.load(open('research_big15.pkl', 'rb')); pk = pd.read_pickle('opt_picks.pkl')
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
    tp = float(np.clip(.75 * r.vol20, .03, .12)); k, why = stock_exit(p, tp); xday = cal[ci[d1] + k] if ci[d1] + k < len(cal) else None
    st_ret = (p[0, 0] * (1 + tp) if why == 'tp' else p[k, 3]) / p[0, 0] - 1
    for x in O.get(f'{r.s}|{d1}', []):
        B = pd.DataFrame(x.get('bars') or [], columns=['d', 'o', 'h', 'l', 'c', 'v'])
        if B.empty or B.d.iloc[0] != d1: continue
        e = B.o.iloc[0] * (1 + SLIP)
        if not e > 0: continue
        # A: exit with the stock (close of Elis's exit day, or last bar before it)
        b2 = B[B.d <= xday] if xday else B; xa = b2.c.iloc[-1] * (1 - SLIP)
        # B: exit with the stock, but take +100% on the option if reached first
        hit = B[(B.d <= (xday or B.d.iloc[-1])) & (B.h >= e * 2)]
        xb = e * 2 * (1 - SLIP) if len(hit) else xa
        rows.append(dict(y=d1[:4], s=r.s, d=d1, kind=f"{x['target']}d x{x['k']}", stock=st_ret, why=why, ra=xa / e - 1, rb=xb / e - 1, prem=B.o.iloc[0] / p[0, 0], vol=B.v.iloc[0]))
R = pd.DataFrame(rows); R.to_pickle('opt_res.pkl')
print('picks with option data', R.groupby('kind').s.size().to_dict())
print('\nstock trade (same picks): avg', round(R.drop_duplicates(['s', 'd']).stock.mean() * 100, 2), '% win', round((R.drop_duplicates(['s', 'd']).stock > 0).mean() * 100, 1))
g = R.groupby(['kind', 'y']).agg(n=('ra', 'size'), opt_avg=('ra', 'mean'), opt_med=('ra', 'median'), win=('ra', lambda x: (x > 0).mean()), lost_all=('ra', lambda x: (x < -.8).mean()), avg_tp100=('rb', 'mean'), stock=('stock', 'mean'))
print((g * [1, 100, 100, 100, 100, 100, 100]).round(1).to_string())
