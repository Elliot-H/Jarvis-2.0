exec(open('rk_robust.py').read())
U4 = pd.read_pickle('rk_U4.pkl')[['s', 'd', 'g_med20', 'g_run_ex', 'g_runfrac']]
import json; sic = json.load(open('sic2.json')); U4['g'] = U4.s.map(sic).fillna('xx')
U4['grank'] = U4.groupby('d').g_med20.rank(pct=True)
T = {(s, d): (gr, gx) for s, d, gr, gx in zip(U4.s, U4.d, U4.grank, U4.g_run_ex)}; del U4
def loader(filt):
    def f(sd, ty):
        Z = pd.read_pickle(f'rk_gbm_big3_{sd}_{ty}.pkl').sort_values(['d', 'sc'], ascending=[True, False])
        if filt: Z = Z[[filt(T.get((s, d), (np.nan, np.nan))) for s, d in zip(Z.s, Z.d)]]
        return Z
    return f
for nm, fl in (('all alerts', None), ('hot theme (group 20d return top 20%)', lambda x: x[0] >= .8), ('runners in group >= 2', lambda x: x[1] >= 2)):
    for ex_nm, ex in (('ATR5 trail', exit_atr), ('tp100 sl25 10d', exit_tp(1.0, .25, 10))):
        report(f'{nm} | {ex_nm}', loader(fl), ex)
