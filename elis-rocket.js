// Rocket (Owner 2026-12-04/05): the second process, hunting BIG winners (stocks that can triple). Paper only, its own virtual $3,000 book;
// Elis (swing20) is untouched. Morning alerts come from tools/rocket_live.py (GitHub Actions) -> elis/rocket/picks.json.
// PATIENT 3x PLAN (Owner 2026-12-05 23:17: "seek out 2x and 3x only, patiently wait for the perfect setup"):
//   buy only 'strong' alerts (top ~20% of Rocket alerts, about the top 0.04% of all daily scores), at the open after the alert day,
//   at most 2 new stocks a month and 8 open, never a stock bought in the last 30 days or held by Elis; size = 10% of the book.
//   Exit: sell at 3x the fill, or after 250 trading days. No stop (the backtest showed stops cut the runners before they ran).
//   Backtest (tools/rk_patient.py, walk-forward 2024-26, 2 seed sets): 25-42% of buys reached 3x (median 18-164 days); average per buy
//   +9..+70% per year; the losers mostly sit at -45..-90% after a year. 2026 buys are not finished yet.
// Orders carry client_order_id elisr-YYYYMMDD-SYMBOL-*, so no other Elis code touches them. Off switch: ELIS_ROCKET=0.
import fs from 'node:fs';
import path from 'node:path';
import * as E from './elis.js';
import * as SW from './elis-swing20.js';
import * as L from './elis-learn.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'rocket-state.json');
const BOOK = Number(process.env.ELIS_ROCKET_BOOK || 3000), FRAC = 0.10, PER_MONTH = 2, MAX_HOLD = 250, MAX_OPEN = 8, TARGET = 3;
const GH_REPO = () => process.env.GITHUB_REPO || 'Elliot-H/Jarvis-2.0';
export const on = () => process.env.ELIS_ROCKET !== '0' && E.enabled() && E.BASE.includes('paper-api');
export const status = { lastTick: '', error: '', picksDate: '', lastPublish: '' };
const load = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { trades: [], alerts: [], days: {} }; } };
const save = s => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF + '.tmp', JSON.stringify(s)); fs.renameSync(SF + '.tmp', SF); } catch (e) { E.noteOut('rocket save failed: ' + e.message); } };
const cid = (date, sym, tag) => `elisr-${date.replace(/-/g, '')}-${sym}-${tag}-${Date.now().toString(36).slice(-5)}`;
const r2 = x => Math.round(x * 100) / 100;
async function ghRaw(p) {
  const r = await fetch(`https://api.github.com/repos/${GH_REPO()}/contents/${p}?ref=elis-reports`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github.raw' }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`github ${r.status} ${p}`); return Buffer.from(await r.arrayBuffer());
}
async function lastPrice(sym) { const j = await E.api(E.DATA, `/v2/stocks/${sym}/trades/latest`); return +j.trade?.p || null; }
async function prevTradingDay(date) {
  const start = new Date(Date.parse(date) - 12 * 86400e3).toISOString().slice(0, 10);
  const cal = await E.api(E.BASE, `/v2/calendar?start=${start}&end=${date}`); const ds = cal.map(x => x.date).filter(d => d < date); return ds[ds.length - 1];
}
async function tradingDaysSince(from, to) { const cal = await E.api(E.BASE, `/v2/calendar?start=${from}&end=${to}`); return cal.map(x => x.date).filter(d => d > from && d <= to).length; }
export function book(S = load()) {
  let cash = BOOK; const open = [];
  for (const t of S.trades) {
    if (!t.fill) continue;
    cash -= t.fill * t.qty;
    if (t.status === 'closed') cash += t.exitPx * t.qty; else open.push(t);
  }
  const value = open.reduce((a, t) => a + (t.last || t.fill) * t.qty, 0), closed = S.trades.filter(t => t.status === 'closed');
  return { start: BOOK, cash: r2(cash), equity: r2(cash + value), open: open.length, closed: closed.length, wins: closed.filter(t => t.exitPx > t.fill).length,
    best: closed.length ? r2(Math.max(...closed.map(t => (t.exitPx / t.fill - 1) * 100))) : null, perTrade: '10% of the book', perMonth: PER_MONTH, maxOpen: MAX_OPEN, target: `${TARGET}x`, maxHoldDays: MAX_HOLD };
}
async function tick() {
  const S = load();
  try {
    const clk = await E.api(E.BASE, '/v2/clock'), now = E.et(), date = now.date; status.lastTick = new Date().toISOString();
    if (!clk.is_open) { save(S); return; }
    // 1) entries once per day from 9:31 (alerts made from yesterday's close)
    if (now.min >= 9 * 60 + 31 && now.min < 11 * 60 && !S.days[date]) {
      S.days[date] = { at: new Date().toISOString() };
      try {
        const P = JSON.parse((await ghRaw('elis/rocket/picks.json')).toString()); status.picksDate = P.date;
        const want = await prevTradingDay(date);
        if (P.date !== want) { S.days[date].why = `picks are for ${P.date}, expected ${want}`; E.noteOut(`rocket: ${S.days[date].why}`); }
        else {
          for (const a of P.alerts || []) S.alerts.push({ d: P.date, s: a.s, score: a.score, close: a.close });
          S.alerts = S.alerts.slice(-3000);
          const month = date.slice(0, 7), used = S.trades.filter(t => t.entryDay.slice(0, 7) === month && t.status !== 'skipped').length;
          const elisHeld = new Set((SW.state().lots || []).filter(l => ['open', 'pending'].includes(l.status)).map(l => l.sym));
          const recent = new Set(S.trades.filter(t => t.status !== 'skipped' && Date.parse(date) - Date.parse(t.entryDay) < 30 * 86400e3).map(t => t.sym));
          let slots = PER_MONTH - used; S.days[date].alerts = (P.alerts || []).length; S.days[date].slots = slots;
          if (process.env.ELIS_ROCKET_TRADE !== '1') { slots = 0; S.days[date].mode = 'watch only (2026-12-08 review: no honest edge; new buys only with ELIS_ROCKET_TRADE=1)'; }   // open lots are still managed below
          const openNow = S.trades.filter(t => ['open', 'pending', 'selling'].includes(t.status)).length; slots = Math.min(slots, MAX_OPEN - openNow);
          for (const a of (P.alerts || []).filter(x => x.strong).sort((x, y) => y.score - x.score)) {
            if (slots <= 0) break;
            if (elisHeld.has(a.s) || recent.has(a.s) || S.trades.some(t => t.sym === a.s && !['closed', 'skipped'].includes(t.status))) continue;
            const px = await lastPrice(a.s); const bk = book(S); const qty = Math.floor(Math.min(FRAC * bk.equity, bk.cash) / (px || 1e9));
            if (!px || qty < 1) { S.days[date].skip = `${a.s}: no price or too expensive`; continue; }
            const t = { sym: a.s, entryDay: date, alertDay: P.date, score: a.score, qty, status: 'pending', ref: px };
            const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: a.s, qty: String(qty), side: 'buy', type: 'market', time_in_force: 'day', client_order_id: cid(date, a.s, 'buy') }) });
            t.orderId = o.id; S.trades.push(t); slots--; recent.add(a.s);
          }
        }
      } catch (e) { S.days[date].error = e.message; E.noteOut('rocket entries: ' + e.message); }
    }
    // 2) manage
    for (const t of S.trades) {
      try {
        if (t.status === 'pending') {
          const o = await E.api(E.BASE, `/v2/orders/${t.orderId}`);
          if (o.status === 'filled') { t.fill = +o.filled_avg_price; t.qty = +o.filled_qty; t.peak = t.fill; t.status = 'open';
            await E.tellOut(`Perfect Storm BUY ${t.sym}`, `${t.qty} sh at $${t.fill} (paper, Rocket book, 10%). Patient plan: sells at 3x ($${r2(t.fill * TARGET)}) or after ${MAX_HOLD} trading days; no stop.`); }
          else if (['canceled', 'expired', 'rejected'].includes(o.status)) { t.status = 'skipped'; t.why = 'buy ' + o.status; }
        } else if (t.status === 'open') {
          const px = await lastPrice(t.sym); if (!px) continue;
          t.last = px; t.peak = Math.max(t.peak || t.fill, px);
          const held = await tradingDaysSince(t.entryDay, date);
          if (px >= TARGET * t.fill || held >= MAX_HOLD) {
            t.why = px >= TARGET * t.fill ? `hit the ${TARGET}x target` : `${MAX_HOLD}-day limit`;
            const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(date, t.sym, 'sell') }) });
            t.exitId = o.id; t.status = 'selling';
          }
        } else if (t.status === 'selling') {
          const o = await E.api(E.BASE, `/v2/orders/${t.exitId}`);
          if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.status = 'closed'; t.closedDay = date;
            const pct = (t.exitPx / t.fill - 1) * 100;
            await E.tellOut(`Perfect Storm SOLD ${t.sym}`, `${t.why}: $${t.fill} -> $${t.exitPx} (${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%, best price $${r2(t.peak)}). Rocket book $${book(S).equity}.`); }
          else if (['canceled', 'expired', 'rejected'].includes(o.status)) { t.status = 'open'; delete t.exitId; }
        }
      } catch (e) { E.noteOut(`rocket ${t.sym}: ${e.message}`); }
    }
    status.error = '';
  } catch (e) { status.error = e.message; } finally { save(S); }
}
let lastPub = 0;
async function publish() {
  if (Date.now() - lastPub < 15 * 60e3) return; lastPub = Date.now(); const S = load();
  const r = await L.publish('elis/rocket/status.json', JSON.stringify({ at: new Date().toISOString(), book: book(S), status, trades: S.trades.slice(-40), days: Object.fromEntries(Object.entries(S.days).slice(-10)), alerts: S.alerts.slice(-60) }, null, 1)).catch(e => e.message);
  status.lastPublish = `${new Date().toISOString()} ${r}`; if (r !== 'ok') lastPub = 0;
}
let timer = null;
export function start() {
  if (!on() || timer) return false;
  timer = setInterval(() => { tick().catch(() => {}); publish().catch(() => {}); }, 60e3);
  setTimeout(() => { lastPub = 0; publish().catch(() => {}); }, 45e3);
  return true;
}
export const state = () => load();
