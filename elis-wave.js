// Elis "Wave": opening-wave day trading on Stocks in Play (Owner's request 2026-11-23, paper, 100% automated).
// Model: Zarattini, Barbon & Aziz (2024) "A Profitable Day Trading Strategy For The U.S. Equity Market" (5-minute
// Opening Range Breakout on Stocks in Play), plus the Owner's own pre-market routine (news + pre-market movement, top 3).
//   ~09:15 ET  build the day's universe: Alpaca most-actives + top movers + symbols in the last 18 h of news + a liquid core list.
//              Keep price > $5, 14-day avg volume >= 1M, 14-day ATR > $0.50. Load each one's average first-5-minute volume (14 days).
//   09:35      Stocks in Play = first 5-min bar volume / its 14-day average (Relative Volume) >= 100%.
//              Score = RVOL x 1.25 if it has fresh news. Pick the top ELIS_WAVE_PICKS (default 3).
//              Direction = colour of the first 5-min candle (green long, red short, doji skipped).
//   09:35-11:00 Enter when price breaks the opening-range high (long) / low (short): market order + protective stop
//              at entry -/+ 10% of the 14-day ATR (the paper's stop). 1% account risk per trade, exposure capped by buying power.
//   Exit (context-driven, Owner 2026-11-23: "3:55 loses the wave unless the stock is winning all day"):
//              - after +1R the stop moves to break-even, then trails 1R behind the best price;
//              - 11:00 keep-or-sell: keep only if >= +1R, on the right side of VWAP and the last 30 min still move its way;
//              - runners: trailing stop, out on a 1-min close back through VWAP; everything flat by 15:55.
//              ELIS_WAVE_EXIT=HH:MM replaces this with a plain timed exit (the paper exits at the close).
// Orders carry client_order_id elisw-YYYYMMDD-SYMBOL-*, so the ELIS panel counts them and nothing else is touched.
import * as E from './elis.js';
import * as L from './elis-learn.js';
import * as RD from './elis-read.js';
import * as C from './elis-context.js';
import * as PV from './elis-pivot.js';
import * as JS from './elis-jumps.js';
import * as OOS from './elis-oos.js';
import * as WHY from './elis-why.js';
import * as BL from './elis-blind.js';
import * as HUNT from './elis-hunt.js';
import * as WALK from './elis-walk.js';
import * as IPO from './elis-ipo.js';
import * as DBN from './elis-databento.js';
import * as SIM from './elis-sim.js';
import * as DBARS from './elis-dailybars.js';
import * as NEWS from './elis-news.js';

