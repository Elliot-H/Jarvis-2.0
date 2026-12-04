# "See the news first": buy 5 minutes after a catalyst headline (premarket allowed), using Alpaca 5-minute bars (ai1).
import json, gzip, subprocess, pandas as pd, numpy as np, re
sh = lambda p: subprocess.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
m = json.loads(sh('elis/daily/full-ai1.json')); B = {}
for k, n in enumerate(m['chunks']): B.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-ai1-c{k}.part{i}') for i in range(n)))))
E = pd.read_pickle('catalyst_events.pkl'); print('events', len(E), 'with bars', sum(f'{s}|{d}' in B for s, d in zip(E.s, E.day)))
cats = {'FDA/clinical': r'\bFDA\b|approv|clinical|trial|phase [123]', 'merger/buyout': r'acquir|merger|buyout|takeover|definitive agreement', 'contract/order': r'contract|award|purchase order', 'partnership': r'partner|collaborat', 'squeeze': r'squeeze'}
rows = []
for e in E.itertuples():
    bars = B.get(f'{e.s}|{e.day}')
    if not bars: continue
    t = pd.DataFrame(bars, columns=['t', 'o', 'h', 'l', 'c', 'v']); t['t'] = pd.to_datetime(t.t, utc=True).dt.tz_convert('America/New_York')
    prev = t[t.t < e.t]; after = t[t.t >= e.t + pd.Timedelta(minutes=5)]
    if len(after) < 2 or after.v.iloc[0] <= 0: continue
    ref = prev.c.iloc[-1] if len(prev) else after.o.iloc[0]; ent = after.o.iloc[0]
    rows.append(dict(s=e.s, day=e.day, y=e.day[:4], hm=e.t.hour * 60 + e.t.minute, cat=next((c for c, p in cats.items() if re.search(p, e.title, re.I)), 'other'),
        jump_before=ent / ref - 1, best=after.h.max() / ent - 1, worst=after.l.min() / ent - 1, close=after.c.iloc[-1] / ent - 1,
        best30=after.iloc[:7].h.max() / ent - 1, liq=(after.v * after.c).sum()))
R = pd.DataFrame(rows); R.to_pickle('intraday_news.pkl'); print('measured', len(R))
for (tp, sl) in ((.10, .05), (.20, .10), (.05, .05)):
    def res(z):
        out = np.where(z.best >= tp, tp, np.where(z.worst <= -sl, -sl, z.close))  # pessimistic: if both, assume... target only if worst not hit first is unknown -> count as stop when both
        both = (z.best >= tp) & (z.worst <= -sl); out = np.where(both, -sl, out); return out - .004
    print(f'\nexit +{tp*100:.0f}% / -{sl*100:.0f}% / same-day close (both touched = counted as stop):')
    for c in list(cats) + ['other', 'ALL']:
        z = R if c == 'ALL' else R[R.cat == c]
        line = []
        for y in ('2023', '2024', '2025', '2026'):
            q = z[(z.y == y) & (z.liq >= 2e5)]
            if len(q) < 10: line.append(f'{y}: n{len(q)}'); continue
            r = res(q); line.append(f'{y}: n{len(q)} hit{np.mean(r >= tp - .01)*100:.0f}% avg{r.mean()*100:+.1f}%')
        print(f'  {c:14s}', ' | '.join(line))
print('\nPremarket (before 9:30) vs regular-hours headlines, all categories, +10%/-5%:')
for lab, msk in (('premarket', R.hm < 570), ('regular hours', R.hm >= 570)):
    q = R[msk & (R.liq >= 2e5)]; r = np.where((q.best >= .1) & ~(q.worst <= -.05), .1, np.where(q.worst <= -.05, -.05, q.close)) - .004
    print(f'  {lab}: n{len(q)} hit{np.mean(r >= .09)*100:.0f}% avg{r.mean()*100:+.2f}%  avg move already done before entry {q.jump_before.mean()*100:+.1f}%')
