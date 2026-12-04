# Rocket sizing tests (Owner request 2026-12-04): fixed 1/4, confidence, skim-and-park, brake, combined.
import pandas as pd, numpy as np, sys
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
SETS = {'V3': ['rocket_v3f_picks.pkl'], 'V3B': ['rocket_v3fb_picks.pkl']}
idx = {}
import json as _j, gzip as _gz, subprocess as _sp, os as _os
_sh = lambda p: _sp.run(['git', '-C', '/home/claude/jarvis-2.0', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
_m = _j.loads(_sh('elis/daily/full-sp1.json')); RS = []
for _k, _n in enumerate(_m['chunks']):
    for _s, _r in _j.loads(_gz.decompress(b''.join(_sh(f'elis/daily/full-sp1-c{_k}.part{_i}') for _i in range(_n)))).items():
        for _x in _r:
            if _x[0] and _x[1] and _x[2] and _x[1] > _x[2]: RS.append((_s, pd.Timestamp(_x[0])))
RS = pd.DataFrame(RS, columns=['s', 'k']).sort_values('k')
def load(files):
    R = pd.concat([pd.read_pickle(f) for f in files]); R = R.rename(columns={'score': 'r2'}) if 'score' in R else R
    NOSPLIT = int(_os.environ.get('NOSPLIT', '0'))
    if NOSPLIT:
        L_ = R[['s', 'd']].copy(); L_['dt'] = pd.to_datetime(L_.d); L_['_i'] = range(len(L_))
        M_ = pd.merge_asof(L_.sort_values('dt'), RS, left_on='dt', right_on='k', by='s', direction='backward').sort_values('_i')
        R = R[~((L_.dt.values - M_.k.values) <= np.timedelta64(NOSPLIT, 'D'))]
    MINP = float(_os.environ.get('MINP', '0')); R = R[R.c >= MINP]
    Q = _os.environ.get('CONF', '')
    if Q: R = R.query(Q)
    R['rk'] = R.groupby('d').cumcount(); return R[R.rk == 0].sort_values('d')
def path(s, d, n):
    if s not in idx: idx[s] = F[F.s == s][['d', 'o', 'h', 'l', 'c']].reset_index(drop=True)
    x = idx[s]; i = x.d.searchsorted(d, side='right'); return x.iloc[i:i + n]
def exit_(p, tp, sl):
    e = p.o.iloc[0]
    for k, (d, o, h, l, c) in enumerate(p[['d', 'o', 'h', 'l', 'c']].itertuples(index=False)):
        if k and o <= e * (1 - sl): return d, o / e - 1, k, False
        if k and o >= e * (1 + tp): return d, o / e - 1, k, True
        if l <= e * (1 - sl): return d, -sl, k, False
        if h >= e * (1 + tp): return d, tp, k, True
    return p.d.iloc[-1], p.c.iloc[-1] / e - 1, len(p) - 1, False
TH = {}
def run(T, y, tp, rule, thr, thr_hi, sl=.30, N=60, start=3000.):
    t = T[(T.d.str[:4] == y) & (T.r2 >= T.thr)]
    trades = []
    for r in t.itertuples():
        p = path(r.s, r.d, N)
        if len(p) < 2: continue
        xd, ret, k, hit = exit_(p, tp, sl); trades.append((p.d.iloc[0], xd, r.s, ret - .004, k, hit, r.r2))
    last = {}; cash = start; parked = 0.; base = start; pos = []; peak = start; mdd = 0; streak = 0; half = False; done = []
    days = sorted(set([a for a, *_ in trades] + [b for _, b, *_ in trades]))
    for d in days:
        for q in [q for q in pos if q['x'] <= d]:
            cash += q['amt'] * (1 + q['ret']); pos.remove(q); done.append(q)
            if q['hit']: streak = 0; half = False
            else:
                streak += 1
                if streak >= 2: half = True
        eq = cash + sum(q['amt'] for q in pos)
        if rule in ('skim', 'combo') and eq >= base * 1.8:
            g_ = (eq - base) / 2; take = min(g_, cash); cash -= take; parked += take; eq -= take; base = eq; peak = eq
        peak = max(peak, eq); mdd = max(mdd, 1 - eq / peak)
        if rule in ('brake', 'combo') and eq < peak * .85: half = True
        for (ed, xd, s, ret, k, hit, sc) in [z for z in trades if z[0] == d]:
            if any(q['s'] == s for q in pos): continue
            if _os.environ.get('ONCE') and last.get(s, '0000') > str(pd.Timestamp(ed) - pd.Timedelta(days=90))[:10]: continue
            last[s] = ed
            f = .25
            if rule in ('conf', 'combo'): f = 1 / 3 if sc >= TH.get(ed, 9) else 1 / 8
            if rule in ('brake', 'combo') and half: f /= 2
            amt = min(f * eq, cash)
            if amt < 50: continue
            cash -= amt; pos.append(dict(s=s, amt=amt, ret=ret, x=xd, hit=hit, k=k))
    for q in pos: cash += q['amt'] * (1 + q['ret']); done.append(q)
    end = cash + parked; a = np.array([q['ret'] for q in done]); h = np.array([bool(q['hit']) for q in done], dtype=bool)
    return dict(n=len(done), acc=h.mean() * 100 if len(h) else 0, win=a[h].mean() * 100 if h.any() else 0, miss=a[~h].mean() * 100 if (~h).any() else 0,
                days=np.mean([q['k'] for q in done if q['hit']]) if h.any() else 0, ret=(end / start - 1) * 100, dd=mdd * 100, parked=parked)
VARS = [('baseline', '', ''), ('floor held', 'floorhold >= 1', ''), ('volume accelerating', 'vacc > 0', ''), ('floor held + volume up', 'floorhold >= 1 and vacc > 0', ''),
        ('breakouts + volume up', 'brk20 > 0.1 and vacc > 0', ''), ('one entry per stock', '', '1'), ('floor+volume, one entry', 'floorhold >= 1 and vacc > 0', '1'), ('no dilution news 20d', 'n_dilute20 == 0', ''),
        ('floor+volume, no dilution, one entry', 'floorhold >= 1 and vacc > 0 and n_dilute20 == 0', '1')]
for vname, conf, once in VARS:
    _os.environ['CONF'] = conf; _os.environ['ONCE'] = once
    print(f'\n##### {vname}', flush=True)
    for name, files in [(k, v) for k, v in SETS.items() if k in sys.argv[1:]]:
        T = load(files); per = T.groupby(T.d.str[:4]).size()
        # causal cut-offs: from the previous 250 trading days' top scores only (about 24 setups a year; strongest third)
        T = T.reset_index(drop=True); T['thr'] = T.r2.shift(1).rolling(250, min_periods=120).quantile(1 - 24 / 250); T['hi'] = T.r2.shift(1).rolling(250, min_periods=120).quantile(1 - 8 / 250)
        thr, thr_hi = T.thr.median(), T.hi.median()
        print(f'\n=== model set {name}: score cut {thr:.3f} (about 24 setups/yr), strongest third >= {thr_hi:.3f}', flush=True)
        for tp in (1.0, 2.0):
            for rule in ('fixed', 'conf', 'skim', 'brake', 'combo'):
                rows = []
                for y in ('2023', '2024', '2025', '2026'):
                    if y not in per.index: continue
                    z = run(T, y, tp, rule, thr, thr_hi); rows.append(f"{y}: {z['ret']:+.0f}% dd{z['dd']:.0f}% acc{z['acc']:.0f}% n{z['n']} win{z['win']:+.0f}% miss{z['miss']:+.0f}% {z['days']:.0f}d")
                print(f'target +{tp*100:.0f}% {rule:6s} | ' + ' | '.join(rows), flush=True)
    