// Elis MODEL 2 (Owner 2026-12-07 22:54: "a solid #2 model"; replaces the failed support-investing ORB). Paper only, own virtual book.
// Picks: tools/model2_live.py (GitHub Actions each weekday morning) -> elis/model2/picks.json, made from yesterday's close:
//   close $1-10, up >= 10%, 50d $ volume <= $20M, days-to-cover >= 5.3, market cap < ~$485M, float >= 74% of shares,
//   20-day volatility >= 6%, listed 3.5-9.2 years.
// Open check: skip if the stock opens 10%+ above or below yesterday's close, or has offering/dilution/reverse-split news since the close.
// Trade: buy at the open (9:31) 5% of the book, capped at 2% of the stock's 50-day $ volume; then a broker OCO (GTC):
//   sell limit at 2x the fill, stop at -30%. After 60 trading days: cancel the OCO and sell at market.
// Backtest (tools/storm_layer.py, 2022-26): +17.8% per trade, 2x hit 23%, stop 34%; 2025 (never used to choose) +18.5%, 2026 +6.3%.
// PASS/FAIL set in advance: after 50 closed trades, avg >= +5% per trade and worst book drop < 40%.
// Orders carry client_order_id elism-YYYYMMDD-SYMBOL-*. Off: ELIS_MODEL2=0.
import fs from 'node:fs';
import path from 'node:path';
import * as E from './elis.js';
import * as NR from './elis-newsread.js';
import * as L from './elis-learn.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'model2-state.json');
export const RULES = { book: Number(process.env.ELIS_MODEL2_BOOK || 3000), frac: 0.05, dvCap: 0.02, target: 2, stop: 0.30, holdDays: 60, maxOpen: 30, gapSkip: 0.10,
  pass: { trades: 50, avgPct: 5, maxDrop: 40 } };
