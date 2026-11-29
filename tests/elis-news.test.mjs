import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
const DD = fs.mkdtempSync('/tmp/news-'); process.env.DATA_DIR = DD; fs.mkdirSync(path.join(DD, 'elis'), { recursive: true });
const E = await import('../elis.js'), N = await import('../elis-news.js'), H = await import('../elis-hunt.js');
const d = '2024-03-04', t0 = E.etMs(d, 570), T = t0 + 3 * 3600e3;
const items = [{ t: t0 - 3600e3, syms: ['AAPL'], tone: 'pos', cat: 'fda', src: 'benzinga/Jo' }, { t: T - 600e3, syms: ['AAPL'], tone: 'neg', cat: 'legal', src: 'benzinga/Al' }, { t: T + 60e3, syms: ['AAPL'], tone: 'pos', cat: 'deal', src: 'x' }];
const v = N.newsVars(items, t0, T); console.log(v);
assert.equal(v.news, 'news pos'); assert.equal(v.newsType, 'fda'); assert.equal(v.newsBy, 'benzinga/Jo: pos'); assert.equal(v.newsByHour, 'benzinga/Al: neg'); assert.equal(v.newsCount, '1 headline last hour');   // the item after T is never seen
// fill a year in place from a fake Alpaca news API; a failing day is counted, not silent
let fail = true; globalThis.fetch = async url => { if (!String(url).includes('/v1beta1/news')) return { ok: true, status: 200, text: async () => '{}' };
  if (fail) { fail = false; return { ok: false, status: 500, text: async () => '{"message":"boom"}' }; }
  return { ok: true, status: 200, text: async () => JSON.stringify({ news: [{ created_at: new Date(t0 - 7200e3).toISOString(), symbols: ['AAPL'], headline: 'FDA approves new drug', source: 'benzinga', author: 'Jo' }], next_page_token: null }) }; };
H.saveSamples('2024', [{ T, sym: 'AAPL', v: H.KEYS.map(() => null), sw: ['up', 'up', 'up'], t: ['up', 'up', 'up'], r: [[0, 0], [0, 0], [0, 0]], m: 0 }]);
await N.fillYear(H, '2024', {}); H.clearCache(); const s = H.loadYear('2024')[0]; console.log(s.f.news, s.f.newsBy, N.status);
assert(s.f.news !== null && /benzinga\/Jo/.test(s.f.newsBy) && N.status.errors >= 1 && /500/.test(N.status.lastError), 'news filled; the failure was counted and kept');
console.log('NEWS TEST PASSED');
