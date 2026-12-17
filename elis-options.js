// Elis Options (paper test, Owner 2026-12-05: "test this", the IG options-leverage idea). Paper only; ELIS_LIVE is never touched here.
// Backtest (tools/opt_test.py, Alpaca option bars 2024-2026, 1,322 Elis picks): an ~30-day at-the-money call bought on each Elis pick and
// sold when Elis sells the stock averaged +7 / +3 / +9% per trade at 2% fill cost each way, but ~0% at 5%. Fill cost decides it, so this
// sleeve's main job is to MEASURE real fills: every quote (bid/ask/mid) and fill is logged.
// Rules: when Elis swing20 buys a stock, buy 1 call on it at 9:45 ET (expiry 25-50 days out, strike nearest the price; bid > 0 and
// spread <= 10% of mid, else skip and log why; 2026-12-08: on the estimated (indicative) feed a 10-40% spread is tried anyway as a
// 'probe' at the mid, because those quotes look wider than the real market; probe fills show what the real cost is). Limit at mid, one reprice halfway to the ask after 2 min, cancel after 10 min.
// Sell when Elis's stock lot closes (limit at mid, market at 15:50 if unfilled), when the call reaches +100%, or 3 trading days before expiry.
// Virtual book: $3,000, each trade counts as 5% of the book (the backtest sizing); the real paper order is always 1 contract.
// Orders carry client_order_id elisx-YYYYMMDD-SYMBOL-*, so no other Elis code sees them.
import fs from 'node:fs';
import path from 'node:path';
import * as E from './elis.js';
import * as SW from './elis-swing20.js';
import * as L from './elis-learn.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'options-state.json');
const BOOK = Number(process.env.ELIS_OPT_BOOK || 3000), FRAC = Number(process.env.ELIS_OPT_FRAC || 0.05), MAXSPREAD = 0.10, PROBE_MAX = Number(process.env.ELIS_OPT_PROBE_MAX || 0.40);
// SHUT DOWN 2026-12-17 (Owner): 0 trades in 9 days; 4 mid-price probes never filled, spreads 54-174%. On again only with ELIS_OPTIONS=1.
export const on = () => process.env.ELIS_OPTIONS === '1' && E.enabled() && E.BASE.includes('paper-api');
export const status = { lastTick: '', error: '', check: null, lastPublish: '' };
const load = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { trades: [], quotes: [] }; } };
const save = s => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF + '.tmp', JSON.stringify(s)); fs.renameSync(SF + '.tmp', SF); } catch (e) { E.noteOut('options save failed: ' + e.message); } };
const addDays = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
const cid = (date, sym, tag) => `elisx-${date.replace(/-/g, '')}-${sym}-${tag}-${Date.now().toString(36).slice(-5)}`;
const r2 = x => Math.round(x * 100) / 100;

