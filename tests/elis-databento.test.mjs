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
console.log('DATABENTO TEST PASSED');
