import sys
exec(open('rk_robust.py').read())
sets = tuple(int(x) for x in sys.argv[1].split(','))
ld = lambda sd, ty: pd.read_pickle(f'rk_gbm13_x2_10_{sd}_{ty}.pkl').sort_values(['d', 'sc'], ascending=[True, False])
for ex_nm, ex in (('ATR5 trail', exit_atr), ('tp100 sl25 10d', exit_tp(1.0, .25, 10)), ('tp100 sl30 10d', exit_tp(1.0, .3, 10)), ('tp50 sl20 10d', exit_tp(.5, .2, 10)), ('tp100 sl25 20d', exit_tp(1.0, .25, 20))):
    for pm, fr, mo in ((2, .25, 4), (6, 1/12, 12)):
        report(f'x2in10d model | {ex_nm} | {pm}/mo', ld, ex, pm, fr, mo, sets)