async function quote(sym) {
  // indicative feed works without the OPRA agreement (delayed/indicative prices); opra needs the agreement signed in the Alpaca dashboard
  for (const feed of ['opra', 'indicative']) {
    try { const j = await E.api(E.DATA, `/v1beta1/options/snapshots?symbols=${sym}&feed=${feed}`); const q = j.snapshots?.[sym]?.latestQuote;
      if (q) return { bid: +q.bp, ask: +q.ap, mid: (+q.bp + +q.ap) / 2, feed, t: q.t }; } catch (e) { status.lastQuoteError = `${feed}: ${e.message}`.slice(0, 200); }
  }
  return null;
}
async function chooseCall(sym, px, date) {
  const j = await E.api(E.BASE, `/v2/options/contracts?underlying_symbols=${sym}&status=active&type=call&expiration_date_gte=${addDays(date, 25)}&expiration_date_lte=${addDays(date, 50)}&strike_price_gte=${(px * 0.9).toFixed(2)}&strike_price_lte=${(px * 1.1).toFixed(2)}&limit=1000`);
  const cs = (j.option_contracts || []).filter(c => c.tradable !== false); if (!cs.length) return { why: 'no 25-50 day calls near the money' };
  const exp = [...new Set(cs.map(c => c.expiration_date))].sort()[0];
  const c = cs.filter(x => x.expiration_date === exp).sort((a, b) => Math.abs(a.strike_price - px) - Math.abs(b.strike_price - px))[0];
  const q = await quote(c.symbol); if (!q) return { why: `no quote for ${c.symbol} (${status.lastQuoteError || 'empty'})`, c };
  if (!(q.bid > 0)) return { why: `${c.symbol} bid is 0`, c, q };
  const spread = (q.ask - q.bid) / q.mid, probe = spread > MAXSPREAD && q.feed === 'indicative' && spread <= PROBE_MAX;
  if (spread > MAXSPREAD && !probe) return { why: `${c.symbol} spread ${(spread * 100).toFixed(0)}% of mid`, c, q };
  return { c, q, exp, probe };
}
export function book(S = load()) {
  let eq = BOOK; const closed = S.trades.filter(t => t.status === 'closed');
  for (const t of closed) eq *= 1 + FRAC * t.ret;
  const fills = S.trades.filter(t => t.fill && t.q0), cost = fills.map(t => (t.fill - t.q0.mid) / t.q0.mid);
  const exits = closed.filter(t => t.qx), xcost = exits.map(t => (t.qx.mid - t.exitPx) / t.qx.mid);
  const avg = a => a.length ? r2(a.reduce((x, y) => x + y, 0) / a.length * 100) : null;
  return { start: BOOK, equity: r2(eq), perTrade: `${FRAC * 100}% of the book (1 real contract)`, closed: closed.length, wins: closed.filter(t => t.ret > 0).length,
    open: S.trades.filter(t => ['open', 'pending', 'selling'].includes(t.status)).length, avgRet: avg(closed.map(t => t.ret)),
    fillCostVsMidPct: { buy: avg(cost), sell: avg(xcost), n: fills.length }, skipped: S.trades.filter(t => t.status === 'skipped').length };
}
async function placeBuy(S, t, date) {
  const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: t.contract, qty: '1', side: 'buy', type: 'limit', limit_price: t.limit.toFixed(2), time_in_force: 'day', client_order_id: cid(date, t.sym, 'buy') }) });
  t.orderId = o.id; t.placedAt = Date.now();
}
async function sell(S, t, date, why, market = false) {
  if (t.exitId) { try { await E.api(E.BASE, `/v2/orders/${t.exitId}`, { method: 'DELETE' }); } catch {} }
  const q = await quote(t.contract); t.qx = q; t.why = why;
  const body = market || !q || !(q.bid > 0) ? { type: 'market' } : { type: 'limit', limit_price: Math.max(0.01, q.mid).toFixed(2) };
  const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: t.contract, qty: String(t.qty), side: 'sell', time_in_force: 'day', client_order_id: cid(date, t.sym, market ? 'mkt' : 'sell'), ...body }) });
  t.exitId = o.id; t.status = 'selling'; t.sellAt = Date.now(); t.sellMarket = !!market;
}
async function tick() {
  const S = load();
  try {
    const c = await E.api(E.BASE, '/v2/clock'), now = E.et(), date = now.date; status.lastTick = new Date().toISOString();
    if (!c.is_open) { save(S); return; }
    const lots = SW.state().lots || [];
    // 1) new Elis buys today -> one call each, from 9:45
    if (now.min >= 9 * 60 + 45 && now.min < 15 * 60) for (const l of lots.filter(l => l.entryDay === date && ['open', 'pending'].includes(l.status))) {
      if (S.trades.some(t => t.sym === l.sym && t.entryDay === date)) continue;
      const t = { sym: l.sym, entryDay: date, stockFill: l.fill || l.refPx, status: 'skipped' }; S.trades.push(t);
      try { const ch = await chooseCall(l.sym, l.fill || l.refPx, date); t.q0 = ch.q; t.contract = ch.c?.symbol; t.strike = ch.c ? +ch.c.strike_price : null; t.exp = ch.exp || ch.c?.expiration_date; if (ch.probe) t.probe = true;
        S.quotes.push({ at: new Date().toISOString(), sym: t.contract || l.sym, q: ch.q || null, why: ch.why || 'ok' });
        if (ch.why) { t.why = ch.why; E.noteOut(`options ${l.sym}: skipped, ${ch.why}`); continue; }
        t.limit = r2(ch.q.mid); t.qty = 1; t.status = 'pending'; await placeBuy(S, t, date);
      } catch (e) { t.why = e.message.slice(0, 200); E.noteOut(`options ${l.sym}: ${e.message}`); }
    }
    for (const t of S.trades) {
      try {
        if (t.status === 'pending') {
          const o = await E.api(E.BASE, `/v2/orders/${t.orderId}`);
          if (o.status === 'filled') { t.fill = +o.filled_avg_price; t.qty = +o.filled_qty; t.status = 'open';
            await E.tellOut(`options BUY ${t.sym}`, `1 call ${t.contract} at $${t.fill} (mid was $${r2(t.q0.mid)}, bid ${t.q0.bid} / ask ${t.q0.ask}). Sells when Elis sells ${t.sym}, at +100%, or 3 days before expiry ${t.exp}.`); }
          else if (['canceled', 'expired', 'rejected'].includes(o.status)) { t.status = 'skipped'; t.why = 'buy ' + o.status; }
          else if (Date.now() - t.placedAt > 10 * 60e3) { await E.api(E.BASE, `/v2/orders/${t.orderId}`, { method: 'DELETE' }).catch(() => {}); t.status = 'skipped'; t.why = 'not filled at mid within 10 min'; }
          else if (!t.repriced && Date.now() - t.placedAt > 2 * 60e3) { const q = await quote(t.contract); if (q && q.ask > 0) { t.repriced = r2((q.mid + q.ask) / 2); await E.api(E.BASE, `/v2/orders/${t.orderId}`, { method: 'PATCH', body: JSON.stringify({ limit_price: t.repriced.toFixed(2) }) }).catch(e => E.noteOut(`options ${t.sym} reprice: ${e.message}`)); } else t.repriced = -1; }
        } else if (t.status === 'open') {
          const lot = lots.find(l => l.sym === t.sym && l.entryDay === t.entryDay);
          const q = await quote(t.contract); if (q) t.last = q;
          const daysLeft = (Date.parse(t.exp) - Date.parse(date)) / 86400e3;
          if (lot && lot.status === 'closed') await sell(S, t, date, `Elis sold ${t.sym} (${lot.why})`);
          else if (q && q.bid >= t.fill * 2) await sell(S, t, date, 'call up 100%');
          else if (daysLeft <= 4) await sell(S, t, date, 'expiry close');
        } else if (t.status === 'selling') {
          const o = await E.api(E.BASE, `/v2/orders/${t.exitId}`);
          if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.status = 'closed'; t.closedDay = date; t.ret = t.exitPx / t.fill - 1; t.pnl = r2((t.exitPx - t.fill) * 100 * t.qty);
            await E.tellOut(`options SOLD ${t.sym}`, `${t.why}: call ${t.fill} -> ${t.exitPx} (${(t.ret * 100).toFixed(0)}%, $${t.pnl} real paper). Virtual book $${book(S).equity}.`); }
          else if (!t.sellMarket && (now.min >= 15 * 60 + 50 || Date.now() - t.sellAt > 20 * 60e3)) await sell(S, t, date, t.why, true);
        }
      } catch (e) { E.noteOut(`options ${t.sym}: ${e.message}`); }
    }
    S.quotes = S.quotes.slice(-300); status.error = '';
  } catch (e) { status.error = e.message; } finally { save(S); }
}
let lastPub = 0;
async function publish() {
  if (Date.now() - lastPub < 15 * 60e3) return; lastPub = Date.now(); const S = load();
  const r = await L.publish('elis/options/status.json', JSON.stringify({ at: new Date().toISOString(), book: book(S), check: status.check, status, trades: S.trades.slice(-40), quotes: S.quotes.slice(-40) }, null, 1)).catch(e => e.message);
  status.lastPublish = `${new Date().toISOString()} ${r}`; if (r !== 'ok') lastPub = 0;
}
// startup check (no orders): options level on the account, a contract lookup and a quote on SPY
export async function check() {
  const out = {};
  try { const a = await E.api(E.BASE, '/v2/account'); Object.assign(out, { options_approved_level: a.options_approved_level, options_trading_level: a.options_trading_level, options_buying_power: a.options_buying_power }); } catch (e) { out.account = e.message; }
  try { const lt = await E.api(E.DATA, '/v2/stocks/SPY/trades/latest'); const ch = await chooseCall('SPY', +lt.trade.p, E.et().date); out.spy = ch.why ? { why: ch.why, q: ch.q } : { contract: ch.c.symbol, q: ch.q }; } catch (e) { out.spy = e.message; }
  try { const tr = await E.api(E.BASE, `/v2/options/contracts?underlying_symbols=SPY&limit=1`); out.contractsApi = (tr.option_contracts || []).length ? 'ok' : 'empty'; } catch (e) { out.contractsApi = e.message; }
  out.at = new Date().toISOString(); status.check = out; return out;
}
let timer = null;
export function start() {
  if (!on() || timer) return false;
  timer = setInterval(() => { tick().catch(() => {}); publish().catch(() => {}); }, 60e3);
  setTimeout(() => check().then(o => { E.noteOut('options check: ' + JSON.stringify(o).slice(0, 400)); lastPub = 0; return publish(); }).catch(e => E.noteOut('options check: ' + e.message)), 30e3);
  return true;
}
export const state = () => load();
