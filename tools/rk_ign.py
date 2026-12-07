# ROCKET on the COMPLETE premarket ignition scan (ig1: every stock, every day 2024-26; ignition = first premarket minute >= +10% over the
# prior close). Second-level replay where 1-sec trades exist (top 15 per day by premarket $ volume), minute-level otherwise.
# Entry delays 0/5/30/60 s after the ignition minute closes (+1% slippage); exits target/stop at the second, else 11:30 ET.
# Features only from data before the decision moment. Output rk_ign_X.pkl for the flag/stack/model tests.
import pandas as pd, numpy as np, json, gzip, subprocess, sys, os, pickle
sh = lambda p: subprocess.run(['git', '-C', '/tmp/er', 'show', f'FETCH_HEAD:{p}'], capture_output=True, check=True).stdout
ID = sys.argv[1] if len(sys.argv) > 1 else 'ig1'
cache = f'{ID}_raw.pkl'
if os.path.exists(cache): G = pickle.load(open(cache, 'rb'))
else:
    m = json.loads(sh(f'elis/daily/full-{ID}.json')); G = {}
    for k, n in enumerate(m['chunks']): G.update(json.loads(gzip.decompress(b''.join(sh(f'elis/daily/full-{ID}-c{k}.part{i}') for i in range(n)))))
    pickle.dump(G, open(cache, 'wb'), protocol=5)
print('ignitions', len(G), flush=True)
UU = pd.read_pickle('rk_U.pkl')[['s', 'd', 'range20', 'logdv']].sort_values(['s', 'd'])
UU[['r20', 'ldv']] = UU.groupby('s')[['range20', 'logdv']].shift(1); INFO = {(s, d): (r, l) for s, d, r, l in zip(UU.s, UU.d, UU.r20, UU.ldv)}; del UU
N = pd.concat([pd.read_pickle('news.pkl')[['s', 't']], pd.read_pickle('an2_news.pkl')[['s', 't']]]); N['u'] = pd.to_datetime(N.t, utc=True).astype('int64') // 10**9
NT = {s: np.sort(g.u.values) for s, g in N.groupby('s')}; del N
TG = (0.1, 0.2, 0.3, 0.5, 1.0); ST = (0.05, 0.1, 0.15, 0.25, 9)
def exits(path, e, prefix, ex):
    """path: array [t, h, l, c] in time order after entry; first touch of target or stop (stop first if same bar), else last close"""
    for tg in TG:
        for st in ST:
            at = np.where(path[:, 1] >= e * (1 + tg))[0]; as_ = np.where(path[:, 2] <= e * (1 - st))[0]
            a_t = at[0] if len(at) else 10**9; a_s = as_[0] if len(as_) else 10**9
            ex[f'{prefix}{int(tg*100)}_{int(st*100)}'] = tg if a_t < a_s else (-st if a_s < 10**9 else path[-1, 3] / e - 1)
rows = []
for key, v in G.items():
    s, d = key.split('|'); pc = v['pc']; ign = v['ign']; mb = np.array(v['m'], float)
    if not len(mb) or pc <= 0: continue
    t_ign = ign // 60000                                   # minute index right after the ignition minute
    pre = mb[mb[:, 0] < t_ign]; post = mb[mb[:, 0] >= t_ign]
    if len(pre) < 1 or len(post) < 2: continue
    r20, ldv = INFO.get((s, d), (np.nan, np.nan)); v50 = np.expm1(ldv) / pc if ldv == ldv else np.nan
    ex = dict(s=s, d=d, y=d[:4])
    # minute-level replay: buy the next minute's open
    e_m = post[0, 1] * 1.01; ex['peak_m'] = post[:, 2].max() / e_m - 1
    exits(post[:, [0, 2, 3, 4]], e_m, 'm', ex)
    # second-level replay (if trades were pulled): rescale raw trade prices to the split-adjusted minute scale
    sb = np.array(v['s'], float)
    if len(sb) > 20:
        ref_raw = sb[sb[:, 0] < 0][-1, 4] if (sb[:, 0] < 0).any() else sb[0, 1]
        scale = pre[-1, 4] / ref_raw if ref_raw > 0 else np.nan
        if scale == scale and 0.001 < scale < 1000:
            sb[:, 1:5] *= scale
            before = sb[sb[:, 0] < 0]
            ex['s_n60'] = len(before); ex['s_v60'] = before[:, 5].sum(); ex['s_ret60'] = (before[-1, 4] / before[0, 1] - 1) if len(before) else 0
            ex['s_maxv'] = before[:, 5].max() if len(before) else 0; ex['s_tr60'] = before[:, 6].sum()
            for dl in (0, 5, 30, 60):
                aft = sb[sb[:, 0] >= dl]
                if len(aft) < 3: continue
                e = aft[0, 1] * 1.01
                late = post[post[:, 0] >= t_ign + 46]   # after the 45-min second window: minute bars to 11:30
                path = np.vstack([aft[:, [0, 2, 3, 4]], late[:, [0, 2, 3, 4]]]) if len(late) else aft[:, [0, 2, 3, 4]]
                ex[f'peak_s{dl}'] = path[:, 1].max() / e - 1; ex[f'chase_s{dl}'] = e / (pre[-1, 4] * 1.01) - 1
                exits(path, e, f's{dl}_', ex)
    pv = pre[:, 5].sum(); last5 = pre[pre[:, 0] >= t_ign - 5]; lm = int(round((t_ign % 1440)))
    ut = ign // 1000; nt = NT.get(s, np.array([])); k = np.searchsorted(nt, ut)
    ex.update(etmin=None, cut=pre[-1, 4] / pc - 1, jump=pre[-1, 4] / (last5[0, 1] if len(last5) else pre[0, 1]) - 1, nbars=len(pre),
              vol=pv / v50 if v50 == v50 and v50 > 0 else np.nan, dv=np.log1p(pv * pre[-1, 4]), trades=pre[:, 6].sum(), tr5=last5[:, 6].sum(),
              v5=last5[:, 5].sum() / max(pv, 1), px=pc, r20=r20, ldv=ldv, utcmin=lm,
              news_min=(ut - nt[k - 1]) / 60 if k else 1e5, news16=int(k - np.searchsorted(nt, ut - 16 * 3600)), news7d=int(k - np.searchsorted(nt, ut - 7 * 86400)))
    rows.append(ex)
X = pd.DataFrame(rows); X.to_pickle(f'rk_ign_X_{ID}.pkl')
print('rows', len(X), 'with second data', X.peak_s0.notna().sum() if 'peak_s0' in X else 0)
for y, z in X.groupby('y'):
    print(y, f'ignitions {len(z)} ({len(z)/12:.0f}/mo) | +50% after buying next minute {np.mean(z.peak_m >= .5)*100:.1f}% | 2x {np.mean(z.peak_m >= 1)*100:.1f}%')
if 'peak_s0' in X:
    z = X[X.peak_s0.notna()]
    for dl in (0, 5, 30, 60):
        c = f'peak_s{dl}'
        if c in z: print(f'speed: buy {dl:2d}s after -> median upside left {z[c].median()*100:.0f}%  | +50% {np.mean(z[c] >= .5)*100:.1f}% | already paid up {z[f"chase_s{dl}"].median()*100:+.1f}% vs the ignition price')
