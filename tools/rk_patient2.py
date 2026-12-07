import sys
exec(open('rk_patient.py').read().split("for q in (")[0])
pre = sys.argv[1]; sets = [int(x) for x in sys.argv[2].split(',')]
def ld_gate2(q):
    def f(sd, ty):
        Z = pd.concat([pd.read_pickle(f'{pre}_{sd}_{y}.pkl') for y in ('2024', '2025', '2026')]).sort_values(['d', 'sc'], ascending=[True, False])
        thr = Z.sc.expanding(100).quantile(q).shift(1); Z = Z[Z.sc >= thr]
        return Z[Z.d.str[:4] == ty]
    return f
ex = exit_hold(2.0, 0, 250)
for q in (.5, .8, .9):
    for sd in sets:
        for sh in (0, 10, 20):
            row = []
            for ty in ('2024','2025','2026'):
                Z = ld_gate2(q)(sd, ty); per={}; last={}; openq=[]; R=[]
                for s_, d in zip(Z.s, Z.d):
                    m = (pd.Timestamp(d) - pd.Timedelta(days=sh)).strftime('%Y-%m')
                    if per.get(m,0)>=2: continue
                    if s_ in last and (pd.Timestamp(d)-pd.Timestamp(last[s_])).days<30: continue
                    openq=[x for x in openq if x>d]
                    if len(openq)>=8: continue
                    D, A = idx[s_]; i = np.searchsorted(D, d, side='right'); P = A[i:i+250]
                    if len(P) < 2: continue
                    mx = P[:,1].max() / P[0,0]; r, k = ex(s_, d)
                    per[m]=per.get(m,0)+1; last[s_]=d; openq.append(td[min(np.searchsorted(td,d)+1+k,len(td)-1)]); R.append((mx, r))
                mx = np.array([x[0] for x in R]); r = np.array([x[1] for x in R]); eq = 1.
                for v in r: eq *= 1 + .1 * (v - .04)
                row.append(f'{ty}: n{len(R)} 2x {np.mean(mx>=2)*100:.0f}% 3x {np.mean(mx>=3)*100:.0f}% avg {r.mean()*100:+.0f}% book {(eq-1)*100:+.0f}%')
            print(f'{pre} top{int((1-q)*100)}% set{sd} offset{sh}: ' + ' | '.join(row), flush=True)