const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const hm = (v, d) => { const m = String(v || '').match(/^(\d{1,2}):(\d{2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : d; };
const env = process.env;
export const W = {
  picks: num(env.ELIS_WAVE_PICKS, 3),
  riskPct: num(env.ELIS_WAVE_RISK_PCT, 1),
  stopAtr: num(env.ELIS_WAVE_STOP_ATR, 0.10),
  minPrice: 5, minAvgVol: 1e6, minAtr: 0.5, minRvol: 1, newsBoost: 1.25, mult: {}, emult: {}, entryGate: 0, newsExit: true, marketExit: 0, pivotExit: 0, pivotTable: null,
  scanAt: 9 * 60 + 15, orbEnd: 9 * 60 + 35, entryEnd: hm(env.ELIS_WAVE_ENTRY_END, 11 * 60),
  decideAt: hm(env.ELIS_WAVE_DECIDE, 11 * 60),            // keep-or-sell check (context exit); ELIS_WAVE_EXIT=HH:MM forces a plain timed exit instead
  exitAt: hm(env.ELIS_WAVE_EXIT, 15 * 60 + 55), smartExit: !hm(env.ELIS_WAVE_EXIT, 0), keepMinR: num(env.ELIS_WAVE_KEEP_R, 1), trailR: num(env.ELIS_WAVE_TRAIL_R, 1),
  allowShort: !/^(0|false)$/i.test(String(env.ELIS_WAVE_SHORT || '').trim())
};
// Liquid core: large caps that are often "in play" (earnings, news). Screeners and news add the day's movers on top.
export const CORE = 'AAPL MSFT NVDA AMZN GOOGL META TSLA AMD AVGO NFLX ORCL CRM ADBE INTC MU QCOM TXN AMAT LRCX KLAC MRVL ARM SMCI PLTR SNOW CRWD PANW NET DDOG ZS SHOP UBER LYFT ABNB DASH COIN HOOD SQ PYPL SOFI AFRM RIVN LCID NIO F GM BA DAL UAL AAL CCL RCL NCLH DIS WBD PARA ROKU SPOT PINS SNAP RBLX U TTD JPM BAC C WFC GS MS SCHW XOM CVX OXY SLB HAL COP DVN MRNA PFE BNTX JNJ LLY ABBV MRK BMY GILD AMGN REGN VRTX BIIB CVS UNH HUM WMT TGT COST HD LOW NKE SBUX MCD CMG LULU DKNG PENN MARA RIOT MSTR CLSK BABA JD PDD BIDU SE TSM ASML DELL HPQ WDC STX ON MCHP NXPI ENPH FSLR RUN PLUG CHPT GME AMC'.split(' ');
const CATALYST = /\b(fda|approv|clearance|phase|trial|earnings|beats?|revenue|guidance|raises?|upgrade|downgrade|contract|award|partnership|acqui|merger|buyout|ipo|launch|record|patent|settle|lawsuit|sec |investigat)/i;

const S = { day: null, lastMinute: -1, universe: null, info: {}, picks: [], trades: {}, flattened: false, scanned: false, picked: false, lastErr: null, log: [] };
const note = m => { S.log.unshift(`${new Date().toISOString().slice(11, 16)}Z ${m}`); S.log.length = Math.min(S.log.length, 30); E.noteOut('wave: ' + m); };
const tag = (date, sym) => `elisw-${date.replace(/-/g, '')}-${sym}`;
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const q = o => new URLSearchParams(o).toString();

async function multiBars(symbols, timeframe, startMs, endMs, feed) {
  const out = {};
  for (const part of chunk(symbols, 100)) {
    let token = '';
    do {
      const p = { symbols: part.join(','), timeframe, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(), feed, limit: '10000', adjustment: 'split' };
      if (token) p.page_token = token;
      const j = await E.api(E.DATA, `/v2/stocks/bars?${q(p)}`);
      for (const [s, arr] of Object.entries(j.bars || {})) (out[s] ||= []).push(...arr.map(b => ({ t: Date.parse(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })));
      token = j.next_page_token || '';
    } while (token);
  }
  return out;
}
const atr14 = d => { const tr = d.slice(1).map((b, i) => Math.max(b.h - b.l, Math.abs(b.h - d[i].c), Math.abs(b.l - d[i].c))); const x = tr.slice(-14); return x.length ? x.reduce((a, b) => a + b, 0) / x.length : 0; };

// ---- pre-open scan: universe + daily stats + 14-day average opening-5-minute volume (IEX, same feed as the live bar)
async function scan(date) {
  const lp = L.params(); for (const k of ['picks', 'stopAtr', 'trailR', 'keepMinR', 'entryEnd', 'minRvol', 'mult', 'emult', 'entryGate', 'newsExit', 'marketExit', 'skip', 'exitMode', 'pivotExit', 'pivotTable']) if (lp[k] !== undefined) W[k] = lp[k];
  const syms = new Set(CORE), news = {};
  try { const a = await E.api(E.DATA, '/v1beta1/screener/stocks/most-actives?by=volume&top=100'); for (const x of a.most_actives || []) syms.add(x.symbol); } catch (e) { note('most-actives unavailable: ' + e.message); }
  try { const m = await E.api(E.DATA, '/v1beta1/screener/stocks/movers?top=50'); for (const x of [...(m.gainers || []), ...(m.losers || [])]) syms.add(x.symbol); } catch (e) { note('movers unavailable: ' + e.message); }
  try {
    let token = '', pages = 0;
    do {
      const j = await E.api(E.DATA, `/v1beta1/news?${q({ start: new Date(Date.now() - 18 * 3600e3).toISOString(), limit: '50', sort: 'desc', ...(token ? { page_token: token } : {}) })}`);
      for (const n of j.news || []) for (const s of n.symbols || []) { syms.add(s); (news[s] ||= []).push(n.headline); }
      token = j.next_page_token || ''; pages++;
    } while (token && pages < 6);
  } catch (e) { note('news unavailable: ' + e.message); }
  const list = [...syms].filter(s => /^[A-Z]{1,5}$/.test(s) && s !== E.CFG.symbol);
  const daily = await multiBars(list, '1Day', Date.now() - 100 * 86400e3, E.etMs(date, 0), 'sip');
  S.closes = Object.fromEntries(Object.entries(daily).map(([s, arr]) => [s, Object.fromEntries(arr.map(b => [new Date(b.t).toISOString().slice(0, 10), b.c]))]));
  try { S.etfDaily = await C.dailyCloses(C.ETFS, new Date(Date.now() - 100 * 86400e3).toISOString().slice(0, 10), new Date(E.etMs(date, 0) - 1).toISOString().slice(0, 10)); } catch (e) { S.etfDaily = {}; note('ETF dailies unavailable: ' + e.message); }
  S.buzz = await C.buzzNow().catch(() => null); note(`context: ${Object.keys(S.etfDaily).length} ETFs, Reddit buzz ${S.buzz ? Object.keys(S.buzz).length + ' tickers' : 'unavailable'}`);
  const info = {};
  for (const s of list) {
    const d = daily[s] || []; if (d.length < 15) continue;
    const last14 = d.slice(-14), avgVol = last14.reduce((a, b) => a + b.v, 0) / 14, atr = atr14(d), close = d.at(-1).c;
    if (close < W.minPrice || avgVol < W.minAvgVol || atr <= W.minAtr) continue;
    const hl = (news[s] || []).find(h => CATALYST.test(h)) || (news[s] || [])[0] || '';
    info[s] = { prevClose: close, avgVol, atr, news: !!news[s], headline: hl, headlines: (news[s] || []).slice(0, 6) };
  }
  // 14-day average first-5-minute volume, one request window per past session
  const cal = await E.api(E.BASE, `/v2/calendar?${q({ start: new Date(Date.now() - 30 * 86400e3).toISOString().slice(0, 10), end: date })}`);
  const past = cal.map(c => c.date).filter(d => d < date).slice(-14), ok = Object.keys(info), sum = {}, cnt = {};
  for (const d of past) {
    const b = await multiBars(ok, '5Min', E.etMs(d, 570), E.etMs(d, 575), 'iex');
    for (const [s, arr] of Object.entries(b)) if (arr[0]) { sum[s] = (sum[s] || 0) + arr[0].v; cnt[s] = (cnt[s] || 0) + 1; }
  }
  for (const s of ok) if (cnt[s] >= 10) info[s].avgOpenVol = sum[s] / cnt[s]; else delete info[s];
  S.info = info; S.scanned = true;
  note(`scan: ${list.length} symbols, ${Object.keys(info).length} pass price/volume/ATR`);
}

// ---- 09:35: rank by opening Relative Volume, pick the top N
export function rank(info, firstBars, w = W, spyDir = null) { return rankAll(info, firstBars, w, spyDir).slice(0, w.picks); }
export function rankAll(info, firstBars, w = W, spyDir = null, ctxFn = null) {
  const c = [];
  for (const [s, b] of Object.entries(firstBars)) {
    const i = info[s]; if (!i || !b || !i.avgOpenVol) continue;
    const rvol = b.v / i.avgOpenVol; if (rvol < w.minRvol || b.o < w.minPrice) continue;
    const dir = b.c > b.o ? 'long' : b.c < b.o ? 'short' : null; if (!dir || (dir === 'short' && !w.allowShort)) continue;
    const x = { sym: s, dir, rvol: Math.round(rvol * 100) / 100, orHigh: Math.round(b.h * 100) / 100, orLow: Math.round(b.l * 100) / 100, open: b.o, atr: i.atr, gapPct: Math.round((b.o / i.prevClose - 1) * 1000) / 10, headline: i.headline, cat: L.catOf((i.headlines || [i.headline]).join(' '), i.news), tone: RD.toneOf(i.headlines || []), spyDir };
    if (ctxFn) x.ctx = ctxFn(x);
    const f = L.features(x); let sc = rvol;
    if (w.mult && Object.keys(w.mult).length) { for (const k of L.FEATURE_NAMES) sc *= w.mult[k]?.[f[k]] ?? 1; }   // learned weights on what Elis reads
    else if (i.news) sc *= w.newsBoost;
    x.score = sc; c.push(x);
  }
  return c.sort((a, b) => b.score - a.score);
}
async function pick(date) {
  S.picked = true;
  const syms = Object.keys(S.info); if (!syms.length) { note('no candidates passed the scan'); return; }
  const first = await multiBars([...new Set([...syms, ...C.ETFS])], '5Min', E.etMs(date, 570), E.etMs(date, 575), 'iex'), fb = {}, etfFirst = {};
  for (const [s, arr] of Object.entries(first)) if (arr[0] && arr[0].t === E.etMs(date, 570)) fb[s] = arr[0];
  for (const e of C.ETFS) if (fb[e]) { etfFirst[e] = fb[e]; if (!S.info[e]) delete fb[e]; }
  const spy = etfFirst.SPY; delete fb.SPY; const spyDir = spy ? (spy.c > spy.o ? 'long' : spy.c < spy.o ? 'short' : null) : null;
  const mk = C.snapshot(date, S.etfDaily || {}, etfFirst); S.mk = mk;
  const ctxFn = x => { x.sector = C.sectorOf(S.closes?.[x.sym] || {}, S.etfDaily || {}); x.buzz = S.buzz ? (S.buzz[x.sym] || { rank: 999, change: 0 }) : null; return C.contextFeatures(x, mk); };
  const all = rankAll(S.info, fb, W, spyDir, ctxFn).filter(c => !(W.skip || []).some(r => !r.chart && L.features(c)[r.k] === r.v)); S.picks = all.slice(0, W.picks);
  for (const p of S.picks) p.traded = true;
  L.journal(date, all, spyDir);
  S.spyDir = spyDir; S.jrows = all.slice(0, 15); S.newsSince = Date.now() - 60e3;
  if (!S.picks.length) return E.tellOut('wave: no stocks in play', `${date}: nothing with opening volume above its 14-day normal. Sitting out.`);
  await E.tellOut('wave picks', S.picks.map(p => `${p.sym} ${p.dir.toUpperCase()} · RVOL ${p.rvol}x · gap ${p.gapPct >= 0 ? '+' : ''}${p.gapPct}% · break ${p.dir === 'long' ? 'above ' + p.orHigh : 'below ' + p.orLow}${p.ctx ? ` · ${p.ctx.sector}${p.sector ? ' (' + p.sector + ')' : ''}, ${p.ctx.mktGap}, ${p.ctx.fear}, ${p.ctx.buzz}` : ''}${p.headline ? '\n  ' + p.headline.slice(0, 90) : ''}`).join('\n'));
}

// ---- entries / management
async function enter(date, p, px) {
  const [ok, why, a] = await E.riskOk();
  if (!ok) { p.done = true; return E.tellOut(`wave: ${p.sym} skipped`, why); }
  try { await E.api(E.BASE, `/v2/positions/${p.sym}`); p.done = true; return note(`${p.sym}: existing non-Elis position, skipped`); } catch (e) { if (e.status !== 404) throw e; }
  // read the chart at the breakout: candles, volume, VWAP, structure, stretch, timing
  let rd = null;
  try { const bars = (await multiBars([p.sym], '1Min', E.etMs(date, 570), Date.now(), 'iex'))[p.sym] || []; rd = RD.read(bars.filter(b => b.t + 60e3 <= Date.now()), p.dir, E.etMs(date, 570), p.atr); } catch (e) { note(`${p.sym}: chart read failed ${e.message}`); }
  if (rd) { let m = 1; for (const k of RD.ENTRY_FEATURES) m *= W.emult?.[k]?.[rd.feat[k]] ?? 1;
    if (W.entryGate > 0 && m < W.entryGate) { p.done = true; return E.tellOut(`wave skipped ${p.sym}`, `breakout came, but the chart read is weak (score ${m.toFixed(2)} < ${W.entryGate}): ${rd.text}`); }
    const rule = (W.skip || []).find(r => r.chart && rd.feat[r.k] === r.v); if (rule) { p.done = true; return E.tellOut(`wave skipped ${p.sym}`, `adopted rule: never trade "${rule.v}" (${rd.text})`); } }
  const stopDist = Math.max(0.02, Math.round(p.atr * W.stopAtr * 100) / 100), long = p.dir === 'long';
  const stop = Math.round((long ? px - stopDist : px + stopDist) * 100) / 100;
  const perPos = (+a.buying_power * 0.95) / Math.max(1, W.picks);
  const qty = Math.max(0, Math.min(Math.floor(+a.equity * W.riskPct / 100 / stopDist), Math.floor(perPos / px)));
  if (qty < 1) { p.done = true; return note(`${p.sym}: size 0`); }
  if (!long) { const as = await E.api(E.BASE, `/v2/assets/${p.sym}`); if (!as.shortable || !as.easy_to_borrow && as.borrow_status !== 'ETB' || !a.shorting_enabled) { p.done = true; return note(`${p.sym}: not shortable`); } }
  const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: p.sym, qty: String(qty), side: long ? 'buy' : 'sell', type: 'market', time_in_force: 'day', order_class: 'oto', stop_loss: { stop_price: stop.toFixed(2) }, client_order_id: `${tag(date, p.sym)}-${Date.now().toString(36)}` }) });
  let spy0 = null; try { spy0 = (await E.api(E.DATA, `/v2/stocks/trades/latest?${q({ symbols: 'SPY', feed: 'iex' })}`)).trades?.SPY?.p; } catch {}
  p.done = true; S.trades[p.sym] = { id: o.id, qty, stop, dir: p.dir, atr: p.atr, sentFill: false, sentExit: false, r: stopDist, read: rd?.text, spy0, at: Date.now(), events: [] };
  await E.tellOut(`wave ${long ? 'LONG' : 'SHORT'} ${qty} ${p.sym}`, `broke ${long ? 'above ' + p.orHigh : 'below ' + p.orLow} at ~${px} · stop ${stop} · risk ~$${Math.round(stopDist * qty)}${rd ? '\nChart: ' + rd.text : ''}`);
}
async function manage() {
  for (const [sym, t] of Object.entries(S.trades)) {
    if (t.sentExit) continue;
    const o = await E.api(E.BASE, `/v2/orders/${t.id}?nested=true`);
    if (+o.filled_qty > 0 && !t.sentFill) { t.sentFill = true; t.entry = +o.filled_avg_price; t.r = Math.abs(t.entry - t.stop) || t.r || 0.01; t.qty = +o.filled_qty; t.best = t.entry; t.legId = (o.legs || []).find(l => l.type === 'stop')?.id; note(`${sym} filled ${o.filled_qty} @ ${o.filled_avg_price}`); }
    let ex = (o.legs || []).find(l => l.status === 'filled');
    if (!ex && t.legId && t.sentFill) { try { const lg = await E.api(E.BASE, `/v2/orders/${t.legId}`); if (lg.status === 'filled') ex = lg; else if (lg.status === 'replaced' && lg.replaced_by) t.legId = lg.replaced_by; } catch {} }   // stop after replacements
    if (ex) { t.sentExit = true; t.exitWhy ||= 'stop'; const pnl = (t.dir === 'long' ? 1 : -1) * (+ex.filled_avg_price - +o.filled_avg_price) * +ex.filled_qty; liveDone(t, pnl); await E.tellOut(`wave ${pnl > 0 ? "TRAIL STOP (profit)" : "STOP"} ${sym}`, `out @ ${ex.filled_avg_price}, ${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`); }
    if (['canceled', 'expired', 'rejected'].includes(o.status) && +o.filled_qty === 0) { t.sentExit = true; note(`${sym} entry ${o.status}`); }
  }
}
// ---- context exit: trailing stop, 11:00 keep-or-sell, VWAP exit for runners
export function trailStop(t, px, w = W) {   // returns a better stop or null
  const long = t.dir === 'long';
  t.best = long ? Math.max(t.best, px) : Math.min(t.best, px);
  const gainR = (long ? t.best - t.entry : t.entry - t.best) / t.r;
  if (gainR < w.trailR) return null;
  const want = Math.round((long ? Math.max(t.entry, t.best - w.trailR * t.r) : Math.min(t.entry, t.best + w.trailR * t.r)) * 100) / 100;
  return (long ? want > t.stop + 0.009 : want < t.stop - 0.009) ? want : null;
}
export function vwapOf(bars) { let pv = 0, v = 0; for (const b of bars) { pv += (b.h + b.l + b.c) / 3 * b.v; v += b.v; } return v ? pv / v : null; }
export function keepAtDecision(t, bars, w = W) {   // bars = today's 1-min bars up to now
  if (!bars.length) return { keep: false, why: 'no bars' };
  const px = bars.at(-1).c, long = t.dir === 'long', vw = vwapOf(bars), gainR = (long ? px - t.entry : t.entry - px) / t.r;
  const ago = bars.at(-31)?.c ?? bars[0].c, momentum = long ? px > ago : px < ago, sideOk = vw != null && (long ? px > vw : px < vw);
  const keep = gainR >= w.keepMinR && sideOk && momentum;
  return { keep, why: `${gainR >= 0 ? '+' : ''}${gainR.toFixed(1)}R, ${sideOk ? 'right side of' : 'wrong side of'} VWAP ${vw?.toFixed(2)}, last 30 min ${momentum ? 'with' : 'against'} it` };
}
// the live protective stop for this trade (after replacements it is no longer a leg of the entry order)
async function openStop(sym, t) {
  const side = t.dir === 'long' ? 'sell' : 'buy', live = ['new', 'accepted', 'held', 'pending_new', 'pending_replace'];
  if (t.id) {   // first the entry order's own stop leg (open lists may not include legs)
    const p = await E.api(E.BASE, `/v2/orders/${t.id}?nested=true`);
    const leg = (p.legs || []).find(l => /stop/.test(l.type) && live.includes(l.status)); if (leg) return leg;
    for (const l of p.legs || []) if (l.status === 'replaced' && l.replaced_by) { try { const r = await E.api(E.BASE, `/v2/orders/${l.replaced_by}`); if (live.includes(r.status)) return r; } catch {} }
  }
  if (t.legId) { try { const r = await E.api(E.BASE, `/v2/orders/${t.legId}`); if (live.includes(r.status) && /stop/.test(r.type)) return r; } catch {} }
  const open = await E.api(E.BASE, `/v2/orders?status=open&symbols=${sym}&limit=100`);
  return open.filter(o => o.symbol === sym && o.side === side && /stop/.test(o.type) && (!t.qty || +o.qty === +t.qty)).sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at))[0] || null;
}
async function cancelStops(sym, t) {   // cancel every protective stop of this trade, including replaced versions
  if (t.legId) await E.api(E.BASE, `/v2/orders/${t.legId}`, { method: 'DELETE' }).catch(() => {});
  for (let i = 0; i < 3; i++) { const o = await openStop(sym, t).catch(() => null); if (!o) break; await E.api(E.BASE, `/v2/orders/${o.id}`, { method: 'DELETE' }).catch(() => {}); }
}
// safety net: an open, filled Elis trade must always have a live stop. If Alpaca shows none (leg canceled/expired/lost),
// place a fresh stop at the trade's current stop level (initial or trailed), sized to the actual position.
async function ensureStop(date, sym, t, px) {
  if (!t.sentFill || t.sentExit || Date.now() - (t.ensureAt || 0) < 60e3) return; t.ensureAt = Date.now();
  if (await openStop(sym, t).catch(() => 'err')) return;   // a stop exists (or we could not check): nothing to do
  let pos = null; try { pos = await E.api(E.BASE, `/v2/positions/${sym}`); } catch {} if (!pos) return;
  const long = +pos.qty > 0, q = Math.abs(+pos.qty);
  let level = t.stop; if (t.entry && t.r) { if (t.best == null) t.best = t.entry; const ns = trailStop(t, px || +pos.current_price); if (ns) level = ns; }
  const cur = px || +pos.current_price; if (!level || (long ? level >= cur : level <= cur)) level = Math.round((long ? cur - t.r : cur + t.r) * 100) / 100;   // never a stop that would fire instantly
  const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: sym, qty: String(q), side: long ? 'sell' : 'buy', type: 'stop', stop_price: level.toFixed(2), time_in_force: 'day', client_order_id: `${tag(date, sym)}-stop-${Date.now().toString(36)}` }) });
  t.legId = o.id; t.stop = level; t.qty = q; t.amendFails = 0; t.amendWarned = false; t.amendAt = 0;
  await E.tellOut(`wave stop restored ${sym}`, `No live stop was found for the ${long ? 'long' : 'short'} (${q} sh). New protective stop at ${level}.`);
}
async function closeOne(date, sym, t, reason) {
  t.exitWhy = reason.slice(0, 80);
  const o = await E.api(E.BASE, `/v2/orders/${t.id}?nested=true`);
  for (const x of [o, ...(o.legs || [])]) if (['new', 'accepted', 'held', 'pending_new', 'partially_filled'].includes(x.status)) await E.api(E.BASE, `/v2/orders/${x.id}`, { method: 'DELETE' }).catch(() => {});
  await cancelStops(sym, t);
  let pos = null; try { pos = await E.api(E.BASE, `/v2/positions/${sym}`); } catch {}
  t.sentExit = true;
  if (!pos) return;
  await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: sym, qty: String(Math.abs(+pos.qty)), side: +pos.qty > 0 ? 'sell' : 'buy', type: 'market', time_in_force: 'day', client_order_id: `${tag(date, sym)}-flat-${Date.now().toString(36)}` }) });
  liveDone(t, +pos.unrealized_pl);
  await E.tellOut(`wave SOLD ${sym}`, `${reason} · ${+pos.unrealized_pl >= 0 ? '+' : ''}$${(+pos.unrealized_pl).toFixed(2)}`);
}
async function contextExit(date, now) {
  const live = Object.entries(S.trades).filter(([, t]) => t.sentFill && !t.sentExit); if (!live.length) return;
  let j; try { j = await E.api(E.DATA, `/v2/stocks/trades/latest?${q({ symbols: [...live.map(([s]) => s), 'SPY'].join(','), feed: 'iex' })}`); }
  catch { j = await E.api(E.DATA, `/v2/stocks/trades/latest?${q({ symbols: live.map(([s]) => s).join(','), feed: 'iex' })}`); }   // SPY is optional; never let it stall trade management
  const spyNow = j.trades?.SPY?.p;
  for (const [sym, t] of live) {
    const px = j.trades?.[sym]?.p; if (!px) continue;
    if (W.marketExit > 0 && t.spy0 && spyNow) { const mv = (spyNow / t.spy0 - 1) * 100 * (t.dir === 'long' ? 1 : -1); if (mv <= -W.marketExit) { await closeOne(date, sym, t, `market turned against it (SPY ${mv.toFixed(2)}% since entry)`); continue; } }
    await ensureStop(date, sym, t, px).catch(e => note(`${sym}: stop restore failed ${e.message}`));
    const ns = W.exitMode === 'close' ? null : trailStop(t, px);   // study rules: fixed stop
    if (ns && t.legId && Date.now() - (t.amendAt || 0) > 30e3) {
      try { const nr = await E.api(E.BASE, `/v2/orders/${t.legId}`, { method: 'PATCH', body: JSON.stringify({ stop_price: ns.toFixed(2), client_order_id: `${tag(date, sym)}-trail-${Date.now().toString(36)}` }) }); if (nr?.id) t.legId = nr.id; /* Alpaca replaces the order: keep the new id */ t.amendAt = Date.now(); if (!t.beSent) { t.beSent = true; note(`${sym}: stop to break-even, now trailing`); } t.stop = ns; }
      catch (e) {
        if (e.status === 422) { const cur = await openStop(sym, t).catch(() => null); if (cur && cur.id !== t.legId) { t.legId = cur.id; continue; } t.amendFails = (t.amendFails || 0) + 1; }
        if (!t.amendWarned) note(`${sym}: stop amend failed ${e.message}`);
        if (t.amendFails >= 3 && !t.amendWarned) { t.amendWarned = true; t.amendAt = Date.now() + 10 * 60e3; note(`${sym}: no movable stop found; keeping the current stop, retrying in 10 min (the 11:00 rule, news exit and 15:55 close still apply)`); }
      }
    }
  }
  if (W.pivotExit > 0 && W.pivotTable && now.min % 5 === 0 && now.min !== S.pivotMinute && new Date(Date.now()).getSeconds() >= 5) {   // learned warning signs, every closed 5-min candle
    S.pivotMinute = now.min; const syms = live.filter(([, t]) => t.atr).map(([s]) => s);
    if (syms.length) {
      const b = await multiBars([...syms, 'SPY'], '1Min', E.etMs(date, 570), Date.now(), 'iex'), t0 = E.etMs(date, 570);
      const spy = RD.to5m((b.SPY || []).filter(x => x.t + 60e3 <= Date.now()), t0), k6 = spy.length - 7, spyTrend = k6 >= 0 ? (spy.at(-1).c > spy[k6].c * 1.0015 ? 'mkt-up' : spy.at(-1).c < spy[k6].c * 0.9985 ? 'mkt-down' : 'mkt-flat') : null;
      for (const sym of syms) {
        const t = S.trades[sym]; if (t.sentExit) continue; const bars = (b[sym] || []).filter(x => x.t + 60e3 <= Date.now()), cs = RD.to5m(bars, t0); if (cs.length < 2) continue;
        let pv = 0, vv = 0; for (const x of bars) { pv += (x.h + x.l + x.c) / 3 * x.v; vv += x.v; }
        const row = (S.jrows || []).find(c => c.sym === sym), f = PV.pivotFeatures(cs, cs.length - 1, vv ? pv / vv : cs.at(-1).c, t.atr, spyTrend, row), pr = PV.pChance(W.pivotTable, f, t.dir === 'long' ? 'down' : 'up');
        if (pr >= W.pivotExit) await closeOne(date, sym, t, `pivot warning ${Math.round(pr * 100)}%: ${f.pattern}, ${f.vol}, ${f.trend}, ${f.newsRecent}`);
      }
    }
  }
  if (!W.smartExit || W.exitMode === 'close' || now.min < W.decideAt || now.min === S.lastMinute) return;   // study rules: hold to 15:55
  S.lastMinute = now.min;
  const bars = await multiBars(live.map(([s]) => s), '1Min', E.etMs(date, 570), Date.now(), 'iex');
  for (const [sym, t] of live) {
    const b = (bars[sym] || []).filter(x => x.t + 60e3 <= Date.now());
    if (!t.decided) {
      if (!b.length) continue;   // no bars yet: decide next minute instead of selling blind
      t.decided = true; const d = keepAtDecision(t, b);
      if (d.keep) { t.runner = true; await E.tellOut(`wave HOLDING ${sym}`, `still running at 11:00: ${d.why}. Trailing stop ${t.stop}.`); }
      else await closeOne(date, sym, t, `11:00 exit: ${d.why}`);
    } else if (t.runner && b.length) {
      const vw = vwapOf(b), c = b.at(-1).c;
      if (vw != null && (t.dir === 'long' ? c < vw : c > vw)) await closeOne(date, sym, t, `closed back through VWAP ${vw.toFixed(2)}`);
    }
  }
}
async function flatten(date) {
  S.flattened = true; const lines = [];
  for (const [sym, t] of Object.entries(S.trades)) {
    if (t.sentExit) continue;
    try {
      const o = await E.api(E.BASE, `/v2/orders/${t.id}?nested=true`);
      for (const x of [o, ...(o.legs || [])]) if (['new', 'accepted', 'held', 'pending_new', 'partially_filled'].includes(x.status)) await E.api(E.BASE, `/v2/orders/${x.id}`, { method: 'DELETE' }).catch(() => {});
      await cancelStops(sym, t);   // no stray stop may survive the close (it could open a new position)
      let pos = null; try { pos = await E.api(E.BASE, `/v2/positions/${sym}`); } catch {}
      if (pos && +o.filled_qty > 0) {
        await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: sym, qty: String(Math.abs(+pos.qty)), side: +pos.qty > 0 ? 'sell' : 'buy', type: 'market', time_in_force: 'day', client_order_id: `${tag(date, sym)}-flat-${Date.now().toString(36)}` }) });
        lines.push(`${sym} ${+pos.unrealized_pl >= 0 ? '+' : ''}$${(+pos.unrealized_pl).toFixed(2)}`); liveDone(t, +pos.unrealized_pl);
      }
      t.sentExit = true;
    } catch (e) { lines.push(`${sym} FLATTEN ERROR ${e.message}`); }
  }
  if (lines.length) await E.tellOut('wave closed', lines.join(' · '));
}

