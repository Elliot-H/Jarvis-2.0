// Elis MODEL 2 "Support investing" (Owner 2026-12-07: "Trade strategy 1 is what Elis does now; the new one we call support
// investing, model #2, add it to Elis now"). Model 1 = Elis standard daily pick (elis-swing20.js), untouched.
// Model 3 = Rocket (research only). Paper only, its own virtual book (default $3,000).
//
// Rule = 5-minute opening range breakout, HOLD TO THE CLOSE, on "stocks in play" (Zarattini et al. 2024 style), as tested in
// tools/rk_daystrats.py on every gap-up day 2024-26 (filters picked on 2024; 2025/26 blind):
//   stock: prior close $1-20, opens >= +8% over the prior close, normal 50-day dollar volume <= ~$5.4M/day (log 15.5),
//          premarket (4:00-9:30) volume >= 5x its normal daily share volume (50-day $ volume / price)
//   buy:   first break above the 9:30-9:35 high, before 11:30
//   stop:  the 9:30-9:35 low (skipped if that is more than 20% below the entry)
//   size:  1% of the book at risk (a stop-out loses ~1%), capped by the book's cash; max 4 new trades a day
//   sell:  at 15:55 (winners run to the close)
// Backtest: +0.49 / +0.31 / +1.06 R per trade (2024 / 25 / 26), wins 29 / 28 / 50%, 5-9 trades a month, 0.4% cost included.
// PASS/FAIL set in advance: after 100 closed trades, pass if avg >= +0.15R and worst drop < 15%.
//
// Data (free Alpaca plan refuses SIP data newer than 15 min): movers from Massive's full snapshot, prior close / 50-day volume
// and premarket volume from Alpaca SIP history, live opening range and breakouts from Alpaca's real-time IEX feed.
// A stock already at >= 5x by ~9:10 is watched from 9:35; one that reaches 5x only by 9:30 is confirmed at 9:46 and then
// bought only if still within 5% of the breakout level. At 9:51 the opening range is corrected from SIP bars.
// Orders carry client_order_id elisp-YYYYMMDD-SYMBOL-*. OFF unless ELIS_SUPPORT=1 (see note at on()).
import fs from 'node:fs';
import path from 'node:path';
import * as E from './elis.js';
import * as L from './elis-learn.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'support-state.json');
export const RULES = { book: Number(process.env.ELIS_SUPPORT_BOOK || 3000), risk: 0.01, gap: 0.08, pmin: 1, pmax: 20, dvMax: Math.exp(15.5), rvol: 5,
  maxRisk: 0.20, maxDay: 4, lateChase: 0.05, entryEnd: 690, exitAt: 955, pass: { trades: 100, avgR: 0.15, maxDrop: 15 } };
const R_ = RULES;
// PAUSED 2026-12-07 23:59Z: honest rebuild (prior-day info only) is negative; the earlier +R came from a universe filtered on the
// gap day's own close (look-ahead). On only with ELIS_SUPPORT=1.
export const on = () => process.env.ELIS_SUPPORT === '1' && E.enabled() && E.BASE.includes('paper-api');
export const status = { lastTick: '', error: '', lastPublish: '' };
const load = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { trades: [], days: {} }; } };
const save = s => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF + '.tmp', JSON.stringify(s)); fs.renameSync(SF + '.tmp', SF); } catch (e) { E.noteOut('support save failed: ' + e.message); } };
const cid = (date, sym, tag) => `elisp-${date.replace(/-/g, '')}-${sym}-${tag}-${Date.now().toString(36).slice(-5)}`;
const r2 = x => Math.round(x * 100) / 100, r4 = x => Math.round(x * 1e4) / 1e4;
const MKEY = () => (process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || '').trim(), MBASE = () => process.env.MASSIVE_BASE || 'https://api.polygon.io';
const order = body => E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify(body) });
const iso = ms => new Date(ms).toISOString();
const px2 = p => (p >= 1 ? r2(p) : r4(p));

// ---------------- book ----------------
export function book(S = load()) {
  let eq = R_.book, open = 0, cost = 0, peak = R_.book, drop = 0; const closed = S.trades.filter(t => t.status === 'closed');
  for (const t of closed) { eq += (t.exitPx - t.fill) * t.qty; peak = Math.max(peak, eq); drop = Math.max(drop, 1 - eq / peak); }
  for (const t of S.trades) if (t.fill && t.status !== 'closed') { open++; cost += t.fill * t.qty; }
  const Rs = closed.map(t => (t.exitPx - t.fill) / Math.max(1e-9, t.fill - t.stop));
  const avgR = Rs.length ? Rs.reduce((a, b) => a + b, 0) / Rs.length : null;
  return { start: R_.book, equity: r2(eq), cash: r2(eq - cost), open, closed: closed.length, wins: closed.filter(t => t.exitPx > t.fill).length,
    avgR: avgR == null ? null : r2(avgR), worstDropPct: r2(drop * 100), pnl: r2(eq - R_.book),
    verdict: closed.length < R_.pass.trades ? `testing: ${closed.length}/${R_.pass.trades} trades` : (avgR >= R_.pass.avgR && drop * 100 < R_.pass.maxDrop ? 'PASS' : 'FAIL') };
}

