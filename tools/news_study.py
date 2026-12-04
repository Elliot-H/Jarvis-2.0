import pandas as pd, numpy as np, re
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['pc'] = g['c'].shift(1); F['dv50'] = (F.c * F.v).groupby(F.s).transform(lambda x: x.rolling(50, min_periods=20).mean().shift(1))
F['gap'] = F.o / F.pc - 1; F['oc'] = F.c / F.o - 1; F['cc'] = F.c / F.pc - 1
hn = g['h'].shift(-1)
for H in (5, 20, 60): F[f'hi{H}'] = hn.groupby(F.s).transform(lambda x: x[::-1].rolling(H, min_periods=1).max()[::-1])
F['c5'] = g['c'].shift(-5); F['c20'] = g['c'].shift(-20)
U = F[(F.pc >= 1) & (F.dv50 >= 5e5)].copy(); print('universe rows', len(U), flush=True)
N = pd.read_pickle('news.pkl')
# news window for trading day d: from 16:00 on the previous calendar day ... 9:30 on d (pre-open); weekends roll forward
N['d'] = (N.t + pd.Timedelta(hours=8, minutes=30)).dt.strftime('%Y-%m-%d')   # 16:00 -> next day 00:30; 9:29 -> 17:59 same day
N['pre'] = True
cats = {'fda/clinical': r'\bFDA\b|approv|clinical|trial|phase [123]|breakthrough|orphan', 'merger/buyout': r'acquir|merger|buyout|takeover|to be acquired|definitive agreement',
        'contract/order': r'contract|award|purchase order|\border\b', 'partnership': r'partner|collaborat|agreement|deal with', 'crypto/AI': r'bitcoin|crypto|ethereum|treasury|\bAI\b|artificial intelligence',
        'earnings/guidance': r'earnings|revenue|results|guidance|record', 'offering (dilution)': r'offering|private placement|warrant|registered direct', 'squeeze/short': r'short squeeze|short interest|squeeze'}
for k, p in cats.items(): N[k] = N.title.str.contains(p, case=False, regex=True)
# map weekend/holiday news to the next trading day
td = np.array(sorted(F.d.unique())); N = N[N.d <= td[-1]].copy(); N['d'] = td[np.searchsorted(td, N.d.values)].astype(str)
agg = N.groupby(['s', 'd'])[list(cats)].any().reset_index(); agg['anynews'] = True
U = U.merge(agg, on=['s', 'd'], how='left'); U[list(cats) + ['anynews']] = U[list(cats) + ['anynews']].fillna(False).astype(bool)
J = U[U.cc >= .40]; print(f'\nJUMP DAYS (+40% close-to-close): {len(J)}; with pre-open news {J.anynews.mean()*100:.0f}% (all days: {U.anynews.mean()*100:.1f}%)')
print('category share on jump days vs all days:'); [print(f'  {k:20s} jump {J[k].mean()*100:5.1f}%  all {U[k].mean()*100:5.2f}%  lift {J[k].mean()/max(U[k].mean(),1e-9):5.1f}x') for k in cats]
print('\nCAN WE TRADE IT? buy at the open on days with a pre-open headline (and a gap), outcomes from the open:')
for k in ['anynews'] + list(cats):
    for gmin in (0.0, 0.1, 0.25):
        z = U[U[k] & (U.gap >= gmin) & U.c5.notna()]
        if len(z) < 50: continue
        r_c = z.oc; r5 = z.c5 / z.o - 1; m60 = z.hi60 / z.o
        print(f'  {k:20s} gap>={gmin:.2f}: n={len(z):6d}  same-day close {r_c.mean()*100:+.1f}% (up {np.mean(r_c>0)*100:.0f}%)  5-day {r5.mean()*100:+.1f}%  doubled within 60d {np.mean(m60>=2)*100:.1f}%  4x {np.mean(m60>=4)*100:.2f}%', flush=True)
print('\nbase (all days, buy at open): doubled within 60d', round(float(np.mean(U.hi60 / U.o >= 2)) * 100, 2), '%')
U[['s', 'd', 'gap', 'oc', 'cc', 'hi60', 'o', 'c5', 'c20'] + list(cats) + ['anynews']].to_pickle('news_days.pkl')
