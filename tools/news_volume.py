# Owner's idea: news + volume confirmation. Enter only if volume right after the headline is far above normal.
import json, gzip, subprocess, pandas as pd, numpy as np, re
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['v50'] = g['v'].transform(lambda x: x.rolling(50, min_periods=20).mean().shift(1))
V = F.set_index(['s', 'd']).v50
sh = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-ai1.json')); B = {}
for k, n in enumerate(m['chunks']): B.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-ai1-c{k}.part{i}') for i in range(n)))))
E = pd.read_pickle('catalyst_events.pkl'); rows = []
POS = r'approv|clearance|granted|award|wins?\b|selected|positive|met primary|breakthrough|acquir|agreement|contract|partner|order'
NEG = r'offering|placement|warrant|reject|fail|delist|reverse split|terminat'
for e in E.itertuples():
    bars = B.get(f'{e.s}|{e.day}'); v50 = V.get((e.s, e.day), np.nan)
    if not bars or not v50 or np.isnan(v50): continue
    t = pd.DataFrame(bars, columns=['t', 'o', 'h', 'l', 'c', 'v']); t['t'] = pd.to_datetime(t.t, utc=True).dt.tz_convert('America/New_York')
    w = t[(t.t >= e.t) & (t.t < e.t + pd.Timedelta(minutes=15))]          # first 15 minutes after the headline
    after = t[t.t >= e.t + pd.Timedelta(minutes=15)]
    if len(after) < 2 or not len(w): continue
    ent = after.o.iloc[0]; ref = t[t.t < e.t].c.iloc[-1] if (t.t < e.t).any() else w.o.iloc[0]
    rows.append(dict(y=e.day[:4], pos=bool(re.search(POS, e.title, re.I)) and not re.search(NEG, e.title, re.I),
        rvol=w.v.sum() / (v50 / 78 * 3), move15=w.c.iloc[-1] / ref - 1, best=after.h.max() / ent - 1, worst=after.l.min() / ent - 1, close=after.c.iloc[-1] / ent - 1,
        liq=(after.v * after.c).sum()))
R = pd.DataFrame(rows); print('events measured', len(R))
def res(z, tp, sl):
    out = np.where((z.worst <= -sl), -sl, np.where(z.best >= tp, tp, z.close)); return out - .004
for name, msk in [('all headlines', R.rvol >= 0), ('positive headline', R.pos), ('positive + volume >= 5x normal', R.pos & (R.rvol >= 5)),
                  ('positive + volume >= 20x normal', R.pos & (R.rvol >= 20)), ('positive + volume >= 20x + price up >= 5% in 15 min', R.pos & (R.rvol >= 20) & (R.move15 >= .05)),
                  ('positive + volume >= 50x + price up 5-30%', R.pos & (R.rvol >= 50) & R.move15.between(.05, .30)), ('any + volume >= 50x + up >= 5%', (R.rvol >= 50) & (R.move15 >= .05))]:
    for tp, sl in ((.10, .05), (.20, .10)):
        line = []
        for y in ('2023', '2024', '2025', '2026'):
            q = R[msk & (R.y == y) & (R.liq >= 2e5)]
            if len(q) < 8: line.append(f'{y}: n{len(q)}'); continue
            r = res(q, tp, sl); line.append(f'{y}: n{len(q)} hit{np.mean(r >= tp - .01)*100:.0f}% avg{r.mean()*100:+.1f}%')
        print(f'{name:52s} +{tp*100:.0f}/-{sl*100:.0f}: ' + ' | '.join(line), flush=True)
