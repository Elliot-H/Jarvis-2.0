# Rocket news gap (2026-12-07): our news feeds cover only 2-5% of premarket 2x runners. SEC filings are the companies' own
# disclosures with exact acceptance times (8-K items, 6-K for foreign issuers, 424B offerings, S-1/F-1, etc.).
# Pulls EDGAR submissions for every Rocket symbol (current ticker map; plus older pages) -> sec_filings.json.gz {SYM: [[accept_utc, form, items], ...]}.
import json, gzip, time, urllib.request, sys
UA = {'User-Agent': 'Elis research Elliot-H@users.noreply.github.com', 'Accept': 'application/json'}
def get(u):
    for t in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30) as r: return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            time.sleep(2 * (t + 1))
        except Exception: time.sleep(2 * (t + 1))
    return None
syms = [s.strip() for s in open('tools/rocket_syms.txt') if s.strip()]
tm = get('https://www.sec.gov/files/company_tickers.json'); cik = {v['ticker'].upper(): str(v['cik_str']).zfill(10) for v in tm.values()}
out, FROM = {}, '2023-12-01'
for n, s in enumerate(syms):
    c = cik.get(s.replace('.', '-')) or cik.get(s)
    if not c: continue
    j = get(f'https://data.sec.gov/submissions/CIK{c}.json'); time.sleep(0.12)
    if not j: continue
    rows = []
    def take(r):
        for i in range(len(r.get('form', []))):
            if r['filingDate'][i] < FROM: continue
            rows.append([r['acceptanceDateTime'][i], r['form'][i], r.get('items', [''] * len(r['form']))[i]])
    take(j['filings']['recent'])
    for f in j['filings'].get('files', []):
        if f.get('filingTo', '') >= FROM:
            k = get(f"https://data.sec.gov/submissions/{f['name']}"); time.sleep(0.12)
            if k: take(k)
    out[s] = sorted(rows)
    if n % 500 == 0: print(n, len(out), flush=True)
json.dump(out, gzip.open('sec_filings.json.gz', 'wt')); print('symbols with filings', len(out), 'rows', sum(len(v) for v in out.values()))
