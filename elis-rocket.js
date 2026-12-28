// Rocket (Owner 2026-12-04/05): the second process, hunting BIG winners (stocks that can triple). Paper only, its own virtual $3,000 book;
// Elis (swing20) is untouched. Morning alerts come from tools/rocket_live.py (GitHub Actions) -> elis/rocket/picks.json.
// PATIENT 3x PLAN (Owner 2026-12-05 23:17: "seek out 2x and 3x only, patiently wait for the perfect setup"):
//   buy only 'strong' alerts (top ~20% of Rocket alerts, about the top 0.04% of all daily scores), at the open after the alert day,
//   at most 2 new stocks a month and 8 open, never a stock bought in the last 30 days or held by Elis; size = 10% of the book.
//   Exit: sell at 3x the fill, or after 250 trading days. No stop (the backtest showed stops cut the runners before they ran).
//   Backtest (tools/rk_patient.py, walk-forward 2024-26, 2 seed sets): 25-42% of buys reached 3x (median 18-164 days); average per buy
//   +9..+70% per year; the losers mostly sit at -45..-90% after a year. 2026 buys are not finished yet.
// PERFECT STORM +25% PLAN (Owner OK 2026-12-08 19:20; replaces the patient 3x plan): buy alerts flagged 'buy' (top 40% of alerts, score >= the
//   99.92nd percentile; falls back to 'strong'), at the open after the alert day, at most 4 new stocks a week and 4 open, never a stock bought
//   in the last 30 days (unless still held) or held by Elis; size = 25% of the book. Exit: sell at +25% over the fill, or after 250 trading days. No stop (stops
//   at -10/-15/-25% cut the win rate to 29-49% and lost money in the backtest). Backtest (rk_gbm11_big3 sets 1/11, 2024-25, $3,000 start):
//   avg $6,810 a year (range $5,972-$7,812), 89% of trades won, ~20 trades a year; counting the 5 of 81 trades with a split-like price jump
//   as no gain: avg $5,639 (range $5,003-$6,474), 84% won. Risk: about 1 in 10 never reaches +25% and can lose most of its value.
// ADD ON REPEAT ALERT (Owner OK 2026-12-09): a held stock that gets a new buy alert gets one more 25% slice (max 2 per stock),
//   counted in the 4-a-week and 4-open limits; each slice sells on its own +25% from its own fill. Backtest: avg $6,818/yr vs $6,313, 26 of 28 adds won.
// TARGET SELL (Owner OK 2026-12-09): each slice gets a resting GTC limit sell at +25% from its fill as soon as it is open (a market sell after the
//   price got there filled CD at +20.8%). Before an add buy the held slice's sell order is cancelled (no crossing orders), then re-placed.
// Orders carry client_order_id elisr-YYYYMMDD-SYMBOL-*, so no other Elis code touches them. Off switch: ELIS_ROCKET=0.
import fs from 'node:fs';
import path from 'node:path';
import * as E from './elis.js';
import * as SW from './elis-swing20.js';
import * as NR from './elis-newsread.js';
import * as L from './elis-learn.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'rocket-state.json');
const BOOK = Number(process.env.ELIS_ROCKET_BOOK || 3000), FRAC = 0.25, PER_WEEK = 4, MAX_HOLD = 250, MAX_OPEN = 4, TARGET = 1.25;
const GH_REPO = () => process.env.GITHUB_REPO || 'Elliot-H/Jarvis-2.0';
export const on = () => process.env.ELIS_ROCKET !== '0' && E.enabled() && E.BASE.includes('paper-api');
export const status = { lastTick: '', error: '', picksDate: '', lastPublish: '' };
const load = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { trades: [], alerts: [], days: {} }; } };
const save = s => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF + '.tmp', JSON.stringify(s)); fs.renameSync(SF + '.tmp', SF); } catch (e) { E.noteOut('rocket save failed: ' + e.message); } };
const cid = (date, sym, tag) => `elisr-${date.replace(/-/g, '')}-${sym}-${tag}-${Date.now().toString(36).slice(-5)}`;
const r2 = x => Math.round(x * 100) / 100;
const lim = x => x >= 1 ? r2(x) : Math.round(x * 1e4) / 1e4;
const cancelTp = async t => { if (t.tpId) { await E.api(E.BASE, `/v2/orders/${t.tpId}`, { method: 'DELETE' }).catch(() => {}); delete t.tpId; } };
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
    best: closed.length ? r2(Math.max(...closed.map(t => (t.exitPx / t.fill - 1) * 100))) : null, perTrade: '25% of the book', perWeek: PER_WEEK, maxOpen: MAX_OPEN, target: `+${Math.round((TARGET - 1) * 100)}%`, maxHoldDays: MAX_HOLD };
}
async function tick() {
  const S = load();
  try {
    const clk = await E.api(E.BASE, '/v2/clock'), now = E.et(), date = now.date; status.lastTick = new Date().toISOString();
    if (!clk.is_open) { save(S); return; }
    // 1) entries once per day from 9:31 (alerts made from yesterday's close)
    if (now.min >= 9 * 60 + 31 && now.min < 11 * 60 && !S.days[date]?.v2) {
      S.days[date] = { ...(S.days[date] || {}), at: new Date().toISOString(), v2: true };
      try {
        const P = JSON.parse((await ghRaw('elis/rocket/picks.json')).toString()); status.picksDate = P.date;
        const want = await prevTradingDay(date);
        if (P.date !== want) { S.days[date].why = `picks are for ${P.date}, expected ${want}`; E.noteOut(`rocket: ${S.days[date].why}`); }
        else {
          for (const a of P.alerts || []) S.alerts.push({ d: P.date, s: a.s, score: a.score, close: a.close });
          S.alerts = S.alerts.slice(-3000);
          const wkOf = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
          const week = wkOf(date), used = S.trades.filter(t => wkOf(t.entryDay) === week && t.status !== 'skipped').length;
          const elisHeld = new Set((SW.state().lots || []).filter(l => ['open', 'pending'].includes(l.status)).map(l => l.sym));
          const recent = new Set(S.trades.filter(t => t.status !== 'skipped' && Date.parse(date) - Date.parse(t.entryDay) < 30 * 86400e3).map(t => t.sym));
          let slots = PER_WEEK - used; S.days[date].alerts = (P.alerts || []).length; S.days[date].slots = slots;
          if (process.env.ELIS_ROCKET_TRADE === '0') { slots = 0; S.days[date].mode = 'watch only (ELIS_ROCKET_TRADE=0)'; }   // open lots are still managed below
          const openNow = S.trades.filter(t => ['open', 'pending', 'selling'].includes(t.status)).length; slots = Math.min(slots, MAX_OPEN - openNow);
          for (const a of (P.alerts || []).filter(x => x.buy ?? x.strong).sort((x, y) => y.score - x.score)) {
            if (slots <= 0) break;
            const mine = S.trades.filter(t => t.sym === a.s && !['closed', 'skipped'].includes(t.status));
            if (elisHeld.has(a.s) || mine.length >= 2 || mine.some(t => t.entryDay === date || t.status !== 'open')) continue;
            if (recent.has(a.s) && !mine.length) continue;
            const ng = await NR.gate(a.s); if (!ng.ok) { S.days[date].newsSkip = [...(S.days[date].newsSkip || []), `${a.s}: ${ng.why}`]; E.noteOut(`rocket news skip ${a.s}: ${ng.why}`); continue; }
            const px = await lastPrice(a.s); const bk = book(S); const qty = Math.floor(Math.min(FRAC * bk.equity, bk.cash) / (px || 1e9));
            if (!px || qty < 1) { S.days[date].skip = `${a.s}: no price or too expensive`; continue; }
            for (const m of mine) await cancelTp(m);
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
            await E.tellOut(`Perfect Storm BUY ${t.sym}`, `${t.qty} sh at $${t.fill} (paper, 25% of the Perfect Storm book). Sells at +25% ($${r2(t.fill * TARGET)}) or after ${MAX_HOLD} trading days; no stop.`); }
          else if (['canceled', 'expired', 'rejected'].includes(o.status)) { t.status = 'skipped'; t.why = 'buy ' + o.status; }
        } else if (t.status === 'open') {
          const px = await lastPrice(t.sym); if (px) { t.last = px; t.peak = Math.max(t.peak || t.fill, px); }
          if (t.tpId) {
            const o = await E.api(E.BASE, `/v2/orders/${t.tpId}`);
            if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.status = 'closed'; t.closedDay = date; t.why = `hit the +${Math.round((TARGET - 1) * 100)}% target`; delete t.tpId;
              const pct = (t.exitPx / t.fill - 1) * 100;
              await E.tellOut(`Perfect Storm SOLD ${t.sym}`, `${t.why}: $${t.fill} -> $${t.exitPx} (${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%). Rocket book $${book(S).equity}.`); continue; }
            if (['canceled', 'expired', 'rejected'].includes(o.status)) delete t.tpId;
          }
          const nx = NR.exitWhy(t.sym);
          if (nx) { await cancelTp(t); t.why = `bad news: ${nx}`;
            const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(date, t.sym, 'news') }) });
            t.exitId = o.id; t.status = 'selling'; continue; }
          const held = await tradingDaysSince(t.entryDay, date);
          if (held >= MAX_HOLD) {
            await cancelTp(t); t.why = `${MAX_HOLD}-day limit`;
            const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(date, t.sym, 'sell') }) });
            t.exitId = o.id; t.status = 'selling';
          } else if (!t.tpId && !S.trades.some(x => x.sym === t.sym && x.status === 'pending')) {
            // resting sell at the target, so the sale fills at +25% or better instead of a market order after the price gets there
            const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'limit', limit_price: String(lim(t.fill * TARGET)), time_in_force: 'gtc', client_order_id: cid(date, t.sym, 'tp') }) });
            t.tpId = o.id;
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
  } catch (e) { status.error = e.message; } finally { try { const d_ = E.et().date; (S.daily ||= {})[d_] = book(S).equity; } catch {} save(S); }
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
// Jarvis Elis panel (2026-12-23): Perfect Storm book line next to Model 1 and Model 2
export function hudInfo() { const S = load(), B = book(S), days = Object.keys(S.daily || {}).sort();
  return { on: on(), start: B.start, equity: B.equity, lifetime: r2(B.equity - B.start), open: S.trades.filter(t => t.status === 'open').map(t => t.sym), closed: B.closed, wins: B.wins, series: days.map(d => ({ d, cum: r2(S.daily[d] - B.start) })) }; }
