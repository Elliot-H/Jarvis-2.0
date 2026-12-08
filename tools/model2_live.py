# Elis MODEL 2 (Owner 2026-12-07: "a solid #2 model"): daily setups for the server (elis-model2.js) to buy at 9:31.
# Rule (tools/storm_layer.py, flags layered on 2022-24 + 2026 history, 2025 blind):
#   yesterday's close $1-10, up >= 10% on the day, 50-day $ volume (before that day) <= $20M,
#   days-to-cover >= 5.3 (short interest, published ~10 days after settlement), market cap < e^20 (~$485M; shares outstanding),
#   float >= 73.7% of shares, 20-day volatility of daily returns >= 6.02%, listed 1,260-3,370 days.
# Trade (server): buy next open, standing sell at 2x and stop at -30% (OCO, GTC), sell after 60 trading days.
# Backtest per trade: +21.4 / +24.3 / +23.1 / +18.5 (blind) / +6.3% for 2022-26; 2x hit 23%, stop 34%.
# Reads only the elis-reports branch (full-v1 daily + elis/rocket/bars|si days from the server, si1, sh1, fl1, dt2).
# Usage: python tools/model2_live.py [--ref origin/elis-reports] [--out model2_picks.json] [--asof YYYY-MM-DD]
import pandas as pd, numpy as np, json, gzip, subprocess, re, argparse
ap = argparse.ArgumentParser(); ap.add_argument('--ref', default='origin/elis-reports'); ap.add_argument('--repo', default='.')
ap.add_argument('--out', default='model2_picks.json'); ap.add_argument('--asof', default=''); A_ = ap.parse_args()
show = lambda p: subprocess.run(['git', '-C', A_.repo, 'show', f'{A_.ref}:{p}'], capture_output=True, check=True).stdout
names = subprocess.run(['git', '-C', A_.repo, 'ls-tree', '-r', '--name-only', A_.ref, 'elis/rocket/'], capture_output=True, text=True).stdout.split()
def chunks(id_):
    m = json.loads(show(f'elis/daily/full-{id_}.json'))
    for k, n in enumerate(m['chunks']): yield json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-{id_}-c{k}.part{i}') for i in range(n))))
def rocket_files(kind):
    out = {}
    for p in names:
        m = re.match(rf'elis/rocket/{kind}/(\d{{4}}-\d{{2}}-\d{{2}})\.json\.gz\.part(\d+)$', p)
        if m: out.setdefault(m.group(1), []).append((int(m.group(2)), p))
    return {d: json.loads(gzip.decompress(b''.join(show(p) for _, p in sorted(v)))) for d, v in sorted(out.items())}
RULE = dict(pmin=1, pmax=10, up=0.10, dvmax=2e7, dvmin=2e5, dtc=5.3, lmc=20.0, flsh=0.737, vol20=0.0602, agemin=1260, agemax=3370)

# ---- daily bars: v1 history (summer days stored one day early -> fixed) + server evening bars after it
recs = [(s, *r) for j in chunks('v1') for s, rows in j.items() for r in rows]
F = pd.DataFrame(recs, columns=['s', 'd', 'o', 'h', 'l', 'c', 'v']); del recs
ud = pd.Series(pd.to_datetime(F.d.unique())); nxt = ud + pd.Timedelta(days=1)
dst = nxt.dt.tz_localize('America/New_York', ambiguous=False, nonexistent='shift_forward').map(lambda t: bool(t.dst()))
F['d'] = F.d.map(dict(zip(ud.dt.strftime('%Y-%m-%d'), np.where(dst, nxt.dt.strftime('%Y-%m-%d'), ud.dt.strftime('%Y-%m-%d')))))
SY = set(F.s.unique()); last_v1 = F.d.max(); add = []
for d, b in rocket_files('bars').items():
    if d <= last_v1: continue
    for s, r in b.items():
        if s in SY and r[3]: add.append((s, d, r[0], r[1], r[2], r[3], r[4]))
