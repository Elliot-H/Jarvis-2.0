// Rocket 8 AM rule (Owner 2026-12-06: "news after the close or premarket, verify the setup, buy premarket, ride the open run").
// Paper only, its own virtual $3,000 book. Elis and the patient Rocket plan are untouched.
// Rule (tools/rk_overnight.py on 1-min data 2024-26): at 8:00 ET a stock has news since yesterday 16:00 ET, trades >= +10% over
// yesterday's close, and its 4:00-8:00 premarket volume is >= 2x its 20-day average daily volume (stocks >= $1, >= $300k/day).
// Buy premarket at 8:00 (limit last +1.5%, cancel if unfilled by 8:15), sell limit +20% (extended hours), else sell at 10:30.
// Backtest after 1.5% slippage + 2% cost: +1.8% / +3.5% / +2.8% per trade in 2024 / 2025 / 2026 (32 / 31 / 22 trades);
// best of ~900 variants tried, so part may be luck: this paper run is the real test.
// Orders carry client_order_id elisq-YYYYMMDD-SYMBOL-*. OFF by default (Owner 2026-12-06 21:44: "stop building"); on only with ELIS_ROCKET8=1.
import fs from 'node:fs';
import path from 'node:path';
import * as E from './elis.js';
import * as L from './elis-learn.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'rocket8-state.json');
const BOOK = Number(process.env.ELIS_ROCKET8_BOOK || 3000), FRAC = 0.10, MAX_DAY = 3, GAP = 0.10, PREVOL = 2, TGT = 0.20, SLIP = 0.015;
export const on = () => process.env.ELIS_ROCKET8 === '1' && E.enabled() && E.BASE.includes('paper-api');
export const status = { lastTick: '', error: '', lastScan: null, lastPublish: '' };
const load = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { trades: [], days: {} }; } };
const save = s => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF + '.tmp', JSON.stringify(s)); fs.renameSync(SF + '.tmp', SF); } catch (e) { E.noteOut('rocket8 save failed: ' + e.message); } };
const cid = (date, sym, tag) => `elisq-${date.replace(/-/g, '')}-${sym}-${tag}-${Date.now().toString(36).slice(-5)}`;
const r2 = x => Math.round(x * 100) / 100, pause = ms => new Promise(r => setTimeout(r, ms));
const MKEY = () => (process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || '').trim(), MBASE = () => process.env.MASSIVE_BASE || 'https://api.polygon.io';
const order = body => E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify(body) });

export function book(S = load()) {
  let cash = BOOK, open = 0; const closed = S.trades.filter(t => t.status === 'closed');
  for (const t of S.trades) { if (!t.fill) continue; cash -= t.fill * t.qty; if (t.status === 'closed') cash += t.exitPx * t.qty; else open++; }
  return { start: BOOK, cash: r2(cash), open, closed: closed.length, wins: closed.filter(t => t.exitPx > t.fill).length,
    avgPct: closed.length ? r2(closed.reduce((a, t) => a + (t.exitPx / t.fill - 1) * 100, 0) / closed.length) : null };
}

async function newsSince(sym, sinceIso) {   // Alpaca feed first, then Massive (the backtest used both)
  try { const j = await E.api(E.DATA, `/v1beta1/news?symbols=${sym}&start=${sinceIso}&limit=5`); if ((j.news || []).length) return j.news[0].headline || 'news'; } catch {}
  if (MKEY()) try {
    const r = await fetch(`${MBASE()}/v2/reference/news?ticker=${sym}&published_utc.gte=${sinceIso}&limit=5&apiKey=${MKEY()}`, { signal: AbortSignal.timeout(20000) });
    if (r.ok) { const j = await r.json(); if ((j.results || []).length) return j.results[0].title || 'news'; }
  } catch {}
  return null;
}