// ---------------- data ----------------
async function multiBars(syms, tf, startMs, endMs, feed, extra = '') {
  const out = {};
  for (let i = 0; i < syms.length; i += 100) {
    let token = '';
    do {
      const q = new URLSearchParams({ symbols: syms.slice(i, i + 100).join(','), timeframe: tf, start: iso(startMs), end: iso(endMs), feed, limit: '10000', adjustment: 'split' });
      if (token) q.set('page_token', token);
      const j = await E.api(E.DATA, `/v2/stocks/bars?${q}${extra}`, {}, true);
      for (const [s, bs] of Object.entries(j.bars || {})) (out[s] ||= []).push(...bs);
      token = j.next_page_token || '';
    } while (token);
  }
  return out;
}
async function movers() {   // stocks trading >= +5% over the prior close premarket, priced $1-20 (Massive snapshot, ~15 min delayed)
  const set = new Map();
  if (MKEY()) try {
    const r = await fetch(`${MBASE()}/v2/snapshot/locale/us/markets/stocks/tickers?apiKey=${MKEY()}`, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`massive snapshot ${r.status}`);
    for (const t of (await r.json()).tickers || []) {
      const pc = t.prevDay?.c, p = t.lastTrade?.p || t.min?.c;
      if (/^[A-Z]{1,5}$/.test(t.ticker) && pc >= R_.pmin && pc <= R_.pmax && p && p / pc - 1 >= 0.05) set.set(t.ticker, { pc0: pc, pre: p });
    }
  } catch (e) { E.noteOut('support: ' + e.message); }
  if (set.size < 5) try {   // fallback: Alpaca's movers screener
    const m = await E.api(E.DATA, '/v1beta1/screener/stocks/movers?top=50');
    for (const x of m.gainers || []) if (x.price >= R_.pmin && x.price <= R_.pmax * 1.5 && x.percent_change >= 5 && !set.has(x.symbol)) set.set(x.symbol, { pc0: x.price / (1 + x.percent_change / 100), pre: x.price });
  } catch (e) { E.noteOut('support movers screener: ' + e.message); }
  return set;
}

// 9:20: build the day's candidate list with prior close, 50-day $ volume and premarket volume so far (SIP history)
async function prep(date, D) {
  const cal = await E.api(E.BASE, `/v2/calendar?start=${new Date(Date.parse(date) - 12 * 86400e3).toISOString().slice(0, 10)}&end=${date}`);
  const pdate = cal.map(c => c.date).filter(d => d < date).pop();
  const mv = await movers(), syms = [...mv.keys()]; D.movers = syms.length;
  if (!syms.length) return;
  const daily = await multiBars(syms, '1Day', Date.parse(pdate) - 90 * 86400e3, E.etMs(pdate, 1200), 'sip');
  const C = {};
  for (const s of syms) {
    const db = (daily[s] || []).filter(b => b.t.slice(0, 10) <= pdate).slice(-50); if (db.length < 20) continue;
    const pc = db.at(-1).c, dv = db.reduce((a, b) => a + b.v * b.c, 0) / db.length;
    if (pc < R_.pmin || pc > R_.pmax || dv > R_.dvMax || dv <= 0) continue;
    C[s] = { pc, dv: Math.round(dv), avgSh: Math.round(dv / pc), pre: mv.get(s).pre };
  }
  D.cands = C; await premarketVol(date, D, Math.min(Date.now() - 16 * 60e3, E.etMs(date, 570)));
}
async function premarketVol(date, D, endMs) {
  const syms = Object.keys(D.cands || {}); if (!syms.length) return;
  const pm = await multiBars(syms, '1Min', E.etMs(date, 240), endMs, 'sip');
  for (const s of syms) { const c = D.cands[s], v = (pm[s] || []).reduce((a, b) => a + b.v, 0); c.pv = v; c.rvol = r2(v / c.avgSh); c.pvTo = E.et(endMs).min; c.ok = c.rvol >= R_.rvol; }
}
async function openingRange(date, D, feed) {
  const syms = Object.keys(D.cands || {}).filter(s => !D.cands[s].entered); if (!syms.length) return;
  const b = await multiBars(syms, '1Min', E.etMs(date, 570), E.etMs(date, 575), feed);
  for (const s of syms) {
    const bs = b[s] || []; if (!bs.length) continue; const c = D.cands[s];
    c.or = { o: bs[0].o, h: Math.max(...bs.map(x => x.h)), l: Math.min(...bs.map(x => x.l)), feed };
    c.gap = r4(c.or.o / c.pc - 1); c.gapOk = c.gap >= R_.gap;
  }
}

