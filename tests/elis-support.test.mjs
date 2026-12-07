// node tests/elis-support.test.mjs — Model 2 (support investing): a full simulated day against a fake Alpaca + Massive (no network).
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
process.env.ALPACA_KEY_ID = 'PKTEST'; process.env.ALPACA_SECRET = 'x'.repeat(40); process.env.MASSIVE_API_KEY = 'mk';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sup-')); process.env.GITHUB_TOKEN = '';
const E = await import('../elis.js'), SP = await import('../elis-support.js');
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } };
const date = '2026-12-08', T = (h, m, d = date) => E.etMs(d, h * 60 + m);
// AAA: in play, breaks out, runs to the close. BBB: in play, breaks out, falls to the stop. CCC: too big ($ volume).
// DDD: not enough premarket volume. EEE: reaches 5x only by 9:30, already ran >5% past its breakout when confirmed -> skipped.
const SPEC = {
  AAA: { pc: 5, dv: 2e6, pre1: 3e6, pre2: 4e6, open: 5.6, orH: 5.9, orL: 5.5 },
  BBB: { pc: 8, dv: 3e6, pre1: 2.5e6, pre2: 3e6, open: 9, orH: 9.4, orL: 8.8 },
  CCC: { pc: 10, dv: 50e6, pre1: 30e6, pre2: 40e6, open: 11, orH: 11.5, orL: 10.8 },
  DDD: { pc: 4, dv: 1e6, pre1: 2e5, pre2: 3e5, open: 4.5, orH: 4.7, orL: 4.4 },
  EEE: { pc: 6, dv: 1.2e6, pre1: 0.5e6, pre2: 1.3e6, open: 6.8, orH: 7.0, orL: 6.6 },
};
function price(s, t) {
  const x = SPEC[s], m = (t - T(9, 30)) / 60e3;
  if (m < 5) return x.open + (x.orH - x.open) * m / 5;
  if (s === 'AAA') return m < 10 ? x.orH - 0.1 : Math.min(x.orH + 0.05 + (m - 10) * 0.01, 7.5);
  if (s === 'BBB') return m < 8 ? x.orH - 0.1 : m < 20 ? x.orH + 0.1 : 8.7;
  if (s === 'EEE') return 7.6;
  return x.orH - 0.1;
}
let NOW = T(9, 0); Date.now = () => NOW;
const orders = {}, pos = {}, tells = []; let rid = 0;
global.fetch = async (url, opts = {}) => {
  const u = new URL(url), p = u.pathname, m = opts.method || 'GET', sp = u.searchParams;
  const J = (o, s = 200) => ({ ok: s < 300, status: s, text: async () => JSON.stringify(o), json: async () => o });
  if (u.host === 'api.polygon.io') return J({ tickers: Object.entries(SPEC).map(([s, x]) => ({ ticker: s, prevDay: { c: x.pc }, lastTrade: { p: x.open } })) });
  if (p === '/v2/calendar') return J([{ date: '2026-12-04' }, { date: '2026-12-07' }, { date }].filter(c => c.date <= sp.get('end') && c.date >= sp.get('start')));
  if (p === '/v2/stocks/bars') {
    const syms = sp.get('symbols').split(','), tf = sp.get('timeframe'), st = Date.parse(sp.get('start')), en = Date.parse(sp.get('end')), feed = sp.get('feed'), bars = {};
    if (feed === 'sip' && en > NOW - 15 * 60e3 && tf === '1Min') return J({ message: 'subscription does not permit querying recent SIP data' }, 403);
    for (const s of syms) { const x = SPEC[s]; if (!x) continue;
      if (tf === '1Day') bars[s] = Array.from({ length: 50 }, (_, i) => ({ t: new Date(T(0, 0, '2026-10-01') + i * 86400e3).toISOString().slice(0, 10) + 'T05:00:00Z', o: x.pc, h: x.pc, l: x.pc, c: x.pc, v: x.dv / x.pc }));
      else if (st === T(4, 0)) { const v = en <= T(9, 10) ? x.pre1 : x.pre2; bars[s] = [{ t: new Date(st).toISOString(), o: x.pc, h: x.pc, l: x.pc, c: x.pc, v }]; }
      else if (st === T(9, 30)) bars[s] = [{ t: new Date(st).toISOString(), o: x.open, h: x.orH, l: x.orL, c: x.orH, v: 1e5 }];
    }
    return J({ bars, next_page_token: null });
  }
  if (p === '/v2/stocks/trades/latest') return J({ trades: Object.fromEntries(sp.get('symbols').split(',').map(s => [s, { p: Math.round(price(s, NOW) * 100) / 100 }])) });
  if (p === '/v2/positions') return J(Object.entries(pos).filter(([, q]) => q).map(([symbol, qty]) => ({ symbol, qty })));
  if (p === '/v2/orders' && m === 'POST') { const b = JSON.parse(opts.body), o = { id: 'o' + (++rid), ...b, status: 'new', filled_qty: '0' };
    if (b.type === 'market') { o.status = 'filled'; o.filled_qty = b.qty; o.filled_avg_price = String(Math.round(price(b.symbol, NOW) * 100) / 100); pos[b.symbol] = (pos[b.symbol] || 0) + (b.side === 'buy' ? 1 : -1) * +b.qty; }
    orders[o.id] = o; return J(o); }
  const om = p.match(/^\/v2\/orders\/(o\d+)$/);
  if (om) { const o = orders[om[1]]; if (m === 'DELETE') { if (o.status === 'new') o.status = 'canceled'; return J({}); } return J(o); }
  return J({ message: 'unmocked ' + p }, 404);
};
E.tellOut; // tells are routed through E.tellOut -> push; capture via noteOut/tellOut monkeypatch not possible on ESM exports, so check the state instead
async function run(h, m) { NOW = T(h, m) + 20e3;
  for (const o of Object.values(orders)) if (o.type === 'stop' && o.status === 'new' && price(o.symbol, NOW) <= +o.stop_price) { o.status = 'filled'; o.filled_qty = o.qty; o.filled_avg_price = o.stop_price; pos[o.symbol] -= +o.qty; }
  await SP._tick(); }