// ---- mid-day news watch: every minute, the day's candidates + open trades
async function newsWatch(date) {
  const syms = [...new Set([...(S.jrows || []).map(c => c.sym), ...Object.keys(S.trades)])]; if (!syms.length) return;
  const since = S.newsSince || Date.now() - 120e3; S.newsSince = Date.now();
  const j = await E.api(E.DATA, `/v1beta1/news?${q({ symbols: syms.join(','), start: new Date(since - 30e3).toISOString(), limit: '50', sort: 'asc' })}`);
  for (const n of j.news || []) {
    if ((S.seenNews ||= new Set()).has(n.id)) continue; S.seenNews.add(n.id);
    const tn = RD.tone(n.headline), m = Math.round((Date.parse(n.created_at || n.updated_at) - E.etMs(date, 570)) / 60e3);
    for (const sym of n.symbols || []) {
      const c = (S.jrows || []).find(x => x.sym === sym); if (c) (c.intraday ||= []).push({ m, tone: tn, headline: String(n.headline).slice(0, 140), source: n.source || null, author: n.author || null });
      const t = S.trades[sym], p = S.picks.find(x => x.sym === sym);
      if (t) t.events.push({ m, tone: tn, headline: n.headline });
      if (t && t.sentFill && !t.sentExit && RD.adverse(tn, t.dir)) {
        if (W.newsExit) await closeOne(date, sym, t, `bad news for the ${t.dir}: "${String(n.headline).slice(0, 100)}"`);
        else await E.tellOut(`wave news ${sym}`, `against the ${t.dir} (holding, learned setting): ${n.headline}`);
      } else if (p && !p.done && RD.adverse(tn, p.dir)) { p.done = true; await E.tellOut(`wave dropped ${sym}`, `news turned against the ${p.dir} before entry: ${n.headline}`); }
    }
  }
}
// ---- daily review: why each trade won or lost (chart at entry, news during the trade + reaction, market move)
async function review(date) {
  S.reviewed = true;
  const traded = Object.entries(S.trades).filter(([, t]) => t.sentFill); const lines = [];
  const syms = [...new Set([...traded.map(([s]) => s), ...(S.jrows || []).filter(c => (c.intraday || []).length).map(c => c.sym), 'SPY'])];
  let bars = {}; try { bars = await multiBars(syms, '1Min', E.etMs(date, 570), E.etMs(date, 960), 'iex'); } catch {}
  const pxAt = (sym, t) => { const a = bars[sym] || []; const b = a.find(x => x.t >= t) || a.at(-1); return b?.c; };
  for (const c of S.jrows || []) for (const e of c.intraday || []) {   // how each mid-day headline moved its stock in the next 15 minutes
    const t = E.etMs(date, 570) + e.m * 60e3, a = pxAt(c.sym, t), b = pxAt(c.sym, t + 15 * 60e3); if (a && b) e.move15 = Math.round((b / a - 1) * 1000) / 10;
  }
  for (const [sym, t] of traded) {
    const spyMove = t.spy0 && bars.SPY?.length ? Math.round((bars.SPY.at(-1).c / t.spy0 - 1) * 1000) / 10 : null;
    const ev = (S.jrows?.find(c => c.sym === sym)?.intraday || []).filter(e => E.etMs(date, 570) + e.m * 60e3 >= t.at);
    const R = t.R != null ? `${t.R >= 0 ? '+' : ''}${t.R.toFixed(1)}R` : '';
    lines.push(`${sym} ${t.dir} ${R}${t.exitWhy ? ' (' + t.exitWhy + ')' : ''}\n  chart at entry: ${t.read || 'n/a'}\n  news during trade: ${ev.length ? ev.map(e => `${e.tone} "${e.headline.slice(0, 60)}" -> ${e.move15 ?? '?'}% in 15m`).join('; ') : 'none'}\n  market (SPY) after entry: ${spyMove ?? '?'}%`);
  }
  for (const c of S.jrows || []) c.post = { traded: !!S.trades[c.sym], R: S.trades[c.sym]?.R ?? null };
  L.journalUpdate((S.jrows || []).map(c => L.row(date, c, S.spyDir)));
  if (lines.length) await E.tellOut('daily review', lines.join('\n'));
}
function liveDone(t, pnl) {   // teach the learner with every live win and loss
  if (!t.r || !t.qty) return; t.R = pnl / (t.r * t.qty); const msg = L.recordLive(t.R); if (msg) E.tellOut('learning rollback', msg);
}
// learning schedule: bootstrap history once (market closed), then every Saturday ~10:00 ET, or on request
let learnBusy = false, lastLearnDay = null;
const marketHours = () => { const n = E.et(), dow = new Date(E.etMs(n.date, 720)).getUTCDay(); return dow >= 1 && dow <= 5 && n.min >= 9 * 60 + 10 && n.min < 9 * 60 + 45; };   // live calls have priority in the shared Alpaca lane, so the study only steps aside for the 9:10-9:45 scan/pick/entry burst
export async function learnNow(reason = 'on request') {
  if (learnBusy) return 'Elis is already learning.'; learnBusy = true;
  try {
    const hs = L.historyState();
    // Owner's priority (2026-11-28): the Databento replay comes before every older study
    if (DBN.enabled() && OOS.nextYear(true)) { lastTick = { at: new Date().toISOString(), step: 'replay ' + OOS.nextYear(true) }; return void oosNow(); }
    if (!hs.finished && !(hs.diskStop && L.freeMB() < 300)) {   // a disk-limited study only resumes once there is room (volume raised)
      await E.tellOut('history study', hs.done?.length ? `Resuming the 2024-to-now replay (${hs.done.length} sessions done).` : 'Replaying every session from Jan 2024 to now, whole market, as if live. About 1.5 hours; it pauses during market hours and resumes after.');
      let lastPub = 0; const prog = m => { note(m); if (Date.now() - lastPub > 15 * 60e3 || /replaying|symbols/.test(m)) { lastPub = Date.now(); L.publish('elis/status.md', `${new Date().toISOString()} ${m}\n`).catch(() => {}); } };
      const h = await L.history({ from: process.env.ELIS_HISTORY_FROM || '2024-01-02', progress: prog, shouldStop: marketHours });
      L.publish('elis/status.md', `${new Date().toISOString()} history ${h.paused ? 'paused' : 'done'}: ${h.sessions} sessions\n`).catch(() => {});
      if (h.paused) { await E.tellOut('history study paused', h.diskLow ? `${h.sessions} sessions done; stopped because the server disk has under 90 MB free. Learning from what it has.` : `${h.sessions} sessions done; resumes at 9:45.`); if (!h.diskLow) return 'paused'; }
      await E.tellOut('history study done', `${h.sessions} sessions, ${h.candidates} candidates graded. Learning from them now.`);
    }
    if (!L.ctxDone()) { const n = await L.enrich(m => note(m)); note(`context added to ${n} graded candidates`); }
    const rep = await L.learn({ progress: m => note(m) }); if (L.historyState().diskStop) L.markLearnedAfterStop(); const line = L.summaryLine(rep), money = L.moneyText(rep);
    await E.tellOut(`learned (${reason})`, line); if (money) await E.tellOut('money replay', money);
    const exps = L.experimentsText(rep); if (exps) await E.tellOut('experiments', exps);
    let sweepBt = null; try { sweepBt = await E.backtest(Number(process.env.ELIS_SWEEP_BT_DAYS || 400)); delete sweepBt._trades; await E.tellOut('QQQ strategy history', `${sweepBt.sessions} sessions: ${sweepBt.trades} trades, ${sweepBt.winRatePct}% wins, total ${sweepBt.totalR}R, return ${sweepBt.returnPct}% at 1% risk, max drawdown ${sweepBt.maxDrawdownPct}%`); } catch (e) { note('sweep backtest failed: ' + e.message); }
    if (rep.formula) await E.tellOut('formula search', rep.formula.text);
    if (rep.pivot) await E.tellOut('pivot study', `${rep.pivot.samples.toLocaleString('en-US')} chart moments studied (with news, sector, market and fear context).\n\n${rep.pivot.text}`);
    const props = L.proposalsText(rep); await E.tellOut(rep.proposals?.length ? `${rep.proposals.length} proven proposal(s) for you` : 'proposals', props);
    const pub = await L.publish('elis/learn-report.md', `# Elis learning report\n\n${new Date().toISOString()}\n\n${line}\n\n## Why (unseen days)\n\n${rep.why ? rep.why.text : 'n/a'}\n\n${money}\n\n## Formula search\n\n${rep.formula ? rep.formula.text : 'n/a'}\n\n## Pivot study\n\n${rep.pivot ? rep.pivot.samples + ' moments\n\n' + rep.pivot.text : 'n/a'}\n\n## Experiments\n\n${L.experimentsText(rep)}\n\n## QQQ strategy history\n\n${sweepBt ? JSON.stringify({ ...sweepBt, last: undefined }) : 'n/a'}\n\n## Proposals\n\n${L.proposalsText(rep)}\n\n\`\`\`json\n${JSON.stringify(rep, null, 1)}\n\`\`\`\n`); note('report publish: ' + pub);
    return line;
  } catch (e) { await E.tellOut('learning error', e.message); return 'Learning failed: ' + e.message; }
  finally { learnBusy = false; }
}
export async function jumpNow() {   // Owner's big-jump study: once, outside 9:10-9:45, never alongside learning
  if (learnBusy) return 'busy'; learnBusy = true;
  try {
    await E.tellOut('big-jump study', 'Studying every 8%+ up/down day across the market since Jan 2024 vs ordinary days (learn 2024, check 2025). About an hour.');
    const rep = await JS.run({ progress: m => note(m), shouldStop: marketHours }); if (rep.paused) return 'paused';
    const txt = JS.text(rep); await E.tellOut('big-jump study', txt);
    const pub = await L.publish('elis/jump-report.md', `# Elis big-jump study\n\n${txt}\n\n\`\`\`json\n${JSON.stringify(rep, null, 1)}\n\`\`\`\n`); note('jump report publish: ' + pub);
    return txt;
  } catch (e) { await E.tellOut('big-jump study error', e.message); return e.message; } finally { learnBusy = false; }
}
let provenKey = OOS.lastRules()?.proven?.slice(0, 3).map(p => p.rule).join('|') || '';
let oosHoldUntil = 0, dbWaitNoted = false;
export async function oosNow(year = OOS.nextYear(true) || OOS.nextYear()) {   // Owner: test the newest formulas on a year they never saw
  if (learnBusy || Date.now() < oosHoldUntil) return 'busy'; learnBusy = true;
  try {
    note(`year test ${year} started`);
    const r = await OOS.run({ year, progress: m => { note(m); WALK.setCollect(m); }, shouldStop: marketHours }); if (r.paused) return 'paused';
    OOS.saveReport(r); const txt = OOS.text(r); note(`year test ${year} done`);
    // the why is formula material, not a report: rebuild the rules from every tested year; tell the Owner only when a rule is proven consistent
    const b = OOS.build(), rt = OOS.rulesText(b); note('rules: ' + rt.split('\n')[0]);
    if (b.ready && b.proven.length) { const key = b.proven.slice(0, 3).map(p => p.rule).join('|'); if (key !== provenKey) { provenKey = key; await E.tellOut('Elis found a consistent rule', rt); } }
    note('oos publish: ' + await L.publish(`elis/year-test-${year}.md`, `# Elis year test ${year}\n\n${txt}\n\n\`\`\`json\n${JSON.stringify(r, null, 1)}\n\`\`\`\n`));
    return txt;
  } catch (e) {
    if (/could not save/.test(e.message)) { oosHoldUntil = Date.now() + 3600e3; try { HUNT.cleanup(); } catch {} note('DISK: ' + e.message + ' -> cleaned up, retrying in 1 h (the year resumes from its save point)'); if (!diskWarned) { diskWarned = true; await E.tellOut('Elis: server disk is full', e.message + '. Raising the Railway volume size fixes this for good.'); } return e.message; }
    await E.tellOut('year test error', e.message); return e.message;
  } finally { learnBusy = false; }
}
let diskWarned = false;
// export the sample files to the elis-reports branch (900 KB parts) so the heavy models can run off-server (gradient-boosted trees)
let exportBusy = false, exportDone = false, newsBusy = false, newsDone = false;
// news backfill for the years that carry sym + cut time (v6: 2023-2026), newest first; then re-export the samples for the model check
async function newsNow() {
  if (newsBusy) return; newsBusy = true;
  try { if (!NEWS.massiveOn()) { newsBusy = false; return; }   // Alpaca's news history is empty on this account: wait for MASSIVE_API_KEY
    for (const y of HUNT.years().filter(x => HUNT.versionOf(x) >= 6).sort().reverse()) await NEWS.fillYearMassive(HUNT, y, { log: m => note(m), paused: marketHours });
    newsDone = true; HUNT.clearCache(); exportDone = false; await exportSamples(); await E.tellOut('Elis: news is in', `Massive news history filled into 2023-2026: ${NEWS.mstatus.items} headlines over ${NEWS.mstatus.symbols} stock-years (${NEWS.mstatus.errors} errors). Rerunning the models with news now.`);
  } catch (e) { note('news fill error: ' + e.message); if (/refused the key/.test(e.message)) await E.tellOut('Massive', 'Massive refused the API key: check MASSIVE_API_KEY in Railway.'); } finally { newsBusy = false; }
}
export async function exportSamples() {
  if (exportBusy) return 'busy'; exportBusy = true; const fs2 = (await import('node:fs')).default;
  try { const man = { at: new Date().toISOString(), keys: HUNT.KEYS, years: {} };
    for (const y of HUNT.years()) { const f = HUNT.fileOf(y); if (!f) continue; const buf = fs2.readFileSync(f), parts = Math.ceil(buf.length / 900000), v = HUNT.versionOf(y);
      for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/samples/${y}.v${v}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') { note(`export ${y} part ${i}: ${r}`); return r; } }
      man.years[y] = { version: v, parts, bytes: buf.length }; note(`export ${y}: ${parts} parts`); }
    const r = await L.publish('elis/samples/manifest.json', JSON.stringify(man)); note('export manifest: ' + r); return r;
  } catch (e) { note('export error: ' + e.message); return e.message; } finally { exportBusy = false; }
}
let simBusy = false;
// Owner 2026-11-29: replay this year so far, then simulate Elis trading it from Jan 1 with $3,000 (rules chosen on earlier years only)
export async function simNow() {
  if (simBusy) return 'busy'; simBusy = true; const y = String(new Date().getUTCFullYear());
  try {
    if (!HUNT.years().includes(y)) { OOS.ctl.stop = true; while (learnBusy) await new Promise(r => setTimeout(r, 5000)); OOS.ctl.stop = false; learnBusy = true;
      try { note(`replaying ${y} so far for the simulation`); const r = await OOS.run({ year: y, noDB: true, progress: m => note(m), shouldStop: marketHours }); if (r.paused) return 'paused'; OOS.saveReport(r); } finally { learnBusy = false; } }
    HUNT.clearCache(); const r = await SIM.run({ log: m => note(m) }); const t = SIM.text(r); note('sim: ' + t.split('\n')[0]);
    if (!r.waiting) { await E.tellOut(`Elis: ${y} simulation from $3,000`, t); note('sim publish: ' + await L.publish(`elis/sim-${y}.md`, `# Elis ${y} simulation\n\n${t}\n\n## Every trade\n\n| date | stock | side | R | P/L | account |\n|---|---|---|---|---|---|\n${r.trades.map(x => `| ${x.d} | ${x.sym || ''} | ${x.dir} | ${x.R} | ${x.pnl} | ${x.eq} |`).join('\n')}\n`)); }
    return t;
  } catch (e) { note('sim error: ' + e.message); return e.message; } finally { simBusy = false; }
}
let ipoBusy = false;
export async function ipoNow() {   // Owner's IPO rule, tested on every US IPO 2016-2025 (runs beside the replay; pushes the result)
  if (ipoBusy) return 'busy'; ipoBusy = true;
  try { const r = await IPO.run({ progress: m => note(m), shouldStop: marketHours }); if (r.paused) return 'paused'; const t = IPO.text(r); await E.tellOut('IPO study', t); return t; }
  catch (e) { note('ipo study error: ' + e.message); return e.message; } finally { ipoBusy = false; }
}
export async function whyNow() {   // Owner: where does the moving information come from, and how much does each source weigh
  if (learnBusy) return 'busy'; learnBusy = true;
  try {
    await E.tellOut('why-it-moved study', 'Checking every big intraday move of 2024-2025 for the news (outlet, warning time), SEC filings, market and sector moves that came before it.');
    const r = await WHY.run({ progress: m => note(m), shouldStop: marketHours }); if (r.paused) return 'paused';
    const txt = WHY.text(r); await E.tellOut('why-it-moved', txt);
    note('why publish: ' + await L.publish('elis/why-it-moved.md', `# Elis why-it-moved study\n\n${txt}\n\n\`\`\`json\n${JSON.stringify(r, null, 1)}\n\`\`\`\n`));
    return txt;
  } catch (e) { await E.tellOut('why-it-moved error', e.message); return e.message; } finally { learnBusy = false; }
}
let blindBusy = false;
export async function blindNow() {   // Owner: test against blind charts and give the feedback (stored bars only, no API; runs beside the year tests)
  if (blindBusy) return 'busy'; blindBusy = true;
  try { const r = await BL.run({ progress: m => note(m), shouldStop: marketHours }); if (r.paused) return 'paused';
    const txt = BL.text(r); await E.tellOut('blind chart test', txt); note('blind publish: ' + await L.publish('elis/blind-test.md', `# Elis blind chart test\n\n${txt}\n\n\`\`\`json\n${JSON.stringify(r, null, 1)}\n\`\`\`\n`)); return txt;
  } catch (e) { await E.tellOut('blind test error', e.message); return e.message; } finally { blindBusy = false; }
}
// multi-day study data: Massive full-market daily bars + daily news, published year by year for the off-server model
let barsBusy = false, fullCheckAt = 0, probed = false;
export async function barsNow() {
  if (barsBusy) return 'busy'; barsBusy = true;
  try { const r = await DBARS.run({ log: m => note(m) }); if (DBARS.allDone()) await E.tellOut('Elis: multi-day data is in', `Daily bars + news published for ${DBARS.status.done.sort().join(', ')}. Running the multi-day model now.`); return r; }
  catch (e) { note('daily bars error: ' + e.message); return e.message; } finally { barsBusy = false; }
}
let lastTick = null;
export const tickInfo = () => ({ lastTick, barsBusy, newsBusy, simBusy, learnBusy, ipoBusy, blindBusy, nextYear: OOS.nextYear(true) || OOS.nextYear() });
async function learnTick() {
  if (!simBusy && !SIM.lastReport() && !marketHours()) void simNow();
  if (!exportBusy && !exportDone) { exportDone = true; void exportSamples(); }
  if (!newsBusy && !newsDone && !simBusy && NEWS.massiveOn()) void newsNow();
  if (!probed && DBARS.on()) { probed = true; void DBARS.probeData().catch(() => {}); }
  if (!barsBusy && DBARS.on() && !DBARS.allDone()) void barsNow();
  if (DBARS.on() && !DBARS.fullStatus.running && Date.now() - fullCheckAt > 10 * 60e3) { fullCheckAt = Date.now(); void DBARS.fullNow({ log: m => note(m) }).catch(e => note('full history: ' + e.message)); }
  if (newsBusy) return;   // news backfill first: older-year replays wait (they would compete for the same data lane)
  if (simBusy) return;
  if (!ipoBusy && !IPO.lastReport() && !marketHours()) void ipoNow();
  try {
    { const br = BL.lastReport(); if (!marketHours() && !blindBusy && ((br?.rev || 0) < BL.BLIND_REV || (br?.days && new Set(L.readJournal().map(r => r.date)).size >= br.days + 20))) void blindNow(); }
    if (marketHours() || learnBusy) return;
    const now = E.et(), dow = new Date(E.etMs(now.date, 720)).getUTCDay();
    const hs = L.historyState();
    if ((hs.finished || hs.diskStop) && !L.ctxDone()) return void learnNow('new context data');
    if (!DBN.enabled() && OOS.nextYear()) { if (!dbWaitNoted) { dbWaitNoted = true; note('replay waiting for DATABENTO_API_KEY in Railway (the new years are collected with Databento order flow)'); } }
    else if (hs.learnedRev >= L.LEARN_REV && OOS.nextYear(true)) return void oosNow();   // core year tests first
    if (hs.learnedRev >= L.LEARN_REV && !JS.state().done) return void jumpNow();
    if (hs.learnedRev >= L.LEARN_REV && !WHY.lastReport()) return void whyNow();
    if (DBN.enabled() && hs.learnedRev >= L.LEARN_REV && OOS.nextYear()) return void oosNow();   // every year 2016-2025 feeds the hunt; no stopping early
    if (hs.diskStop && L.freeMB() < 300) { if (!hs.learnedAfterStop || (hs.learnedRev || 0) < L.LEARN_REV) return void learnNow(`${(hs.done || []).length} sessions (disk limit)`); }   // learn once from what fits; no endless restarts
    else if (!hs.finished) return void learnNow('history');
    if (dow === 6 && now.min >= 600 && lastLearnDay !== now.date) { lastLearnDay = now.date; learnNow('weekly'); }
  } catch (e) { note('scheduler error: ' + e.message); lastTick = { at: new Date().toISOString(), step: 'error', err: e.message }; }
}
// restart-safe: rebuild today's Wave trades from Alpaca (orders tagged elisw-YYYYMMDD-SYM-*), so a mid-day redeploy
// never leaves a position unmanaged (trail, 11:00 rule, news exit, 15:55 flatten).
async function recover(date) {
  const after = new Date(E.etMs(date, 0)).toISOString(), pre = `elisw-${date.replace(/-/g, '')}-`;
  const orders = (await E.api(E.BASE, `/v2/orders?status=all&nested=true&limit=500&after=${encodeURIComponent(after)}`)).filter(o => (o.client_order_id || '').startsWith(pre));
  if (!orders.length) return;
  for (const o of orders.filter(o => !/-(flat|stop|trail)-/.test(o.client_order_id)).sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at))) {
    const sym = o.symbol, leg = (o.legs || []).find(l => l.type === 'stop'), flat = orders.some(x => x.symbol === sym && /-flat-/.test(x.client_order_id) && +x.filled_qty > 0);
    const entry = +o.filled_avg_price || null;
    let pos = null; try { pos = await E.api(E.BASE, `/v2/positions/${sym}`); } catch {}
    const live = pos ? await openStop(sym, { dir: o.side === 'buy' ? 'long' : 'short', qty: +o.filled_qty }).catch(() => null) : null;
    S.trades[sym] = { id: o.id, qty: +o.filled_qty || +o.qty, dir: o.side === 'buy' ? 'long' : 'short', sentFill: +o.filled_qty > 0, entry,
      stop: live ? +live.stop_price : leg ? +leg.stop_price : null, legId: live?.id || leg?.id,
      r: entry && leg ? Math.abs(entry - +leg.stop_price) || 0.01 : 0.01, best: entry, at: Date.parse(o.submitted_at), events: [], recovered: true,
      ...(E.et().min >= W.decideAt ? { decided: true, runner: true } : {}),   // still open after 11:00 = it already passed the keep rule
      sentExit: flat || leg?.status === 'filled' || (+o.filled_qty > 0 && !pos) || (['canceled', 'expired', 'rejected'].includes(o.status) && +o.filled_qty === 0) };
  }
  Object.assign(S, { scanned: true, picked: true, picks: Object.keys(S.trades).map(sym => ({ sym, done: true, dir: S.trades[sym].dir })) });
  const open = Object.entries(S.trades).filter(([, t]) => !t.sentExit).map(([s]) => s);
  note(`recovered ${Object.keys(S.trades).length} Wave trade(s) after restart; managing ${open.join(', ') || 'none'}`);
  if (open.length) await E.tellOut('wave resumed', `Server restarted; still managing ${open.join(', ')} (stops, 11:00 rule, news exit, 15:55 close).`);
}
export const _recover = recover;
let busy = false, timer = null;
async function tick() {
  if (busy) return; busy = true;
  try {
    const c = await E.api(E.BASE, '/v2/clock'), now = E.et(), date = now.date;
    const tradingDay = c.is_open || (Date.parse(c.next_open) - Date.now() < 4 * 3600e3 && E.et(Date.parse(c.next_open)).date === date);
    if (!tradingDay) return;
    if (S.day !== date) Object.assign(S, { day: date, lastMinute: -1, newsMinute: -1, info: {}, picks: [], trades: {}, jrows: [], seenNews: new Set(), flattened: false, reviewed: false, scanned: false, picked: false });
    if (!S.recovered) { S.recovered = true; await recover(date).catch(e => note('recover failed: ' + e.message)); }
    if (!S.scanned && now.min >= W.scanAt && now.min < W.entryEnd) await scan(date);
    if (!c.is_open) return;
    const closingSoon = Date.parse(c.next_close) - Date.now() < 5 * 60e3;
    if (now.min >= W.exitAt || closingSoon) { if (!S.flattened) await flatten(date); if (!S.reviewed && S.picked) await review(date); return; }
    if (S.scanned && !S.picked && now.min >= W.orbEnd && Date.now() >= E.etMs(date, W.orbEnd) + 20e3) await pick(date);
    const open = S.picks.filter(p => !p.done);
    if (open.length && now.min < W.entryEnd) {
      const j = await E.api(E.DATA, `/v2/stocks/trades/latest?${q({ symbols: open.map(p => p.sym).join(','), feed: 'iex' })}`);
      for (const p of open) {
        const px = j.trades?.[p.sym]?.p; if (!px) continue;
        if ((p.dir === 'long' && px > p.orHigh) || (p.dir === 'short' && px < p.orLow)) await enter(date, p, px);
      }
    } else if (open.length && now.min >= W.entryEnd) { for (const p of open) p.done = true; note('entry window closed; untriggered picks dropped'); }
    if (S.picked && now.min !== S.newsMinute) { S.newsMinute = now.min; await newsWatch(date).catch(e => note('news watch: ' + e.message)); }
    await manage();
    await contextExit(date, now);
    S.lastErr = null;
  } catch (e) {
    if (e.message !== S.lastErr) await E.tellOut('wave error', e.message);
    S.lastErr = e.message;
  } finally { busy = false; }
}

