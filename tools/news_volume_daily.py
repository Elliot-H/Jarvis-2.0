import pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['rv'] = F.v / g['v'].transform(lambda x: x.rolling(50, min_periods=20).mean().shift(1)); F['r1'] = g['c'].pct_change()
E = pd.read_pickle('news_meaning.pkl')[['s', 'd', 'dir', 'y', 'o1', 'c5', 'c20', 'h20', 'l20']]
E = E.merge(F[['s', 'd', 'rv', 'r1']], on=['s', 'd'], how='left')
for name, m in [('positive news', E.dir == 1), ('positive + day volume >= 5x', (E.dir == 1) & (E.rv >= 5)), ('positive + volume >= 5x + day up 10-50%', (E.dir == 1) & (E.rv >= 5) & E.r1.between(.1, .5)),
                ('any news + volume >= 10x + day up 10-50%', (E.rv >= 10) & E.r1.between(.1, .5)), ('positive + volume >= 10x + day up >= 20%', (E.dir == 1) & (E.rv >= 10) & (E.r1 >= .2))]:
    line = []
    for y in ('2022', '2023', '2024', '2025', '2026'):
        q = E[m & (E.y == y)].dropna(subset=['o1', 'c20'])
        if len(q) < 10: line.append(f'{y}: n{len(q)}'); continue
        r20 = q.c20 / q.o1 - 1; tp = (q.h20 / q.o1 - 1 >= .30); st = (q.l20 / q.o1 - 1 <= -.20)
        line.append(f'{y}: n{len(q)} next-open->20d {r20.mean()*100:+.1f}% (median {r20.median()*100:+.1f}%) touched+30% {tp.mean()*100:.0f}% touched-20% {st.mean()*100:.0f}%')
    print(f'{name:44s}', ' | '.join(line), flush=True)