for (let t = 9 * 60 + 15; t <= 16 * 60; t++) await run(Math.floor(t / 60), t % 60);
const S = SP.state(), D = S.days[date], st = SP.status;
assert(!st.error, 'no error: ' + st.error);
console.log('cands', Object.fromEntries(Object.entries(D.cands).map(([s, c]) => [s, { rvol: c.rvol, ok: c.ok, gap: c.gap, entered: c.entered }])));
assert(!D.cands.CCC, 'CCC filtered (too much $ volume)');
assert(D.cands.DDD && !D.cands.DDD.ok, 'DDD not in play');
assert(D.cands.AAA.ok && D.cands.AAA.gapOk, 'AAA in play');
assert(/ran/.test(D.cands.EEE.entered || ''), 'EEE skipped as a late chase');
const A = S.trades.find(t => t.sym === 'AAA'), B = S.trades.find(t => t.sym === 'BBB');
console.log(S.trades.map(t => `${t.sym} ${t.qty}@${t.fill} -> ${t.exitPx} ${t.why} ${t.status}`));
assert(A && A.status === 'closed' && A.why === '3:55 close' && A.exitPx > A.fill, 'AAA held to the close in profit');
assert(B && B.status === 'closed' && B.why === 'stop' && B.exitPx === 8.8, 'BBB stopped at the opening-range low');
const riskA = (A.fill - A.stop) * A.qty; assert(riskA <= 30.5 && riskA > 20, 'AAA sized at ~1% of $3,000 risk: ' + riskA);
const bk = SP.book(); console.log(bk); assert(bk.closed === 2 && Object.values(pos).every(q => !q), 'book flat at the end');
console.log('SUPPORT TEST PASSED');