async function scan(date) {
  const assets = (await E.api(E.BASE, '/v2/assets?status=active&asset_class=us_equity')).filter(a => a.tradable && /^[A-Z]{1,5}$/.test(a.symbol)).map(a => a.symbol);
  const movers = [];
  for (let i = 0; i < assets.length; i += 400) {
    const snap = await E.api(E.DATA, `/v2/stocks/snapshots?symbols=${assets.slice(i, i + 400).join(',')}&feed=sip`, {}, true);
    for (const [s, x] of Object.entries(snap || {})) {
      const pc = x?.prevDailyBar?.c, px = x?.latestTrade?.p;
      if (pc >= 1 && px && px / pc - 1 >= GAP) movers.push({ s, pc, px });
    }
  }
  const startPre = new Date(E.etMs(date, 240)).toISOString(), now8 = new Date(E.etMs(date, 480)).toISOString();
  const cal = await E.api(E.BASE, `/v2/calendar?start=${new Date(Date.parse(date) - 12 * 86400e3).toISOString().slice(0, 10)}&end=${date}`);
  const pdate = cal.map(c => c.date).filter(d => d < date).pop(), prevClose = new Date(E.etMs(pdate, 960)).toISOString();
  const out = [];
  for (const m of movers) {
    try {
      const pre = await E.api(E.DATA, `/v2/stocks/${m.s}/bars?timeframe=1Min&start=${startPre}&end=${now8}&feed=sip&limit=10000`, {}, true);
      const pv = (pre.bars || []).reduce((a, b) => a + b.v, 0);
      const dstart = new Date(Date.parse(date) - 45 * 86400e3).toISOString().slice(0, 10);
      const day = await E.api(E.DATA, `/v2/stocks/${m.s}/bars?timeframe=1Day&start=${dstart}&end=${prevClose}&feed=sip&adjustment=split&limit=100`, {}, true);
      const db = (day.bars || []).slice(-20); if (db.length < 10) continue;
      const av = db.reduce((a, b) => a + b.v, 0) / db.length, adv = db.reduce((a, b) => a + b.v * b.c, 0) / db.length;
      m.prevol = r2(pv / av); m.adv = Math.round(adv);
      if (adv < 300e3 || m.prevol < PREVOL) { out.push({ ...m, ok: false }); continue; }
      m.news = await newsSince(m.s, prevClose); m.ok = !!m.news; out.push(m);
    } catch (e) { out.push({ ...m, ok: false, err: e.message.slice(0, 80) }); }
  }
  return { movers: movers.length, checked: out.length, setups: out.filter(x => x.ok).sort((a, b) => b.prevol - a.prevol), near: out.filter(x => !x.ok).slice(0, 15) };
}

