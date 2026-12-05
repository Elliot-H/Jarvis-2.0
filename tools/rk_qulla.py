# Rocket v3: systemized versions of what successful big-winner traders publish (web research 2026-12-05):
#  A) Momentum breakout (Kullamagi/Qullamaggie): stock already up big (top few % over 1-3 months), tight consolidation near the high,
#     surfing the 10/20-day averages; buy the breakout above the consolidation high; stop at the breakout day's low; trail with the
#     10- or 20-day average; risk a small fixed % of the account per trade so many small losses pay for few huge winners.
#  B) Episodic pivot: gap up >= 10% on huge volume (catalyst), strong close; stop at that day's low; trail with the 20-day average.
# Data: rk_PX.pkl (daily OHLC), rk_U.pkl features (universe: >= $1, >= $300k/day, >= 20% of all-time high, no reverse split in a year).
import pandas as pd, numpy as np, sys
PX = pd.read_pickle('rk_PX.pkl').sort_values(['s', 'd']).reset_index(drop=True)
g = PX.groupby('s')
PX['ma10'] = g.c.transform(lambda z: z.rolling(10).mean()); PX['ma20'] = g.c.transform(lambda z: z.rolling(20).mean())
PX['hi10p'] = g.h.transform(lambda z: z.shift(1).rolling(10).max()); PX['lo10p'] = g.l.transform(lambda z: z.shift(1).rolling(10).min())
PX['pc'] = g.c.shift(1)
U = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20', 'ret20', 'ret60', 'vsurge', 'logdv', 'hi60', 'n_all5', 'offath']]
X = PX.merge(U, on=['s', 'd'], how='inner'); X['y'] = X.d.str[:4]
X = X[X.y >= '2023']
idx = {s: (x.d.values, x[['o', 'h', 'l', 'c', 'ma10', 'ma20']].values) for s, x in PX.groupby('s')}
td = np.array(sorted(PX.d.unique()))

def trade(s, d_sig, entry, stop0, trail, N=120):
    # entry happens on day d_sig+1 at 'entry' (a buy-stop above the level, or the open if it gaps over); initial stop stop0;
    # from day 2 on: exit at the next open when the close is below the trailing average (ma10/ma20); stop0 always active.
    D, A = idx[s]; i = np.searchsorted(D, d_sig, side='right'); P = A[i:i + N]
    if len(P) < 2: return None
    o, h, l, c = P[0, :4]
    if trail == 'ep':  # episodic pivot: bought at the signal day's close already
        e = entry; k0 = 0
    else:
        if h < entry: return None          # no breakout on the next day -> no trade
        e = max(o, entry); k0 = 0
        if l <= stop0: return (stop0 / e - 1, 0, e, stop0)   # stopped the same day (assume the worst)
    col = 4 if trail in ('ma10',) else 5
    for k in range(1 if trail != 'ep' else 0, len(P)):
        o, h, l, c, m10, m20 = P[k]
        if o <= stop0: return (o / e - 1, k, e, stop0)
        if l <= stop0: return (stop0 / e - 1, k, e, stop0)
        ma = P[k, col]
        if k >= 2 and np.isfinite(ma) and c < ma:
            nx = P[k + 1, 0] if k + 1 < len(P) else c
            return (nx / e - 1, k + 1, e, stop0)
    return (P[-1, 3] / e - 1, len(P), e, stop0)

def setups(kind):
    if kind == 'BO':
        # leaders: top 3% by 60-day return that day, ADR >= 4%, $vol >= $1M; tight: 10-day range <= 1.5x ADR... near the high, above ma10 & ma20
        X['r60rank'] = X.groupby('d').ret60.rank(pct=True)
        rng10 = (X.hi10p - X.lo10p) / X.c
        m = (X.r60rank >= .97) & (X.range20 >= .04) & (X.logdv >= np.log1p(1e6)) & (rng10 <= 3 * X.range20) & (X.c >= .9 * X.hi10p) & (X.c > X.ma10) & (X.ma10 > X.ma20)
        S = X[m][['s', 'd', 'y', 'hi10p', 'l', 'c', 'range20']].copy()
        S['entry'] = S.hi10p * 1.001; S['stop'] = S.entry * (1 - S.range20.clip(.03, .15))   # stop about one ADR under the breakout level
        return S
    if kind == 'EP':
        gap = X.o / X.pc - 1
        m = (gap >= .10) & (X.vsurge >= 3) & (X.c >= X.o) & ((X.c - X.l) / (X.h - X.l + 1e-9) >= .5) & (X.logdv >= np.log1p(5e5))
        S = X[m][['s', 'd', 'y', 'c', 'l', 'n_all5', 'range20']].copy(); S['entry'] = S.c; S['stop'] = S.l
        return S

def book(S, risk, trail, cost=.02, cap=.25, maxpos=10):
    eq = 1.; peak = 1.; mdd = 0; openq = []; rets = []; wins = 0
    for r in S.sort_values('d').itertuples():
        openq = [x for x in openq if x[0] > r.d]
        if len(openq) >= maxpos or any(x[1] == r.s for x in openq): continue
        t = trade(r.s, r.d, r.entry, r.stop, trail)
        if t is None: continue
        ret, k, e, st = t; riskpct = max(1e-3, (e - st) / e)
        size = min(cap, risk / riskpct)
        xd = td[min(np.searchsorted(td, r.d) + 1 + k, len(td) - 1)]; openq.append((xd, r.s))
        eq *= 1 + size * (ret - cost); rets.append(ret); peak = max(peak, eq); mdd = max(mdd, 1 - eq / peak)
    a = np.array(rets)
    if not len(a): return 'no trades'
    return f'n{len(a)} win {np.mean(a>0)*100:.0f}% avg {np.mean(a)*100:+.1f}% +100%:{int((a>=1).sum())} +200%:{int((a>=2).sum())} book {(eq-1)*100:+.0f}% dd {mdd*100:.0f}%'

for kind in ('BO', 'EP'):
    S = setups(kind); print(f'== {kind}: {len(S)} setups 2023-26', flush=True)
    for trail in (('ma10', 'ma20') if kind == 'BO' else ('ep',)):
        for risk in (.005, .01):
            for cost in (.01, .03):
                print(f'  trail {trail} risk {risk*100:.1f}%/trade cost {int(cost*100)}%: ' + ' | '.join(f'{y}: {book(S[S.y == y], risk, trail, cost)}' for y in ('2023', '2024', '2025', '2026')), flush=True)
