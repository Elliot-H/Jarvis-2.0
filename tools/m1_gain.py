"""Higher gains at same accuracy: vary Model 1 target size and buy size (live rules otherwise)."""
import numpy as np
src = open('book.py').read().split("if __name__")[0]
src = src.replace("def run(pkl, y,", "def run(pkl, y, TM=.75, TLO=.03, THI=.12,").replace("np.clip(.75 * r.vol20, .03, .12)", "np.clip(TM * r.vol20, TLO, THI)")
ns = {}; exec(src, ns)
V = {'live (1/7 buys)': {}, 'target x1.0': dict(TM=1.0), 'target x1.25': dict(TM=1.25), 'cap 15%': dict(THI=.15), 'x1.0 cap 15%': dict(TM=1.0, THI=.15),
     '1/6 buys': dict(size=1/6), '1/5 buys': dict(size=1/5), '1/5 + x1.0': dict(size=1/5, TM=1.0)}
for n, kw in V.items():
    out = [ns['run']('research_live15.pkl', y, **kw) for y in ('2024', '2025', '2026')]
    print(f"{n:16s}", ' | '.join(f"{r[0]:+.0f}% {r[2]:.0f}%right dd{r[1]:.0f}%" for r in out), f"| avg {np.mean([r[0] for r in out]):+.0f}%", flush=True)
