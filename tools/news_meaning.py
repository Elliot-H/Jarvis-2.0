# Read headlines for meaning: direction, size vs the company, first-time vs routine, buyout premium; then test outcomes.
import pandas as pd, numpy as np, re
src = open('honest.py').read().split("F['o1'] = g['o'].shift(-1)")[0]; exec(src)
F['pc'] = g['c'].shift(1); F['dv50'] = (F.c * F.v).groupby(F.s).transform(lambda x: x.rolling(50, min_periods=20).mean().shift(1))
F['o1'] = g['o'].shift(-1); F['c5'] = g['c'].shift(-5); F['c20'] = g['c'].shift(-20)
hn = g['h'].shift(-1); F['h20'] = hn.groupby(F.s).transform(lambda x: x[::-1].rolling(20, min_periods=1).max()[::-1])
ln = g['l'].shift(-1); F['l20'] = ln.groupby(F.s).transform(lambda x: x[::-1].rolling(20, min_periods=1).min()[::-1])
N = pd.read_pickle('news.pkl')
# keep company-specific items (<= 2 tickers) and drop commentary sites
N = N[(N.ntick <= 2) & ~N.pub.isin(['Zacks Investment Research', 'The Motley Fool', 'Seeking Alpha', 'Investing.com'])].copy()
T = N.title.str.lower()
POS = r'approv|clearance|granted|awarded|wins? |selected by|record revenue|raises guidance|beats|exceeds|positive (top-?line|results|data)|met (its )?primary endpoint|breakthrough designation|to be acquired|agrees to be acquired|buyout|takeover offer|definitive agreement to be acquired|strategic investment|uplist'
NEG = r'reject|complete response letter|\bcrl\b|fail|miss|cuts? guidance|lowers guidance|delist|offering|private placement|registered direct|warrant|bankrupt|chapter 11|halt|terminat|recall|lawsuit|investigation|reverse split|going concern|resign'
FIRST = r'first|initial|landmark|breakthrough|historic|largest|major'
ROUT = r'to present|to participate|conference|webinar|announces date|to report|schedule|reminder|annual meeting|dividend'
N['dir'] = np.where(T.str.contains(NEG), -1, np.where(T.str.contains(POS), 1, 0))
N['first'] = T.str.contains(FIRST); N['routine'] = T.str.contains(ROUT)
amt = T.str.extract(r'\$\s?([\d.,]+)\s?(million|billion|m\b|bn\b|b\b)')
N['usd'] = pd.to_numeric(amt[0].str.replace(',', ''), errors='coerce') * np.where(amt[1].str.startswith('b'), 1e9, 1e6)
pps = T.str.extract(r'\$\s?([\d.]+)\s?(?:per|a|/)\s?share'); N['pps'] = pd.to_numeric(pps[0], errors='coerce')
N['d'] = (N.t + pd.Timedelta(hours=8, minutes=30)).dt.strftime('%Y-%m-%d')
td = np.array(sorted(F.d.unique())); N = N[N.d <= td[-1]]; N['d'] = td[np.searchsorted(td, N.d.values)]
E = N.merge(F[['s', 'd', 'pc', 'o', 'c', 'dv50', 'o1', 'c5', 'c20', 'h20', 'l20']], on=['s', 'd'], how='inner')
E = E[(E.pc >= 1) & (E.dv50 >= 3e5)]
E['size'] = E.usd / (E.dv50 * 60)            # deal/contract value vs roughly 3 months of trading value (company-size proxy)
E['premium'] = E.pps / E.pc - 1
E['y'] = E.d.str[:4]; E['gap'] = E.o / E.pc - 1
E = E.sort_values('t').drop_duplicates(['s', 'd'])
def show(name, z):
    out = []
    for y in ('2022', '2023', '2024', '2025', '2026'):
        q = z[z.y == y]
        if len(q) < 15: out.append(f'{y}: n{len(q)}'); continue
        r_open = q.c5 / q.o - 1; r_next = q.c20 / q.o1 - 1
        out.append(f'{y}: n{len(q)} 5d-from-open {r_open.mean()*100:+.1f}% | next-open->20d {r_next.mean()*100:+.1f}% up{np.mean(r_next>0)*100:.0f}%')
    print(f'{name:48s}', ' || '.join(out), flush=True)
show('all company news', E)
show('positive', E[E.dir == 1]); show('negative', E[E.dir == -1]); show('routine', E[E.routine])
show('positive, first-time, not routine', E[(E.dir == 1) & E.first & ~E.routine])
show('positive, $ amount >= 1x company size proxy', E[(E.dir == 1) & (E['size'] >= 1)])
show('positive, $ amount >= 0.3x size proxy', E[(E.dir == 1) & (E['size'] >= .3)])
show('buyout at a price >= 20% above last close', E[(E.premium >= .2) & (E.dir >= 0)])
show('positive, gap <= +5% (market has not reacted)', E[(E.dir == 1) & (E.gap <= .05)])
show('positive + material + gap <= 5%', E[(E.dir == 1) & (E['size'] >= .3) & (E.gap <= .05)])
E.to_pickle('news_meaning.pkl')
