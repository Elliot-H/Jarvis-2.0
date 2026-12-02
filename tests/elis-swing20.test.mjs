import assert from 'node:assert';
import fs from 'node:fs';
const DD = fs.mkdtempSync('/tmp/sw20-'); process.env.DATA_DIR = DD;
const SW = await import('../elis-swing20.js');
// random market: 120 stocks over 320 days, some stocks drop out and come back (sparse rows), news and big-gap event days
let sd = 11; const r = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
const types = {}, px = {}, days = [];
for (let k = 0; k < 120; k++) { types['S' + k] = k % 17 === 0 ? 'ETF' : 'CS'; px['S' + k] = 10 + r() * 90; }
for (let d = 0; d < 320; d++) {
  const date = new Date(Date.UTC(2025, 0, 2) + d * 86400e3 * 1.4).toISOString().slice(0, 10), b = {}, n = {};
  for (const s in px) {
    const jump = r() < 0.01 ? (r() < 0.5 ? 0.08 : -0.08) : 0, o = px[s] * (1 + jump + (r() - 0.5) * 0.01), c = o * (1 + (r() - 0.5) * 0.06);
    px[s] = c; if (r() < 0.08) continue;
    b[s] = [o, Math.max(o, c) * 1.01, Math.min(o, c) * 0.99, c, Math.round((jump ? 8 : 1) * (2e5 + r() * 1e6)), null, null];
    if (r() < 0.2) n[s] = [Math.floor(r() * 3), Math.floor(r() * 3), Math.floor(r() * 2), Math.floor(r() * 2), Math.floor(r() * 2)];
  }
  days.push({ d: date, b, n });
}
// reference: full-history object path vs. the server path (pack rolled day by day, saved and reloaded mid-way)
const ref = SW.featuresLastDay(days, types);
let p = SW.emptyPack(); days.slice(0, 200).forEach(d => SW.rollPack(p, d, types));
p = SW.decodePack(SW.encodePack(p)); days.slice(200).forEach(d => SW.rollPack(p, d, types));
const got = SW.featuresFromPack(p);
assert.equal(got.length, ref.length, 'same candidates'); assert(ref.length > 50, 'enough candidates');
const m = new Map(ref.map(x => [x.s, x]));
for (const g of got) { const e = m.get(g.s); assert(e, g.s); g.x.forEach((v, j) => assert(Object.is(v, e.x[j]) || Math.abs(v - e.x[j]) < 1e-9, `${g.s} ${SW.model().features[j]}: ${v} vs ${e.x[j]}`)); }
assert(!got.some(g => types[g.s] !== 'CS'), 'common stocks only');
// pick: A = most sure, M = most sure among stocks still moving
const pk = SW.pick(got); assert(pk.P.length <= 1 && pk.top.length <= 10 && pk.P.every(x => x.p >= 0.6), 'picks'); assert(pk.top.every((t, i, a) => !i || a[i - 1].combo >= t.combo), 'sorted by score');
// tree walk: NaN goes the default way
SW.setModel({ features: SW.model().features, trees: [[0, 0.5, 1, 2, 1, -1]] });
assert.equal(SW.predict([0.4], { kind: 'lightgbm-regression', trees: [[0, 0.5, 1, 2, 0.3, -0.2], 0.1] }), 0.4, 'regression model sums leaves');
assert(SW.predict([NaN]) > 0.7 && SW.predict([0.4]) > 0.7 && SW.predict([0.6]) < 0.3, 'tree walk');
console.log('SWING20 TEST PASSED', { candidates: got.length, P: pk.P.map(x => x.s) });

// broker flow with a fake Alpaca: buy -> OCO (+8% / -35%) -> take profit; second lot -> time exit on day 20
process.env.ALPACA_API_KEY = 'k'; process.env.ALPACA_SECRET_KEY = 's';
const orders = {}; let seq = 0;
globalThis.fetch = async (url, o = {}) => { const p = new URL(url).pathname, j = x => new Response(JSON.stringify(x));
  if (p === '/v2/account') return j({ equity: '100000', buying_power: '200000' });
  if (p.startsWith('/v2/positions/')) return new Response('{"message":"none"}', { status: 404 });
  if (p === '/v2/calendar') { const out = []; for (let t = Date.parse('2026-11-27'); out.length < 40; t += 86400e3) { const d = new Date(t); if (d.getUTCDay() % 6) out.push({ date: d.toISOString().slice(0, 10) }); } return j(out); }
  if (p === '/v2/orders' && o.method === 'POST') { const b = JSON.parse(o.body), id = 'o' + ++seq; orders[id] = { ...b, id, status: 'new', legs: b.order_class === 'oco' ? [{ id: id + 'L', status: 'new' }] : undefined }; if (b.order_class === 'oco') orders[id + 'L'] = orders[id].legs[0]; return j(orders[id]); }
  if (p.startsWith('/v2/orders/') && o.method === 'DELETE') { orders[p.split('/')[3]].status = 'canceled'; return new Response('', { status: 204 }); }
  if (p.startsWith('/v2/orders/')) return j(orders[p.split('/')[3]]);
  return j({}); };
