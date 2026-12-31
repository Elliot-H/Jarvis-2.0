"""Model 1: at the target, keep holding with a tight trailing stop; floor = target price (gap-downs sell at the open). 20-day limit stays."""
import numpy as np
src = open('book.py').read().split("if __name__")[0]
ns = {}; exec(src, ns)
def exits2(p, tp, sl, tl=None, trail=None, TR=None, FL=0.0):
    ent = p[0, 0]; tgt = ent * (1 + tp); on = False; best = 0
    for k in range(20):
        o, h, l, c = p[k]
        if np.isnan(c): return max(k - 1, 0), (p[k - 1, 3] if k else ent)
        if not on:
            stop = ent * (1 - sl)
            if k and o <= stop: return k, o
            if l <= stop: return k, stop
            if (k and o >= tgt) or h >= tgt:
                if TR is None: return k, (o if k and o >= tgt else tgt)
                on = True; best = max(h, tgt); continue
        else:
            stop = max(best * (1 - TR), tgt * (1 - FL))
            if o <= stop: return k, o
            if l <= stop: return k, stop
            best = max(best, h)
    return 19, p[19, 3]
V = {'live (sell at target)': None, 'trail 2%': .02, 'trail 3%': .03, 'trail 5%': .05, 'trail 8%': .08}
for floor in (0.0, .02):
  for n, tr in V.items():
    ns['exits'] = (lambda p, tp, sl, tl=None, trail=None, TR=tr, FL=floor: exits2(p, tp, sl, tl, trail, TR, FL))
    ns['run'].__globals__['exits'] = ns['exits']
    out = [ns['run']('research_live15.pkl', y) for y in ('2024', '2025', '2026')]
    print(f"floor -{floor*100:.0f}% {n:22s}", ' | '.join(f"{r[0]:+.0f}% {r[2]:.0f}%right dd{r[1]:.0f}%" for r in out), f"| avg {np.mean([r[0] for r in out]):+.1f}%", flush=True)
  if floor == 0: print()