// ---------------- trading ----------------
async function enter(S, date, s, c, px) {
  const bk = book(S), e = px, stop = c.or.l, risk = e - stop;
  if (risk <= 0 || risk / e > R_.maxRisk) { c.entered = 'skip: stop too far (' + Math.round(risk / e * 100) + '%)'; return; }
  const qty = Math.floor(Math.min(R_.risk * bk.equity / risk, bk.cash * 0.98 / e));
  if (qty < 1) { c.entered = 'skip: book too small'; return; }
  const o = await order({ symbol: s, qty: String(qty), side: 'buy', type: 'market', time_in_force: 'day', client_order_id: cid(date, s, 'buy') });
  c.entered = iso(Date.now());
  S.trades.push({ sym: s, day: date, qty, ref: e, stop, orH: c.or.h, orL: c.or.l, gap: c.gap, rvol: c.rvol, dv: c.dv, orderId: o.id, status: 'pending' });
}
async function manage(S, date, now) {
  for (const t of S.trades.filter(t => !['closed', 'skipped'].includes(t.status))) {
    try {
      if (t.status === 'pending') {
        const o = await E.api(E.BASE, `/v2/orders/${t.orderId}`);
        if (o.status === 'filled') {
          t.fill = +o.filled_avg_price; t.qty = +o.filled_qty; t.status = 'open'; t.rPerSh = r4(t.fill - t.stop);
          if (t.fill <= t.stop) { t.status = 'exit-now'; continue; }
          const st = await order({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'stop', stop_price: String(px2(t.stop)), time_in_force: 'day', client_order_id: cid(date, t.sym, 'stop') });
          t.stopId = st.id;
          await E.tellOut(`Elis Model 2 BUY ${t.sym}`, `${t.qty} sh at $${t.fill} (paper). Broke its first 5-min high $${px2(t.orH)}; gap +${Math.round(t.gap * 100)}%, premarket volume ${t.rvol}x normal. Stop $${px2(t.stop)} (risk ~1% of the Model 2 book). Sells at 3:55 PM.`);
        } else if (['canceled', 'expired', 'rejected'].includes(o.status)) { t.status = 'skipped'; t.why = 'buy ' + o.status; }
      } else if (t.status === 'open') {
        const o = t.stopId ? await E.api(E.BASE, `/v2/orders/${t.stopId}`) : null;
        if (o?.status === 'filled') { t.exitPx = +o.filled_avg_price; t.why = 'stop'; t.status = 'closed'; }
        else if (now.min >= R_.exitAt || t.day !== date || (o && ['canceled', 'expired', 'rejected'].includes(o.status))) t.status = 'exit-now';
      }
      if (t.status === 'exit-now') {
        if (t.stopId) { const o = await E.api(E.BASE, `/v2/orders/${t.stopId}`);
          if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.why = 'stop'; t.status = 'closed'; }
          else if (!['canceled', 'expired', 'rejected'].includes(o.status)) { await E.api(E.BASE, `/v2/orders/${t.stopId}`, { method: 'DELETE' }).catch(() => {}); continue; } }
        if (t.status === 'exit-now' && now.min >= 570 && now.min < 960) {
          const s = await order({ symbol: t.sym, qty: String(t.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(date, t.sym, 'out') });
          t.exitId = s.id; t.why = t.fill <= t.stop ? 'filled below stop' : '3:55 close'; t.status = 'selling';
        }
      } else if (t.status === 'selling') {
        const o = await E.api(E.BASE, `/v2/orders/${t.exitId}`);
        if (o.status === 'filled') { t.exitPx = +o.filled_avg_price; t.status = 'closed'; }
        else if (['canceled', 'expired', 'rejected'].includes(o.status)) t.status = 'exit-now';
      }
      if (t.status === 'closed' && !t.told) {
        t.told = true; const R = (t.exitPx - t.fill) / Math.max(1e-9, t.fill - t.stop), bk = book(S);
        await E.tellOut(`Elis Model 2 SOLD ${t.sym}`, `${t.why}: $${t.fill} -> $${t.exitPx} (${R >= 0 ? '+' : ''}${R.toFixed(2)}R, $${r2((t.exitPx - t.fill) * t.qty)}). Model 2 book $${bk.equity}, ${bk.closed} trades, avg ${bk.avgR}R (backtest +0.3 to +1.0R).`);
      }
    } catch (e) { E.noteOut(`support ${t.sym}: ${e.message}`); }
  }
}

