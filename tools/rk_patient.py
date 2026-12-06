# "Patient Rocket" (Owner 2026-12-05 23:17): only the very best setups, hold for the 2x/3x. Strict causal score gate (the alert must be
# in the top X% of all earlier alerts), at most 1 new position a month, small fixed size, wide stop or none, long hold.
exec(open('rk_robust.py').read())
def ld_gate(q):
    def f(sd, ty):
        Z = pd.concat([pd.read_pickle(f'rk_gbm_big3_{sd}_{y}.pkl') for y in ('2024', '2025', '2026')]).sort_values(['d', 'sc'], ascending=[True, False])
        thr = Z.sc.expanding(100).quantile(q).shift(1); Z = Z[Z.sc >= thr]
        return Z[Z.d.str[:4] == ty]
    return f
def exit_hold(tp, sl, N):
    def f(s, d):
        D, A = idx[s]; i = np.searchsorted(D, d, side='right'); P = A[i:i + N]
        if len(P) < 2: return np.nan, 0
        e = P[0, 0]
        for k, (o, h, l, c) in enumerate(P):
            if sl and k and o <= e * (1 - sl): return o / e - 1, k
            if k and o >= e * (1 + tp): return o / e - 1, k
            if sl and l <= e * (1 - sl): return -sl, k
            if h >= e * (1 + tp): return tp, k
        return P[-1, 3] / e - 1, len(P)
    return f
for q in (.5, .8, .9, .95):
    for tp, sl, N in ((1.0, .5, 120), (2.0, .5, 120), (1.0, 0, 120), (2.0, 0, 250), (1.0, .35, 60)):
        for pm, fr, mo in ((1, .10, 6), (2, .10, 8)):
            report(f'top {int((1-q)*100)}% of past alerts | sell +{int(tp*100)}% stop {int(sl*100) if sl else "none"} hold {N}d | {pm}/mo at {int(fr*100)}%', ld_gate(q), exit_hold(tp, sl, N), pm, fr, mo)
