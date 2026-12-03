"""SEC EDGAR earnings-release dates (8-K with item 2.02) for every study stock. Runs on GitHub Actions (SEC refuses Railway).
Polite: identified User-Agent, ~6 requests/second. Output sec-out/elis/daily/full-sec1.json + full-sec1-c0.partK
(gzip JSON {SYM: [[filingDate, acceptanceDateTime], ...]})."""
import json, gzip, time, subprocess, urllib.request, urllib.error, os, sys
UA = os.environ.get('ELIS_SEC_CONTACT', 'Elis research Elliot-H@users.noreply.github.com')
def get(url):
    for t in range(4):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Encoding': 'gzip'})
            with urllib.request.urlopen(req, timeout=30) as r:
                b = r.read(); b = gzip.decompress(b) if r.headers.get('Content-Encoding') == 'gzip' else b
                return json.loads(b)
        except urllib.error.HTTPError as e:
            b = e.read()
            try: b = gzip.decompress(b)
            except Exception: pass
            print('SEC', e.code, url, b.decode('utf8', 'ignore')[:600].replace('\n', ' '), flush=True)
            if e.code == 404: return None
            time.sleep(2 * (t + 1))
        except Exception: time.sleep(2 * (t + 1))
    return None
show = lambda p: subprocess.run(['git', 'show', f'origin/elis-reports:{p}'], capture_output=True, check=True).stdout
man = json.loads(show('elis/daily/full-v1.json')); syms = []
for k, n in enumerate(man['chunks']): syms += list(json.loads(gzip.decompress(b''.join(show(f'elis/daily/full-v1-c{k}.part{i}') for i in range(n)))).keys())
m = get('https://www.sec.gov/files/company_tickers.json') or get('https://www.sec.gov/files/company_tickers_exchange.json')
if not m: sys.exit('SEC ticker map refused')
cik = {v['ticker']: str(v['cik_str']).zfill(10) for v in m.values()}
out = {}; todo = [s for s in syms if s in cik]; print('stocks', len(syms), 'with CIK', len(todo), flush=True)
for n, s in enumerate(todo):
    j = get(f'https://data.sec.gov/submissions/CIK{cik[s]}.json'); time.sleep(0.17)
    if not j: continue
    r = j.get('filings', {}).get('recent', {}); forms = r.get('form', []); items = r.get('items') or [''] * len(forms); acc = r.get('acceptanceDateTime') or [None] * len(forms)
    out[s] = [[r['filingDate'][i], acc[i]] for i, f in enumerate(forms) if f.startswith('8-K') and '2.02' in (items[i] or '')]
    if n % 500 == 0: print(n, flush=True)
buf = gzip.compress(json.dumps(out).encode()); parts = (len(buf) + 899999) // 900000
os.makedirs('sec-out/elis/daily', exist_ok=True)
for i in range(parts): open(f'sec-out/elis/daily/full-sec1-c0.part{i}', 'wb').write(buf[i * 900000:(i + 1) * 900000])
json.dump({'id': 'sec1', 'chunks': [parts], 'syms': len(out), 'with_2_02': sum(1 for v in out.values() if v)}, open('sec-out/elis/daily/full-sec1.json', 'w'))
print('done', len(out), 'stocks')