const DILUTE = /offering|pricing of|priced .*(shares|units)|registered direct|private placement|at-the-market|warrants? to purchase|reverse (stock )?split/i;
const R_ = RULES, GH_REPO = () => process.env.GITHUB_REPO || 'Elliot-H/Jarvis-2.0';
export const on = () => process.env.ELIS_MODEL2 !== '0' && E.enabled() && E.BASE.includes('paper-api');
export const status = { lastTick: '', error: '', picksDate: '', lastPublish: '' };
const load = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { trades: [], days: {}, peak: R_.book, maxDrop: 0 }; } };
const save = s => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF + '.tmp', JSON.stringify(s)); fs.renameSync(SF + '.tmp', SF); } catch (e) { E.noteOut('model2 save failed: ' + e.message); } };
const cid = (date, sym, tag) => `elism-${date.replace(/-/g, '')}-${sym}-${tag}-${Date.now().toString(36).slice(-5)}`;
const r2 = x => Math.round(x * 100) / 100, px2 = p => (p >= 1 ? r2(p) : Math.round(p * 1e4) / 1e4);
const order = body => E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify(body) });
async function ghRaw(p) {
  const r = await fetch(`https://api.github.com/repos/${GH_REPO()}/contents/${p}?ref=elis-reports`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github.raw' }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`github ${r.status} ${p}`); return Buffer.from(await r.arrayBuffer());
}
async function prevTradingDay(date) {
  const cal = await E.api(E.BASE, `/v2/calendar?start=${new Date(Date.parse(date) - 12 * 86400e3).toISOString().slice(0, 10)}&end=${date}`);
  const ds = cal.map(x => x.date).filter(d => d < date); return ds[ds.length - 1];
}
async function tradingDaysSince(from, to) { const cal = await E.api(E.BASE, `/v2/calendar?start=${from}&end=${to}`); return cal.map(x => x.date).filter(d => d > from && d <= to).length; }

export function book(S = load()) {
  let cash = R_.book, value = 0; const closed = S.trades.filter(t => t.status === 'closed');
  for (const t of S.trades) { if (!t.fill) continue; cash -= t.fill * t.qty; if (t.status === 'closed') cash += t.exitPx * t.qty; else value += (t.last || t.fill) * t.qty; }
  const pcts = closed.map(t => (t.exitPx / t.fill - 1) * 100), avg = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null;
  return { start: R_.book, cash: r2(cash), equity: r2(cash + value), open: S.trades.filter(t => ['open', 'pending', 'selling'].includes(t.status)).length, closed: closed.length,
    wins: pcts.filter(p => p > 0).length, doubles: closed.filter(t => t.why === '2x target').length, avgPct: avg == null ? null : r2(avg), worstDropPct: r2((S.maxDrop || 0) * 100),
    verdict: closed.length < R_.pass.trades ? `testing: ${closed.length}/${R_.pass.trades} trades` : (avg >= R_.pass.avgPct && (S.maxDrop || 0) * 100 < R_.pass.maxDrop ? 'PASS' : 'FAIL') };
}

async function entries(S, date) {
  const D = S.days[date];
  const P = JSON.parse((await ghRaw('elis/model2/picks.json')).toString()); status.picksDate = P.date;
  const want = await prevTradingDay(date);
  if (P.date !== want) { D.why = `picks are for ${P.date}, expected ${want}`; E.noteOut('model2: ' + D.why); return; }
  D.picks = (P.picks || []).map(x => x.s);
  const held = new Set((await E.api(E.BASE, '/v2/positions')).map(p => p.symbol));
  for (const x of P.picks || []) {
    const bk = book(S);
    if (bk.open >= R_.maxOpen) { D.skip = (D.skip || '') + ` ${x.s}:max open`; continue; }
    if (held.has(x.s) || S.trades.some(t => t.sym === x.s && !['closed', 'skipped'].includes(t.status))) { D.skip = (D.skip || '') + ` ${x.s}:held`; continue; }
    const j = await E.api(E.DATA, `/v2/stocks/trades/latest?symbols=${x.s}&feed=iex`); const px = j.trades?.[x.s]?.p || x.close;
    // premarket/open check (Owner 2026-12-07): skip if it opens 10%+ away from yesterday's close (backtest: those buys average -9% and -1%)
    // or if overnight news is a stock offering / dilution
    const gap = px / x.close - 1;
    if (gap <= -R_.gapSkip || gap >= R_.gapSkip) { D.skip = (D.skip || '') + ` ${x.s}:opened ${gap >= 0 ? '+' : ''}${Math.round(gap * 100)}%`; continue; }
    try { const n = await E.api(E.DATA, `/v1beta1/news?symbols=${x.s}&start=${new Date(E.etMs(P.date, 16 * 60)).toISOString()}&limit=20`);
      const bad = (n.news || []).find(h => DILUTE.test(h.headline || ''));
      if (bad) { D.skip = (D.skip || '') + ` ${x.s}:offering news`; E.noteOut(`model2 skip ${x.s}: ${bad.headline}`); continue; } } catch {}
    const ng = await NR.gate(x.s); if (!ng.ok) { D.skip = (D.skip || '') + ` ${x.s}:bad news`; E.noteOut(`model2 news skip ${x.s}: ${ng.why}`); continue; }
    const amt = Math.min(R_.frac * bk.equity, R_.dvCap * (x.dv50 || 0), bk.cash), qty = Math.floor(amt / px);
    if (qty < 1) { D.skip = (D.skip || '') + ` ${x.s}:too small`; continue; }
    const o = await order({ symbol: x.s, qty: String(qty), side: 'buy', type: 'market', time_in_force: 'day', client_order_id: cid(date, x.s, 'buy') });
    S.trades.push({ sym: x.s, entryDay: date, alertDay: P.date, qty, ref: px, setup: x, orderId: o.id, status: 'pending' });
  }
}

async function manage(S, date, now) {
  for (const t of S.trades.filter(t => !['closed', 'skipped'].includes(t.status))) {
    try {
      if (t.status === 'pending') {
        const o = await E.api(E.BASE, `/v2/orders/${t.orderId}`);
        if (o.status === 'filled') {
          t.fill = +o.filled_avg_price; t.qty = +o.filled_qty; t.status = 'open'; t.last = t.fill;
          const oco = await order({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'limit', time_in_force: 'gtc', order_class: 'oco',
            take_profit: { limit_price: String(px2(t.fill * R_.target)) }, stop_loss: { stop_price: String(px2(t.fill * (1 - R_.stop))) }, client_order_id: cid(date, t.sym, 'oco') });
          t.ocoId = oco.id;
          const s = t.setup || {};
          await E.tellOut(`Elis Model 2 BUY ${t.sym}`, `${t.qty} sh at $${t.fill} (paper). Yesterday +${Math.round((s.up || 0) * 100)}%, days-to-cover ${s.dtc}, market cap $${Math.round((s.mcap || 0) / 1e6)}M. Sells at 2x ($${px2(t.fill * 2)}), stop $${px2(t.fill * 0.7)}, or after ${R_.holdDays} trading days.`);
        } else if (['canceled', 'expired', 'rejected'].includes(o.status)) { t.status = 'skipped'; t.why = 'buy ' + o.status; }
      } else if (t.status === 'open') {
        const o = await E.api(E.BASE, `/v2/orders/${t.ocoId}?nested=true`);
        const legs = [o, ...(o.legs || [])], hit = legs.find(x => x.status === 'filled');
        if (hit) { t.exitPx = +hit.filled_avg_price; t.why = hit.type === 'limit' ? '2x target' : '-30% stop'; t.status = 'closed'; t.closedDay = date; }
        else if (legs.every(x => ['canceled', 'expired', 'rejected'].includes(x.status))) t.status = 'sell-now';
        else if (NR.exitWhy(t.sym)) { await E.api(E.BASE, `/v2/orders/${t.ocoId}`, { method: 'DELETE' }).catch(() => {}); t.status = 'sell-now'; t.why = `bad news: ${NR.exitWhy(t.sym)}`; }
        else {
          if (!t.lastPxAt || Date.now() - t.lastPxAt > 15 * 60e3) { const j = await E.api(E.DATA, `/v2/stocks/trades/latest?symbols=${t.sym}&feed=iex`); t.last = j.trades?.[t.sym]?.p || t.last; t.lastPxAt = Date.now(); }
          if (now.min >= 15 * 60 + 50 && !t.daysChecked?.startsWith(date)) { t.daysChecked = date; t.held = await tradingDaysSince(t.entryDay, date);
            if (t.held >= R_.holdDays) { await E.api(E.BASE, `/v2/orders/${t.ocoId}`, { method: 'DELETE' }).catch(() => {}); t.status = 'sell-now'; t.why = `${R_.holdDays}-day limit`; } }
        }
      }
      if (t.status === 'sell-now' && t.ocoId && !t.ocoChecked) {   // never sell twice: make sure no OCO leg filled while it was being canceled
        const o = await E.api(E.BASE, `/v2/orders/${t.ocoId}?nested=true`), hit = [o, ...(o.legs || [])].find(x => x.status === 'filled');
        if (hit) { t.exitPx = +hit.filled_avg_price; t.why = hit.type === 'limit' ? '2x target' : '-30% stop'; t.status = 'closed'; t.closedDay = date; }
        else if (![o, ...(o.legs || [])].every(x => ['canceled', 'expired', 'rejected'].includes(x.status))) continue;   // cancel still pending
        t.ocoChecked = true;
      }
      if (t.status === 'sell-now' && now.min >= 570 && now.min < 958) {
        const o = await order({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(date, t.sym, 'out') });
        t.exitId = o.id; t.status = 'selling'; t.why ||= 'exit';
      } else if (t.status === 'selling') {
        const o = await E.api(E.BASE, `/v2/orders/${t.exitId}`);
        if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.status = 'closed'; t.closedDay = date; }
        else if (['canceled', 'expired', 'rejected'].includes(o.status)) t.status = 'sell-now';
      }
      if (t.status === 'closed' && !t.told) {
        t.told = true; const pct = (t.exitPx / t.fill - 1) * 100, bk = book(S);
        await E.tellOut(`Elis Model 2 SOLD ${t.sym}`, `${t.why}: $${t.fill} -> $${t.exitPx} (${pct >= 0 ? '+' : ''}${pct.toFixed(0)}%). Model 2 book $${bk.equity}, ${bk.closed} trades, avg ${bk.avgPct}% (backtest about +18%).`);
      }
    } catch (e) { E.noteOut(`model2 ${t.sym}: ${e.message}`); }
  }
}

