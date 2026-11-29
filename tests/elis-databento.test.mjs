import assert from 'node:assert';
import fs from 'node:fs';
process.env.DATA_DIR = fs.mkdtempSync('/tmp/db-');
const D = await import('../elis-databento.js');
assert(!D.enabled(), 'off without a key'); assert.deepEqual(await D.featuresAt('AAPL', Date.now(), '2024-01-02'), {}, 'no calls without a key');
process.env.DATABENTO_API_KEY = 'db-test'; process.env.DATABENTO_BUDGET_USD = '20';
let calls = []; globalThis.fetch = async url => { calls.push(String(url)); const u = new URL(url), sch = u.searchParams.get('schema');
  const body = sch === 'trades' ? [{ size: 3000, side: 'B', price: '10.01' }, { size: 1500, side: 'B', price: '10.02' }, { size: 1200, side: 'B', price: '10.03' }, { size: 500, side: 'A', price: '10.00' }]
    : [{ levels: [{ bid_sz: 100, ask_sz: 900 }] }, { levels: Array.from({ length: 10 }, () => ({ bid_sz: 900, ask_sz: 100 })) }];
  return { ok: true, status: 200, text: async () => body.map(x => JSON.stringify(x)).join('\n') }; };
const f = await D.featuresAt('AAPL', Date.parse('2024-03-01T15:00:00Z'), '2024-03-01'); console.log(f, D.status());
assert.equal(f.dbFlow, 'buyers aggressive'); assert.equal(f.dbBigFlow, 'big prints buying'); assert.equal(f.dbBook, 'buy wall (book heavy on bids)');
assert(calls.every(u => /dataset=XNAS.ITCH/.test(u) && /stype_in=raw_symbol/.test(u)), 'Nasdaq ITCH, raw symbols');
assert.deepEqual(await D.featuresAt('AAPL', Date.parse('2017-03-01T15:00:00Z'), '2017-03-01'), {}, 'no calls before the dataset starts');
// the key being refused stops all further calls
globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => 'bad key' }); let told = ''; D.setOnCap(m => { told = m; });
await D.featuresAt('AAPL', Date.parse('2024-03-01T15:00:00Z'), '2024-03-01'); assert(/refused/.test(told) && D.status().authFailed, 'refused key is reported once');
const H = await import('../elis-hunt.js'); assert(D.KEYS.every(k => H.KEYS.includes(k)), 'Databento variables are in the loop');
assert(!D.enabled(), 'a refused key disables Databento (the replay waits)');
process.env.DATABENTO_API_KEY = 'db-new-key'; assert(D.enabled() && !D.status().authFailed, 'a new key clears the refusal');
assert.deepEqual(D.parseCsv('ts_event,price,size,side\n2024-03-04T15:00:00Z,10.5,200,B\n'), [{ ts_event: '2024-03-04T15:00:00Z', price: '10.5', size: '200', side: 'B' }], 'csv parse');
console.log('DATABENTO TEST PASSED');
// in-place fill of a finished year (resumable, verified save)
{ const fs2 = (await import('node:fs')).default, p2 = (await import('node:path')).default; fs2.mkdirSync(p2.join(process.env.DATA_DIR, 'elis'), { recursive: true });
  process.env.DATABENTO_API_KEY = 'db-fill-key'; globalThis.fetch = async url => { const sch = new URL(url).searchParams.get('schema'); const body = sch === 'trades' ? [{ size: 500, side: 'A' }, { size: 3000, side: 'A' }] : [{ levels: [{ bid_sz: 100, ask_sz: 900 }] }]; return { ok: true, status: 200, text: async () => body.map(x => JSON.stringify(x)).join('\n') }; };
  const H2 = await import('../elis-hunt.js'); const T = Date.parse('2024-03-04T15:00:00Z');
  H2.saveSamples('2024', Array.from({ length: 25 }, (_, i) => ({ T: T + i * 60e3, sym: 'AAPL', v: H2.KEYS.map(() => null), sw: ['up', 'up', 'up'], t: ['up', 'up', 'up'], r: [[0, 0], [0, 0], [0, 0]], m: 0 })));
  const n = await D.enrichYear(H2, '2024', {}); H2.clearCache(); const S = H2.loadYear('2024');
  console.log('filled', n, S[0].f.dbFlow, S[0].f.dbBook); assert(n === 25 && S.every(s => s.f.dbFlow === 'sellers aggressive' && /sell wall/.test(s.f.dbBook)), 'every chart filled and saved');
  assert((await D.enrichYear(H2, '2024', {})) === 0, 'a second run skips charts already tried'); console.log('FILL OK'); }
// v2: features from before T only, outcomes from after T; OFI sign; the short read finds a planted order-flow edge
{ const T = Date.parse('2024-03-04T15:00:00Z'), iso = ms => new Date(ms).toISOString();
  const trades = [...Array.from({ length: 40 }, (_, i) => ({ ts_event: iso(T - 50e3 + i * 1000), price: String(10 + i * 0.001), size: 200, side: 'B' })), { ts_event: iso(T + 90e3), price: '10.2', size: 100, side: 'B' }, { ts_event: iso(T + 200e3), price: '10.3', size: 100, side: 'B' }];
  const o = D.outcomes(trades, T); assert.deepEqual(o, ['flat', 'up', 'up'], 'outcomes after T (no trade yet = unchanged)');
  const quotes = Array.from({ length: 10 }, (_, i) => ({ ts_event: iso(T - 20e3 + i * 1000), levels: [{ bid_px: 10 + i * 0.01, ask_px: 10.05 + i * 0.01, bid_sz: 500, ask_sz: 100 }] }));
  assert(D.ofi(quotes) > 0, 'rising bids -> positive OFI');
  globalThis.fetch = async url => { const u = new URL(url), sch = u.searchParams.get('schema'); const body = sch === 'trades' ? trades : (sch === 'mbp-1' || sch === 'bbo-1s') ? quotes : [{ levels: [{ bid_sz: 900, ask_sz: 100 }] }]; return { ok: true, status: 200, text: async () => body.map(x => JSON.stringify(x)).join('\n') }; };
  const g = await D.featuresAt2('AAPL', T, '2024-03-04'); console.log(g.f, g.o);
  assert(g.f.dbFlow1 === 'last minute: heavy buying' && g.f.dbBook1 === 'best bid much bigger' && /ask side draining/.test(g.f.dbOfi30) && g.o[2] === 'up', 'v2 features + outcomes'); console.log('V2 OK'); }