F = pd.concat([F, pd.DataFrame(add, columns=['s', 'd', 'o', 'h', 'l', 'c', 'v'])], ignore_index=True)
F = F.drop_duplicates(['s', 'd']).sort_values(['s', 'd']).reset_index(drop=True)
if A_.asof: F = F[F.d <= A_.asof]
day = F.d.max(); days = np.array(sorted(F.d.unique())); F = F[F.d >= days[-80]].reset_index(drop=True)
g = F.groupby('s'); F['ret'] = F.c / g.c.shift(1) - 1; F['dv'] = F.c * F.v
F['dv50'] = g.dv.transform(lambda z: z.shift(1).rolling(50, min_periods=20).mean())
F['vol20'] = F.groupby('s').ret.transform(lambda z: z.rolling(20).std())
T = F[F.d == day].copy()
T = T[(T.c >= RULE['pmin']) & (T.c <= RULE['pmax']) & (T.ret >= RULE['up']) & (T.dv50 <= RULE['dvmax']) & (T.dv50 >= RULE['dvmin']) & (T.vol20 >= RULE['vol20'])]
dt = pd.Timestamp(day)
# ---- short interest (days to cover), known 10 days after settlement
si = {}
for j in chunks('si1'):
    for s, rows in j.items():
        for r in rows:
            if r and pd.Timestamp(r[0]) + pd.Timedelta(days=10) <= dt and (s not in si or r[0] > si[s][0]): si[s] = (r[0], r[3])
for d, rows in rocket_files('si').items():
    for r in rows:
        s, sd, dtc = r[0], r[1], r[4]
        if pd.Timestamp(sd) + pd.Timedelta(days=10) <= dt and (s not in si or sd > si[s][0]): si[s] = (sd, dtc)
# ---- shares outstanding (sh1, known 45 days after the period), float (fl1, latest), listing date (dt2)
sh = {}
for j in chunks('sh1'):
    for s, rows in j.items():
        for r in rows:
            if r and r[1] and pd.Timestamp(r[0]) + pd.Timedelta(days=45) <= dt and (s not in sh or r[0] > sh[s][0]): sh[s] = (r[0], r[1])
fl = {s: rows[-1][1] for j in chunks('fl1') for s, rows in j.items() if rows and rows[-1][1]}
ld = {s: rows[0][3] for j in chunks('dt2') for s, rows in j.items() if rows and rows[0] and rows[0][3]}
out, near = [], []
for r in T.itertuples():
    dtc = si.get(r.s, (None, None))[1]; shares = sh.get(r.s, (None, None))[1]; fls = fl.get(r.s); lst = ld.get(r.s)
    mcap = r.c * shares if shares else None; flsh = fls / shares if (fls and shares) else None
    age = (dt - pd.Timestamp(lst)).days if lst else None
    x = dict(s=r.s, close=round(float(r.c), 4), up=round(float(r.ret), 4), dv50=round(float(r.dv50)), vol20=round(float(r.vol20), 4), dtc=dtc, mcap=round(mcap) if mcap else None,
             float_share=round(flsh, 3) if flsh else None, age_days=age)
    ok = (dtc is not None and dtc >= RULE['dtc'] and mcap and np.log(mcap) < RULE['lmc'] and flsh is not None and flsh >= RULE['flsh']
          and age is not None and RULE['agemin'] <= age < RULE['agemax'])
    (out if ok else near).append(x)
out.sort(key=lambda x: -x['up'])
res = dict(date=day, made=pd.Timestamp.utcnow().isoformat(), rule=RULE, picks=out, checked=len(T), near=near[:30])
json.dump(res, open(A_.out, 'w'), indent=1)
print(f'model2 {day}: {len(T)} stocks up 10%+ in range, {len(out)} setups: {[x["s"] for x in out]}')