export async function openValues() {   // open Wave positions marked to market, for the ELIS panel
  const out = [];
  for (const [sym, t] of Object.entries(S.trades)) if (!t.sentExit && t.sentFill) { try { const p = await E.api(E.BASE, `/v2/positions/${sym}`); out.push(+p.market_value); } catch {} }
  return out;
}
let openCache = [];
export function start() {
  if (!E.enabled() || timer) return false;
  // Owner 2026-11-29: Elis trades the Prime swing rule only; the day-trading Wave stays off unless ELIS_DAYTRADE=1 (its data/learning jobs keep running)
  if (E.strategyOn('wave') && process.env.ELIS_DAYTRADE === '1') {
    timer = setInterval(() => tick(), 15e3); setTimeout(() => tick(), 15e3);
    setInterval(() => openValues().then(v => { openCache = v; }).catch(() => {}), 60e3);
    E.setExtraOpen(() => openCache);
  } else timer = 'learn-only';
  if (process.env.ELIS_LEARN !== '0') { setInterval(() => learnTick(), 2 * 60e3); setTimeout(() => learnTick(), 90e3);   // no waiting between studies
    DBN.setOnCap(m => E.tellOut('Databento', m));
    try { const gone = HUNT.cleanup(); if (gone.length) note(`disk cleanup: removed ${gone.length} superseded/empty files`); } catch {}
    if (process.env.ELIS_HUNT === '1') setTimeout(() => WALK.forever({ paused: marketHours, log: m => note(m), tell: (a, b) => E.tellOut(a, b) }), 120e3); }   // the endless hunt
  note(`online: picks ${W.picks}, risk ${W.riskPct}%/trade, entries until ${Math.floor(W.entryEnd / 60)}:${String(W.entryEnd % 60).padStart(2, '0')}, exit ${Math.floor(W.exitAt / 60)}:${String(W.exitAt % 60).padStart(2, '0')}`);
  return true;
}
export function status() {
  return { learning: { version: L.version(), busy: learnBusy }, running: !!timer && timer !== 'learn-only', day: S.day, scanned: S.scanned, candidates: Object.keys(S.info).length, picks: S.picks.map(p => ({ symbol: p.sym, dir: p.dir, rvol: p.rvol, gapPct: p.gapPct, breakLevel: p.dir === 'long' ? p.orHigh : p.orLow, triggered: !!S.trades[p.sym], headline: p.headline })), trades: S.trades, lastError: S.lastErr, log: S.log.slice(0, 10), rules: `Stocks in Play 5-min opening range breakout (Zarattini, Barbon & Aziz 2024): top ${W.picks} by opening relative volume (news x${W.newsBoost}), price > $5, avg vol > 1M, ATR > $0.50; enter on the break of the first 5-min high/low until the entry cut-off, stop ${W.stopAtr * 100}% of ATR, ${W.riskPct}% risk each. ${W.smartExit ? `Exit: break-even then ${W.trailR}R trailing stop after +${W.trailR}R; 11:00 keep only if >= +${W.keepMinR}R, right side of VWAP and still moving its way; runners out on a close through VWAP; flat 15:55.` : 'Exit at the set time.'}` };
}
export async function diag() {   // live Alpaca view of every open Wave trade (for the report page)
  const out = {};
  for (const [sym, t] of Object.entries(S.trades).filter(([, t]) => !t.sentExit)) {
    try {
      const o = await E.api(E.BASE, `/v2/orders/${t.id}?nested=true`), open = await E.api(E.BASE, `/v2/orders?status=open&symbols=${sym}&limit=50`), openNested = await E.api(E.BASE, `/v2/orders?status=open&symbols=${sym}&nested=true&limit=50`);
      let pos = null; try { pos = await E.api(E.BASE, `/v2/positions/${sym}`); } catch {}
      const f = x => ({ id: x.id, type: x.type, side: x.side, qty: x.qty, status: x.status, stop: x.stop_price, cls: x.order_class, replaced_by: x.replaced_by, legs: (x.legs || []).map(f) });
      out[sym] = { legId: t.legId, parent: f(o), open: open.map(f), openNested: openNested.map(f), position: pos && { qty: pos.qty, avg: pos.avg_entry_price, price: pos.current_price, upl: pos.unrealized_pl } };
    } catch (e) { out[sym] = { error: e.message }; }
  }
  return out;
}
export const _tick = () => tick();
export const _state = S;