async function tick() {
  const S = load();
  try {
    const now = E.et(), date = now.date; status.lastTick = new Date().toISOString();
    if (!S.days[date]) {
      const cal = await E.api(E.BASE, `/v2/calendar?start=${date}&end=${date}`);
      S.days[date] = { trading: cal.some(c => c.date === date) };
    }
    const D = S.days[date]; if (!D.trading) return;
    // 1) the 8:00 scan and premarket buys
    if (now.min >= 480 && now.min < 490 && !D.scanned) {
      D.scanned = new Date().toISOString();
      const r = await scan(date); status.lastScan = { date, ...r, setups: r.setups.map(x => x.s) }; D.scan = { movers: r.movers, setups: r.setups.map(x => `${x.s} +${Math.round((x.px / x.pc - 1) * 100)}% pv${x.prevol}x`) };
      const held = new Set((await E.api(E.BASE, '/v2/positions')).map(p => p.symbol));
      let n = 0;
      for (const x of r.setups) {
        if (n >= MAX_DAY || held.has(x.s)) continue;
        const bk = book(S), lim = r2(x.px * (1 + SLIP)), qty = Math.floor(Math.min(FRAC * (bk.cash + 0), bk.cash) / lim);
        if (qty < 1) continue;
        const o = await order({ symbol: x.s, qty: String(qty), side: 'buy', type: 'limit', limit_price: String(lim), time_in_force: 'day', extended_hours: true, client_order_id: cid(date, x.s, 'buy') });
        S.trades.push({ sym: x.s, day: date, qty, lim, ref: x.px, pc: x.pc, prevol: x.prevol, news: (x.news || '').slice(0, 120), orderId: o.id, status: 'pending' }); n++;
      }
      if (!r.setups.length) E.noteOut(`rocket8 ${date}: no setup (${r.movers} stocks up 10%+ premarket)`);
    }
    // 2) manage
    for (const t of S.trades.filter(t => t.day === date || !['closed', 'skipped'].includes(t.status))) {
      try {
        if (t.status === 'pending') {
          const o = await E.api(E.BASE, `/v2/orders/${t.orderId}`);
          if (o.status === 'filled' || (['canceled', 'expired'].includes(o.status) && +o.filled_qty > 0)) {
            t.fill = +o.filled_avg_price; t.qty = +o.filled_qty; t.status = 'open';
            const s = await order({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'limit', limit_price: String(r2(t.fill * (1 + TGT))), time_in_force: 'day', extended_hours: true, client_order_id: cid(date, t.sym, 'tgt') });
            t.tgtId = s.id;
            await E.tellOut(`Rocket 8AM BUY ${t.sym}`, `${t.qty} sh at $${t.fill} premarket (paper). Setup: +${Math.round((t.ref / t.pc - 1) * 100)}% premarket, ${t.prevol}x normal volume by 8:00, news: ${t.news}. Sells at +20% ($${r2(t.fill * (1 + TGT))}) or 10:30.`);
          } else if (['canceled', 'expired', 'rejected'].includes(o.status)) { t.status = 'skipped'; t.why = 'buy ' + o.status; }
          else if (now.min >= 495) { await E.api(E.BASE, `/v2/orders/${t.orderId}`, { method: 'DELETE' }).catch(() => {}); }
        } else if (t.status === 'open') {
          const o = await E.api(E.BASE, `/v2/orders/${t.tgtId}`);
          if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.why = '+20% target'; t.status = 'closed'; }
          else if (now.min >= 630 || t.day !== date) {   // 10:30: cancel the target, sell at market
            if (!['canceled', 'expired', 'filled'].includes(o.status)) { await E.api(E.BASE, `/v2/orders/${t.tgtId}`, { method: 'DELETE' }).catch(() => {}); await pause(1500); }
            const f = await E.api(E.BASE, `/v2/orders/${t.tgtId}`);
            if (f.status === 'filled') { t.exitPx = +f.filled_avg_price; t.why = '+20% target'; t.status = 'closed'; }
            else if (now.min >= 570 && now.min < 960) { const s = await order({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(date, t.sym, 'out') }); t.exitId = s.id; t.why = '10:30 exit'; t.status = 'selling'; }
          }
        } else if (t.status === 'selling') {
          const o = await E.api(E.BASE, `/v2/orders/${t.exitId}`);
          if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.status = 'closed'; }
          else if (['canceled', 'expired', 'rejected'].includes(o.status)) t.status = 'open';
        }
        if (t.status === 'closed' && !t.told) {
          t.told = true; const pct = (t.exitPx / t.fill - 1) * 100;
          await E.tellOut(`Rocket 8AM SOLD ${t.sym}`, `${t.why}: $${t.fill} -> $${t.exitPx} (${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%). 8AM book: ${book(S).closed} trades, avg ${book(S).avgPct}%.`);
        }
      } catch (e) { E.noteOut(`rocket8 ${t.sym}: ${e.message}`); }
    }
    status.error = '';
  } catch (e) { status.error = e.message; } finally { save(S); }
}
let lastPub = 0;
async function publish() {
  if (Date.now() - lastPub < 15 * 60e3) return; lastPub = Date.now(); const S = load();
  const r = await L.publish('elis/rocket8/status.json', JSON.stringify({ at: new Date().toISOString(), book: book(S), status, trades: S.trades.slice(-60), days: Object.fromEntries(Object.entries(S.days).slice(-10)) }, null, 1)).catch(e => e.message);
  status.lastPublish = `${new Date().toISOString()} ${r}`; if (r !== 'ok') lastPub = 0;
}
let timer = null, busy = false;
export function start() {
  if (!on() || timer) return false;
  timer = setInterval(() => { if (busy) return; busy = true; tick().catch(() => {}).finally(() => { busy = false; }); publish().catch(() => {}); }, 30e3);
  return true;
}
export const state = () => load();
