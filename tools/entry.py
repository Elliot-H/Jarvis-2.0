import json, gzip, subprocess, pickle, numpy as np, pandas as pd, datetime as dt
show = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m = json.loads(show('elis/daily/full-in1.json')); IB = json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-in1-c0.part{i}') for i in range(m['chunks'][0]))))
cand, paths = pickle.load(open('research5.pkl', 'rb')); cand['combo'] = cand.groupby('d')['up'].rank(pct=True) + cand.groupby('d')['big'].rank(pct=True)
X, D, TT, raw = pd.read_pickle('daily-built.pkl'); cal = sorted(D.d.unique()); nxt = {cal[i]: cal[i + 1] for i in range(len(cal) - 1)}
pc = raw.set_index(['d', 's']).c
pk = cand[(cand.up >= .6) & (cand.vol20 >= .02) & (cand.range >= .015)].sort_values(['d', 'combo'], ascending=[True, False]).groupby('d').head(1)
def et_min(t):
    u = dt.datetime.fromisoformat(t.replace('Z', '+00:00')); y = u.year
    def nth(mo, n): f = dt.date(y, mo, 1).weekday(); d0 = 1 + (6 - f) % 7; return d0 + 7 * (n - 1)
    dst = dt.datetime(y, 3, nth(3, 2), 7, tzinfo=dt.timezone.utc) <= u < dt.datetime(y, 11, nth(11, 1), 6, tzinfo=dt.timezone.utc)
    e = u - dt.timedelta(hours=4 if dst else 5); return e.hour * 60 + e.minute
def run(variant):
    out = {}
    for y in ['2024', '2025', '2026']:
        rs = []
        for i, r in pk[pk.y == y].iterrows():
            p = paths[i]; ed = nxt.get(r.d); bars = IB.get(f'{r.s}|{ed}')
            if np.isnan(p[0, 0]) or not bars: continue
            bb = [(et_min(b[0]), b[1], b[2], b[3], b[4]) for b in bars]; bb = [b for b in bb if 570 <= b[0] < 960]
            if not bb: continue
            tp = float(np.clip(r.vol20, .02, .12)); prev = float(pc.get((r.d, r.s), np.nan))
            if variant == 'open': k0 = 0; ent = bb[0][1]
            elif variant in ('9:45', '10:00'):
                tm = 585 if variant == '9:45' else 600; ks = [k for k, b in enumerate(bb) if b[0] >= tm]
                if not ks: continue
                k0 = ks[0]; ent = bb[k0][1]
            else:
                if bb[0][1] <= prev: k0 = 0; ent = bb[0][1]
                else:
                    ks = [k for k, b in enumerate(bb) if b[3] <= prev]
                    if not ks: continue
                    k0 = ks[0]; ent = prev
            tg, sl = ent * (1 + tp), ent * .65; ex = None
            for b in bb[k0:]:
                if b[3] <= sl: ex = -.35; break
                if b[2] >= tg: ex = tp; break
            if ex is None:
                for k in range(1, 20):
                    o, h, l, c = p[k]
                    if np.isnan(c): ex = p[k - 1, 3] / ent - 1; break
                    if o <= sl: ex = o / ent - 1; break
                    if o >= tg: ex = o / ent - 1; break
                    if l <= sl: ex = -.35; break
                    if h >= tg: ex = tp; break
                if ex is None: ex = p[19, 3] / ent - 1
            rs.append(ex - .002)
        rs = np.array(rs); eq = 1.0
        for x in rs: eq *= 1 + .1 * x / 2.3
        out[y] = (len(rs), round(float((rs > 0).mean() * 100), 1), round(float(eq - 1) * 100, 1))
    return out
for v in ['open', '9:45', '10:00', 'limit at prior close']: print(f'{v:22}', run(v), flush=True)
