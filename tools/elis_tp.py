import book_tp as B
for pkl in ('research_big15.pkl', 'research_big15b.pkl'):
    for tp in ([.75, .03, .12], [.75, .04, .12], [.75, .05, .12], [.9, .03, .12], [.9, .04, .15], [1.0, .04, .15], [1.2, .05, .2]):
        B.TP[:] = tp; row = []
        for y in ('2024', '2025', '2026'):
            r = B.run(pkl, y); row.append(f'{y}: {r[0]:+.1f}% dd {r[1]:.0f}% acc {r[2]:.0f}% n{r[3]}')
        print(pkl[-10:], tp, ' | '.join(row), flush=True)