async function tick() {
  const S = load();
  try {
    const now = E.et(), date = now.date; status.lastTick = iso(Date.now());
    if (!S.days[date]) { const cal = await E.api(E.BASE, `/v2/calendar?start=${date}&end=${date}`); S.days[date] = { trading: cal.some(c => c.date === date) }; }
    const D = S.days[date];
    if (D.trading) {
      if (now.min >= 560 && now.min < 690 && !D.prepped) { D.prepped = iso(Date.now()); await prep(date, D); }
      if (D.cands) {
        if (now.min >= 575 && !D.orIex && Date.now() >= E.etMs(date, 575) + 15e3) { D.orIex = true; await openingRange(date, D, 'iex'); }
        if (now.min >= 586 && !D.pvFull) { D.pvFull = true; await premarketVol(date, D, E.etMs(date, 570)); }
        if (now.min >= 591 && !D.orSip) { D.orSip = true; await openingRange(date, D, 'sip'); }
        // breakouts 9:35-11:30
        if (now.min >= 575 && now.min < R_.entryEnd) {
          const live = Object.entries(D.cands).filter(([, c]) => c.ok && c.gapOk && c.or && !c.entered);
          const n = S.trades.filter(t => t.day === date && t.status !== 'skipped').length;
          if (live.length && n < R_.maxDay) {
            const j = await E.api(E.DATA, `/v2/stocks/trades/latest?symbols=${live.map(([s]) => s).join(',')}&feed=iex`);
            const held = new Set((await E.api(E.BASE, '/v2/positions')).map(p => p.symbol)); let k = n;
            for (const [s, c] of live) {
              const p = j.trades?.[s]?.p; if (!p || k >= R_.maxDay) continue;
              if (!c.watchFrom) c.watchFrom = iso(Date.now());
              if (p > c.or.h) {
                if (held.has(s)) { c.entered = 'skip: already held by another model'; continue; }
                const late = Date.parse(c.watchFrom) > E.etMs(date, 576) + 60e3;   // confirmed after 9:36: no chasing
                if (late && !c.armed && p > c.or.h * (1 + R_.lateChase)) { c.entered = `skip: ran ${Math.round((p / c.or.h - 1) * 100)}% past the breakout before it was confirmed`; continue; }
                await enter(S, date, s, c, p); k++;
              } else c.armed = true;   // seen below the level: a later break is a real breakout
            }
          }
        }
      }
      if (now.min >= 600 && !D.noted) { D.noted = true; const ok = Object.entries(D.cands || {}).filter(([, c]) => c.ok && c.gapOk).map(([s]) => s);
        E.noteOut(`support ${date}: ${D.movers || 0} movers, ${Object.keys(D.cands || {}).length} small $1-20, in play: ${ok.join(', ') || 'none'}`); }
    }
    await manage(S, date, now);
    status.error = '';
  } catch (e) { status.error = e.message; } finally { save(S); }
}
let lastPub = 0;
async function publish() {
  if (Date.now() - lastPub < 15 * 60e3) return; lastPub = Date.now(); const S = load();
  const r = await L.publish('elis/support/status.json', JSON.stringify({ at: iso(Date.now()), rules: RULES, book: book(S), status, trades: S.trades.slice(-100), days: Object.fromEntries(Object.entries(S.days).slice(-5)) }, null, 1)).catch(e => e.message);
  status.lastPublish = `${iso(Date.now())} ${r}`; if (r !== 'ok') lastPub = 0;
}
let timer = null, busy = false;
export function start() {
  if (!on() || timer) return false;
  timer = setInterval(() => { if (busy) return; busy = true; tick().catch(() => {}).finally(() => { busy = false; }); publish().catch(() => {}); }, 15e3);
  E.noteOut(`Model 2 (support investing) online: paper book $${R_.book}, 1% risk per trade, 5-min ORB hold to close on stocks in play`);
  return true;
}
export const state = () => load();
export const _tick = () => tick();
export const summaryText = () => { const b = book(); return `Model 2 support investing: book $${b.equity} (start $${b.start}), ${b.closed} closed trades, ${b.wins} wins, avg ${b.avgR ?? '-'}R, worst drop ${b.worstDropPct}%, open ${b.open}. ${b.verdict}.`; };
