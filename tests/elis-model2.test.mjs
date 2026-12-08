// node tests/elis-model2.test.mjs — Model 2: picks -> buys at 9:31 -> OCO (2x / -30%) -> fills and 60-day exit, against a fake Alpaca + GitHub.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.ALPACA_KEY_ID = 'PKTEST'; process.env.ALPACA_SECRET = 'x'.repeat(40); process.env.GITHUB_TOKEN = 'gh';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'm2-'));
const E = await import('../elis.js'), M2 = await import('../elis-model2.js');
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
const cal = ['2026-12-07', '2026-12-08', '2026-12-09'];
for (let i = 0; i < 70; i++) cal.push(new Date(Date.parse('2026-12-10') + i * 86400e3).toISOString().slice(0, 10));
let date = '2026-12-08', NOW = E.etMs(date, 9 * 60 + 31) + 20e3; Date.now = () => NOW;
const picks = { date: '2026-12-07', picks: [{ s: 'AAA', close: 4, up: 0.2, dv50: 5e6, dtc: 7, mcap: 1e8 }, { s: 'BBB', close: 2, up: 0.15, dv50: 2e5, dtc: 6, mcap: 5e7 }, { s: 'CCC', close: 5, up: 0.12, dv50: 1e7, dtc: 9, mcap: 2e8 }, { s: 'DDD', close: 3, up: 0.3, dv50: 3e6, dtc: 8, mcap: 6e7 }, { s: 'EEE', close: 10, up: 0.2, dv50: 3e6, dtc: 8, mcap: 6e7 }] };
const PX = { AAA: 4, BBB: 2, CCC: 5, DDD: 3, EEE: 8.5 }, orders = {}, pos = {}; let rid = 0;
global.fetch = async (url, opts = {}) => {
  const u = new URL(url), p = u.pathname, m = opts.method || 'GET', sp = u.searchParams;
  const J = (o, s = 200) => ({ ok: s < 300, status: s, text: async () => JSON.stringify(o), json: async () => o, arrayBuffer: async () => Buffer.from(JSON.stringify(o)) });
  if (u.host === 'api.github.com') return J(picks);
  if (p === '/v2/clock') return J({ is_open: true });
  if (p === '/v2/calendar') return J(cal.filter(d => d >= sp.get('start') && d <= sp.get('end')).map(d => ({ date: d })));
  if (p === '/v2/positions') return J(Object.entries(pos).filter(([, q]) => q).map(([symbol, qty]) => ({ symbol, qty })));
  if (p === '/v1beta1/news') return J({ news: sp.get('symbols') === 'DDD' ? [{ headline: 'DDD announces pricing of $5 million registered direct offering' }] : [] });
  if (p === '/v2/stocks/trades/latest') return J({ trades: Object.fromEntries(sp.get('symbols').split(',').map(s => [s, { p: PX[s] }])) });
  if (p === '/v2/orders' && m === 'POST') { const b = JSON.parse(opts.body), o = { id: 'o' + (++rid), ...b, status: 'new', filled_qty: '0' };
    if (b.type === 'market') { o.status = 'filled'; o.filled_qty = b.qty; o.filled_avg_price = String(PX[b.symbol]); pos[b.symbol] = (pos[b.symbol] || 0) + (b.side === 'buy' ? 1 : -1) * +b.qty; }
    if (b.order_class === 'oco') { o.type = 'limit'; o.legs = [{ id: 'o' + (++rid), type: 'stop', status: 'new', stop_price: b.stop_loss.stop_price }]; o.limit_price = b.take_profit.limit_price; }
    orders[o.id] = o; return J(o); }
  const om = p.match(/^\/v2\/orders\/(o\d+)$/);
  if (om) { const o = orders[om[1]]; if (m === 'DELETE') { o.status = 'canceled'; for (const l of o.legs || []) l.status = 'canceled'; return J({}); } return J(o); }
  return J({ message: 'unmocked ' + p }, 404);
};
const tick = async () => { await M2._tick(); };
await tick();   // entries + fills -> OCOs
let S = M2.state(); console.log(S.trades.map(t => `${t.sym} ${t.qty} ${t.status}`), S.days[date]);
const A = S.trades.find(t => t.sym === 'AAA'), B = S.trades.find(t => t.sym === 'BBB'), C = S.trades.find(t => t.sym === 'CCC');
assert(A && A.qty === 37 && A.status === 'open' && A.ocoId, 'AAA: 5% of $3,000 = $150 / $4 = 37 sh, OCO placed');
assert(!S.trades.some(t => t.sym === 'DDD') && /DDD:offering/.test(S.days[date].skip) && /EEE:opened -15%/.test(S.days[date].skip), 'premarket check skips offering news and a -15% open');
assert(B && B.qty === 75 && C && C.qty === 30, 'BBB 75 sh ($150), CCC 30 sh');
assert(+orders[A.ocoId].limit_price === 8 && +orders[A.ocoId].legs[0].stop_price === 2.8, 'AAA OCO at 2x ($8) and -30% ($2.80)');
// day 2: AAA's 2x limit fills, CCC's stop fills
date = '2026-12-09'; NOW = E.etMs(date, 10 * 60) ;
Object.assign(orders[A.ocoId], { status: 'filled', filled_avg_price: '8', filled_qty: '37' }); pos.AAA = 0;
Object.assign(orders[C.ocoId].legs[0], { status: 'filled', filled_avg_price: '3.5' }); orders[C.ocoId].status = 'canceled'; pos.CCC = 0;
await tick(); S = M2.state();
const a2 = S.trades.find(t => t.sym === 'AAA'), c2 = S.trades.find(t => t.sym === 'CCC');
assert(a2.status === 'closed' && a2.why === '2x target' && a2.exitPx === 8, 'AAA closed at 2x');
assert(c2.status === 'closed' && c2.why === '-30% stop' && c2.exitPx === 3.5, 'CCC closed at the stop');
// 60 trading days later at 15:50: BBB is sold at market
date = cal[63]; NOW = E.etMs(date, 15 * 60 + 51); PX.BBB = 2.4;
await tick(); await tick(); S = M2.state(); const b2 = S.trades.find(t => t.sym === 'BBB');
console.log(S.trades.map(t => `${t.sym} ${t.status} ${t.why} ${t.exitPx}`), M2.book());
assert(b2.status === 'closed' && /60-day/.test(b2.why) && b2.exitPx === 2.4, 'BBB sold after 60 trading days');
assert(Object.values(pos).every(q => !q), 'flat');
const bk = M2.book(); assert(bk.closed === 3 && bk.doubles === 1, 'book counts');
console.log('MODEL2 TEST PASSED');