async function tick() {
  const S = load();
  try {
    const clk = await E.api(E.BASE, '/v2/clock'), now = E.et(), date = now.date; status.lastTick = new Date().toISOString();
    // 8:30 premarket heads-up: today's setups (picks from yesterday's close) and how each is trading premarket
    if (!clk.is_open && now.min >= 8 * 60 + 30 && now.min < 9 * 60 + 25 && !(S.pre || {})[date]) {
      S.pre = { ...(S.pre || {}), [date]: new Date().toISOString() };
      try {
        const P = JSON.parse((await ghRaw('elis/model2/picks.json')).toString()), want = await prevTradingDay(date);
        if (P.date === want && (P.picks || []).length) {
          const syms = P.picks.map(x => x.s), j = await E.api(E.DATA, `/v2/stocks/trades/latest?symbols=${syms.join(',')}&feed=iex`).catch(() => ({}));
          const lines = P.picks.map(x => { const p = j.trades?.[x.s]?.p; const g = p ? p / x.close - 1 : null;
            return `${x.s} (yesterday +${Math.round(x.up * 100)}%)${g == null ? '' : `, premarket ${g >= 0 ? '+' : ''}${Math.round(g * 100)}%${Math.abs(g) >= R_.gapSkip ? ' -> will skip' : ''}`}`; });
          await E.tellOut('Elis Model 2 premarket', `Setups for today: ${lines.join('; ')}. Buys at 9:31 if each opens within 10% of yesterday's close and has no offering news.`);
        }
      } catch (e) { E.noteOut('model2 premarket: ' + e.message); }
    }
    if (!clk.is_open) return;
    if (now.min >= 9 * 60 + 31 && now.min < 11 * 60 && !S.days[date]) {
      S.days[date] = { at: new Date().toISOString() };
      try { await entries(S, date); } catch (e) { S.days[date].error = e.message; E.noteOut('model2 entries: ' + e.message); }
      S.days = Object.fromEntries(Object.entries(S.days).slice(-40));
    }
    await manage(S, date, now);
    const eq = book(S).equity; S.peak = Math.max(S.peak || R_.book, eq); S.maxDrop = Math.max(S.maxDrop || 0, 1 - eq / S.peak);
    S.daily = { ...(S.daily || {}), [date]: eq };
    status.error = '';
  } catch (e) { status.error = e.message; } finally { save(S); }
}
let lastPub = 0;
async function publish() {
  if (Date.now() - lastPub < 15 * 60e3) return; lastPub = Date.now(); const S = load();
  const r = await L.publish('elis/model2/status.json', JSON.stringify({ at: new Date().toISOString(), rules: RULES, book: book(S), status, trades: S.trades.slice(-60), days: Object.fromEntries(Object.entries(S.days).slice(-10)) }, null, 1)).catch(e => e.message);
  status.lastPublish = `${new Date().toISOString()} ${r}`; if (r !== 'ok') lastPub = 0;
}
let timer = null, busy = false;
export function start() {
  if (!on() || timer) return false;
  timer = setInterval(() => { if (busy) return; busy = true; tick().catch(() => {}).finally(() => { busy = false; }); publish().catch(() => {}); }, 60e3);
  setTimeout(() => { lastPub = 0; publish().catch(() => {}); }, 45e3);
  return true;
}
export const state = () => load();
// for the Jarvis ELIS panel (sent with Model 1's HUD message)
export function hudInfo() {
  const S = load(), B = book(S), days = Object.keys(S.daily || {}).sort();
  return { on: on(), start: R_.book, equity: B.equity, lifetime: r2(B.equity - R_.book), open: S.trades.filter(t => ['open', 'pending', 'selling'].includes(t.status)).map(t => t.sym),
    closed: B.closed, doubles: B.doubles, wins: B.wins, avgPct: B.avgPct, verdict: B.verdict, series: days.map(d => ({ d, cum: r2(S.daily[d] - R_.book) })) };
}
export const _tick = () => tick();
export const summaryText = () => { const b = book(); return `Model 2: book $${b.equity} (start $${b.start}), ${b.open} open, ${b.closed} closed, ${b.doubles} hit 2x, avg ${b.avgPct ?? '-'}% per trade, worst drop ${b.worstDropPct}%. ${b.verdict}.`; };
