"""Model 1 robustness: drop a random 20% of picks (no replacement), 30 runs per year, live rules."""
import book, numpy as np, pandas as pd, pickle
src = open('book.py').read()
src = src.replace("pk = pk[(pk.d >=", "pk = pk.sample(frac=DROPF, random_state=SEED) if DROPF < 1 else pk\n    pk = pk[(pk.d >=")
src = src.replace("def run(pkl, y,", "def run(pkl, y, DROPF=1.0, SEED=0,").split("if __name__")[0]
ns = {}; exec(src, ns)
for y in ('2024', '2025', '2026'):
    base = ns['run']('research_live15.pkl', y)
    R = [ns['run']('research_live15.pkl', y, DROPF=.8, SEED=s) for s in range(30)]
    g = np.array([r[0] for r in R]); h = np.array([r[2] for r in R]); dd = np.array([r[1] for r in R])
    print(f"{y} full: {base[0]:+.1f}%/yr, {base[2]:.1f}% right, worst drop {base[1]:.1f}% | drop 20% x30: median {np.median(g):+.1f}%, worst {g.min():+.1f}%, best {g.max():+.1f}%, losing runs {int((g<0).sum())}/30, right median {np.median(h):.1f}%, worst drop max {dd.max():.1f}%", flush=True)
