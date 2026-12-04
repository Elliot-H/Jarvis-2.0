import pandas as pd, numpy as np
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['r1'] = g['c'].pct_change()
E = pd.read_pickle('rockets_60_2x.pkl'); E = E[(E.d >= '2023-01-01') & (E.c >= 1) & (E.mult < 30)].sort_values('mult', ascending=False)
N = pd.read_pickle('news.pkl'); N = N[N.ntick <= 2]
out = []
for e in E.head(45).itertuples():
    x = F[F.s == e.s].reset_index(drop=True); i = x.d.searchsorted(e.d); w = x.iloc[i:i + 60]
    j = w.r1.idxmax(); jd = x.d[j]; jr = x.r1[j]; pre = x.iloc[max(0, j - 10):j]
    vol_lead = (pre.v.tail(3).mean() / x.v.iloc[max(0, j - 60):j - 10].mean()) if j > 15 else np.nan
    t0 = pd.Timestamp(x.d[max(0, j - 10)]).tz_localize('America/New_York'); t1 = pd.Timestamp(jd).tz_localize('America/New_York') + pd.Timedelta(days=2)
    h = N[(N.s == e.s) & (N.t >= t0) & (N.t <= t1)].sort_values('t')
    out.append(f"\n## {e.s} setup {e.d} x{e.mult:.1f} | biggest day {jd} {jr*100:+.0f}% | vol 3d before jump vs normal {vol_lead:.1f}x | price 10d before jump {pre.c.iloc[0] if len(pre) else np.nan:.2f}->{pre.c.iloc[-1] if len(pre) else np.nan:.2f}")
    for r in h.head(10).itertuples(): out.append(f"  {r.t:%m-%d %H:%M} [{(r.pub or '')[:10]}] {r.title[:110]}")
open('rocket_read.txt', 'w').write('\n'.join(out)); print('ok', len(out))
