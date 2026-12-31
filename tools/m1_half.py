import numpy as np
exec(open('m1_trail_after.py').read().split("V = {")[0])
def half(p, tp, sl, tl=None, trail=None, TR=.03):
    k1, x1 = exits2(p, tp, sl)
    ent = p[0, 0]
    if x1 < ent * (1 + tp) * 0.999: return k1, x1
    k2, x2 = exits2(p, tp, sl, TR=TR)
    return k2, 0.5 * x1 + 0.5 * x2
for tr in (.02, .03, .05):
    ns['run'].__globals__['exits'] = (lambda p, tp, sl, tl=None, trail=None, TR=tr: half(p, tp, sl, TR=TR))
    out = [ns['run']('research_live15.pkl', y) for y in ('2024', '2025', '2026')]
    print(f"half at target, half trail {tr*100:.0f}%", ' | '.join(f"{r[0]:+.0f}% {r[2]:.0f}%right dd{r[1]:.0f}%" for r in out), f"| avg {np.mean([r[0] for r in out]):+.1f}%", flush=True)