const St = { picks: {}, lots: [] };
await SW.enter(St, '2026-11-30', 'P', { s: 'AAA', p: 0.6, big: 0.55, c: 50, vol20: 0.04, signal: '2026-11-27' });
await SW.enter(St, '2026-12-01', 'P', { s: 'BBB', p: 0.6, big: 0.55, c: 20, vol20: 0.5, signal: '2026-11-30' });
assert.equal(St.lots[1].tpPct, 0.12, 'take profit capped at 12%'); assert.equal(SW.tpFor('P', 0.01), 0.02, 'take profit floor 2%');
assert.equal(St.lots[0].qty, 6, '1/10 of the $3,000 book at $50');
{ const T2 = { picks: {}, lots: [] }; await SW.enter(T2, '2026-12-01', 'P', { s: 'BIG', p: 0.6, big: 0.5, c: 324, vol20: 0.05, signal: '2026-11-30' }); assert.equal(T2.lots[0].qty, 1, '1 share when the slot is smaller than one share but <= 15% of the book');
  const T3 = { picks: {}, lots: [] }; await SW.enter(T3, '2026-12-01', 'P', { s: 'HUGE', p: 0.6, big: 0.5, c: 900, vol20: 0.05, signal: '2026-11-30' }); assert.equal(T3.lots[0].status, 'skipped', 'skip when one share is over 15% of the book'); }
for (const id of ['o1', 'o2']) Object.assign(orders[id], { status: 'filled', filled_avg_price: id === 'o1' ? '50' : '20', filled_qty: orders[id].qty });
await SW.manage(St, '2026-12-01', 600, false);
const oc = orders[St.lots[0].ocoId]; assert(oc.order_class === 'oco' && oc.take_profit.limit_price === '52.00' && oc.stop_loss.stop_price === '32.50', 'OCO +4% / -35%');
Object.assign(oc, { status: 'filled', filled_avg_price: '52' });
await SW.manage(St, '2026-12-03', 700, false);
assert(St.lots[0].status === 'closed' && St.lots[0].pnl === 12 && /take profit/.test(St.lots[0].why), 'take profit closes the lot');
await SW.manage(St, St.lots[1].exitDay, 15 * 60 + 51, false);
assert(St.lots[1].exitId && orders[St.lots[1].ocoId].status === 'canceled', 'day-20 exit cancels the OCO and sells');
Object.assign(orders[St.lots[1].exitId], { status: 'filled', filled_avg_price: '21' }); await SW.manage(St, St.lots[1].exitDay, 15 * 60 + 52, false);
assert(St.lots[1].status === 'closed' && St.lots[1].pnl === Math.round(St.lots[1].qty * 100) / 100, 'time exit P/L');
console.log('SWING20 BROKER TEST PASSED', SW.scoreboard(St));
assert.equal(SW.book(St).equity, 3000 + 12 + St.lots[1].pnl, 'book equity'); console.log('BOOK', SW.book(St));
// shadow scoring from pack bars: entry next open, +4% take profit
{ const pk = SW.emptyPack(); const mk = (d, o, h, l, c) => ({ d, b: { ZZ: [o, h, l, c, 5e6, null, null] }, n: {} }), T = { ZZ: 'CS' };
  [mk('2026-01-02', 10, 10, 10, 10), mk('2026-01-05', 10, 10.2, 9.9, 10.1), mk('2026-01-06', 10.1, 10.5, 10, 10.4)].forEach(d => SW.rollPack(pk, d, T));
  const S2 = { shadow: [{ v: 'SI', signal: '2026-01-02', s: 'ZZ', status: 'waiting' }] }; SW.scoreShadow(S2, pk);
  assert(S2.shadow[0].status === 'closed' && Math.abs(S2.shadow[0].exit - 10.4) < 1e-6 && S2.shadow[0].ret === 3.8, 'shadow take profit at +4% from next open');
  console.log('SHADOW TEST PASSED', SW.shadowBoard(S2).SI); }
// industry strength: group means over today's candidates (>= 3 per industry), unknown industry = '?'
{ const rows = ['A', 'B', 'C', 'D'].map((s, i) => ({ s, x: SW.model('up').features.map(k => (k === 'ret20' ? 0.1 * (i + 1) : k === 'ret5' || k === 'ret60' ? 0.01 : 0)) }));
  const out = SW.withIndustry(rows, { A: '10', B: '10', C: '10', D: '20' }), F = SW.model('up5s').features, j = n => F.indexOf(n);
  assert(Math.abs(out[0].x2[j('ind_ret20')] - Math.fround(0.2)) < 1e-6 && Math.abs(out[0].x2[j('rel_ret20')] - Math.fround(-0.1)) < 1e-6, 'industry mean and relative');
  assert(Number.isNaN(out[3].x2[j('ind_ret20')]), 'industry with < 3 stocks -> missing');
  console.log('INDUSTRY TEST PASSED'); }
