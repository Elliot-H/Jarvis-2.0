// Elis x DATABENTO (Owner 2026-11-28): order-flow data that shows big buyers/sellers BEFORE price moves.
// Key: Railway variable DATABENTO_API_KEY (never stored in the repo). Spending cap: DATABENTO_BUDGET_USD (default $20); past the cap
// Elis stops calling Databento and says so. Dataset: Nasdaq TotalView-ITCH (XNAS.ITCH, from May 2018) - every order and trade on Nasdaq.
// Variables at each cut moment T (only what was known before T):
//   dbFlow     share of volume where the BUYER was the aggressor (crossed the spread) in the 5 minutes before T
//   dbBigFlow  the same, but only big prints (>= 1,000 shares): what the whales were doing
//   dbBook     10-level order-book imbalance at T: resting buy size vs resting sell size (walls)
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'databento-state.json');
const BASE = 'https://hist.databento.com/v0/timeseries.get_range', DATASET = process.env.DATABENTO_DATASET || 'XNAS.ITCH', START = '2018-05-01';
const PRICE_PER_GB = +(process.env.DATABENTO_PRICE_PER_GB || 1);   // conservative estimate for the cap; the real bill is usually lower
export const KEYS = ['dbFlow', 'dbBigFlow', 'dbBook'];
const key = () => (process.env.DATABENTO_API_KEY || '').trim();
const fp = () => { let h = 0; for (const ch of key()) h = (h * 31 + ch.charCodeAt(0)) | 0; return String(h); };   // fingerprint, not the key
// usable = a key is set AND it has not been refused (a new key in Railway clears the refusal)
// 2026-12-15 Owner cutting paid data: Databento is usage-billed and no live strategy needs it, so calls are OFF unless DATABENTO_ON=1.
export const enabled = () => process.env.DATABENTO_ON === '1' && !!key() && !(st.authFailed && st.authFailedKey === fp());
const st = (() => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { bytes: 0, calls: 0, fails: 0, last: '', capped: false }; } })();
const save = () => { try { fs.writeFileSync(SF, JSON.stringify(st)); } catch {} };
export const budget = () => +(process.env.DATABENTO_BUDGET_USD || 20);
export const spentUSD = () => Math.round(st.bytes / 1e9 * PRICE_PER_GB * 100) / 100;
export const status = () => ({ keySet: !!key(), enabled: enabled(), dataset: DATASET, calls: st.calls, fails: st.fails, estSpentUSD: spentUSD(), budgetUSD: budget(), capped: st.capped, last: st.last, authFailed: !!(st.authFailed && st.authFailedKey === fp()) });
let onCap = null; export const setOnCap = f => { onCap = f; };
export async function range(schema, sym, startMs, endMs, limit = 20000) {
  if (!enabled()) return null;
  if (spentUSD() >= budget()) { if (!st.capped) { st.capped = true; save(); onCap?.(`Databento spending cap reached (~$${spentUSD()} of $${budget()}); Elis stopped calling it. Raise DATABENTO_BUDGET_USD in Railway to continue.`); } return null; }
  const q = new URLSearchParams({ dataset: DATASET, symbols: sym, schema, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(), stype_in: 'raw_symbol', encoding: 'csv', pretty_px: 'true', pretty_ts: 'true', limit: String(limit) });
  try {
    const r = await fetch(`${BASE}?${q}`, { headers: { Authorization: 'Basic ' + Buffer.from(key() + ':').toString('base64') }, signal: AbortSignal.timeout(25000) });
    const txt = await r.text(); st.calls++;
    if (r.status === 401 || r.status === 403) { st.authFailed = true; st.authFailedKey = fp(); st.last = `${r.status} key refused`; save(); onCap?.('Databento refused the API key (check DATABENTO_API_KEY in Railway, including the "db-" prefix).'); return null; }
    if (!r.ok) { st.fails++; st.last = `${r.status} ${txt.slice(0, 120)}`; save(); return null; }
    st.bytes += txt.length * 0.6;
    if (st.calls % 25 === 0) save();
    return parseCsv(txt);
  } catch (e) { st.fails++; st.last = e.message; return null; }
}
// Databento CSV: header line, then one record per line (no quoted commas in these schemas)
export function parseCsv(txt) { const lines = String(txt || '').split('\n').filter(Boolean); if (!lines.length) return []; const h = lines[0].split(',');
  if (h[0].startsWith('{')) return lines.map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  return lines.slice(1).map(l => { const v = l.split(','), o = {}; h.forEach((k, i) => { o[k] = v[i]; }); return o; }); }
const bk = (v, c, n) => { if (v == null || !Number.isFinite(v)) return null; for (let i = 0; i < c.length; i++) if (v < c[i]) return n[i]; return n[c.length]; };
// aggressor flow: Databento marks the side that initiated each trade (B = buyer crossed the spread, A = seller)
export function flowOf(trades, minSize = 0) {
  let b = 0, a = 0; for (const t of trades || []) { const s = +t.size; if (!(s >= minSize)) continue; if (t.side === 'B') b += s; else if (t.side === 'A') a += s; }
  return b + a ? b / (b + a) : null;
}
export function bookOf(rec) {
  if (!rec) return null; let bid = 0, ask = 0;
  if (Array.isArray(rec.levels)) for (const l of rec.levels) { bid += +l.bid_sz || 0; ask += +l.ask_sz || 0; }
  else for (let i = 0; i < 10; i++) { const s = String(i).padStart(2, '0'); bid += +rec[`bid_sz_${s}`] || 0; ask += +rec[`ask_sz_${s}`] || 0; }
  return bid + ask ? (bid - ask) / (bid + ask) : null;
}
export async function featuresAt(sym, T, d) {
  if (!enabled() || d < START) return {};
  const tr = await range('trades', sym, T - 300e3, T), bookRecs = await range('mbp-10', sym, T - 1000, T, 5000);
  const f = flowOf(tr), fb = flowOf(tr, 1000), ib = bookOf(bookRecs?.at(-1));
  return { dbFlow: bk(f, [0.4, 0.47, 0.53, 0.6], ['sellers aggressive', 'sellers leaning', 'balanced', 'buyers leaning', 'buyers aggressive']),
    dbBigFlow: (tr || []).filter(t => +t.size >= 1000).length < 3 ? 'no big prints' : bk(fb, [0.35, 0.65], ['big prints selling', 'big prints mixed', 'big prints buying']),
    dbBook: bk(ib, [-0.4, -0.15, 0.15, 0.4], ['sell wall (book heavy on asks)', 'book leaning asks', 'book balanced', 'book leaning bids', 'buy wall (book heavy on bids)']) };
}

// ENRICH (Owner 2026-11-29): fill Databento data into every chart of the years already collected (cost is tiny), in place, resumable.
export const enrichState = { year: null, done: 0, todo: 0, filled: 0, running: false };
export async function enrichYear(H, y, { log = () => {}, par = 10, paused = () => false } = {}) {
  const arr = H.rawYear(y); if (!arr) return null; const idx = KEYS.map(k => H.KEYS.indexOf(k)), dayOf = T => new Date(T - 5 * 3600e3).toISOString().slice(0, 10);
  const todo = arr.filter(s => s.sym && s.T && idx.every(i => s.v[i] == null) && !s.dbTried && dayOf(s.T) >= START);
  Object.assign(enrichState, { year: y, done: 0, todo: todo.length, filled: 0, running: true }); log(`databento fill ${y}: ${todo.length} charts to fill`);
  for (let i = 0; i < todo.length; i += par) {
    while (paused()) await new Promise(r => setTimeout(r, 60e3));
    if (!enabled()) { enrichState.running = false; H.saveSamples(y, arr); return null; }
    await Promise.all(todo.slice(i, i + par).map(async s => { const g = await featuresAt(s.sym, s.T, dayOf(s.T)).catch(() => ({})); s.dbTried = 1; let any = false; KEYS.forEach((k, j) => { if (idx[j] >= 0 && g[k] != null) { s.v[idx[j]] = g[k]; any = true; } }); if (any) enrichState.filled++; }));
    enrichState.done = Math.min(todo.length, i + par);
    if (enrichState.done % 3000 < par) { H.saveSamples(y, arr); log(`databento fill ${y}: ${enrichState.done} of ${todo.length}, ${enrichState.filled} filled, ~$${spentUSD()}`); }
  }
  H.saveSamples(y, arr); enrichState.running = false; log(`databento fill ${y}: done, ${enrichState.filled} of ${todo.length} charts got data`); return enrichState.filled;
}

// ===== v2 order-flow read (Owner 2026-11-29: "figure out what the data is telling you") =====
// Order flow predicts the next MINUTES, so: richer flow features before T, and the real outcome 1 / 2 / 5 minutes after T,
// both from Databento itself. Features use only events before T; outcomes only events after T.
export const KEYS2 = ['dbFlow1', 'dbFlow15', 'dbAccel', 'dbOfi30', 'dbOfi120', 'dbBook1', 'dbIntensity', 'dbDiverge'];
const lvl = (r, i = 0) => (Array.isArray(r?.levels) ? r.levels[i] : r ? { bid_px: r[`bid_px_0${i}`], ask_px: r[`ask_px_0${i}`], bid_sz: r[`bid_sz_0${i}`], ask_sz: r[`ask_sz_0${i}`] } : null);
const tsOf = r => Date.parse(r.ts_event || r.ts_recv || 0);
export function ofi(recs) {   // order-flow imbalance at the best bid/ask (Cont, Kukanov & Stoikov), normalised by average depth
  let e = 0, depth = 0, n = 0, p = null;
  for (const r of recs || []) { const l = lvl(r); if (!l) continue; const b = +l.bid_px, a = +l.ask_px, bs = +l.bid_sz, as = +l.ask_sz; if (!(b > 0 && a > 0)) continue;
    if (p) e += (b >= p.b ? bs : 0) - (b <= p.b ? p.bs : 0) - (a <= p.a ? as : 0) + (a >= p.a ? p.as : 0); depth += bs + as; n++; p = { b, a, bs, as }; }
  return n > 2 && depth > 0 ? e / (depth / n) : null;
}
export function outcomes(trades, T) {   // direction 1/2/5 min after T from the last trade before T ('flat' inside +/-0.02%)
  const before = trades.filter(t => tsOf(t) < T), after = trades.filter(t => tsOf(t) >= T); const p0 = +before.at(-1)?.price; if (!(p0 > 0)) return null;
  return [1, 2, 5].map(m => { const w = after.filter(t => tsOf(t) < T + m * 60e3); const p = +(w.at(-1)?.price ?? p0); if (!(p > 0)) return null; const r = p / p0 - 1; return r > 0.0002 ? 'up' : r < -0.0002 ? 'down' : 'flat'; });
}
export async function featuresAt2(sym, T, d) {
  if (!enabled() || d < START) return null;
  const [tr, top, deep] = await Promise.all([range('trades', sym, T - 300e3, T + 300e3, 60000), range('bbo-1s', sym, T - 120e3, T, 200), range('mbp-10', sym, T - 1000, T, 2000)]);
  if (!tr) return null; const pre = tr.filter(t => tsOf(t) < T), win = ms => pre.filter(t => tsOf(t) >= T - ms);
  const f1 = flowOf(win(60e3)), f5 = flowOf(win(300e3)), f15 = f5, fb = flowOf(win(300e3), 1000);
  const p5a = +win(300e3)[0]?.price, pNow = +pre.at(-1)?.price, move5 = p5a > 0 && pNow > 0 ? pNow / p5a - 1 : null;
  const n1 = win(60e3).length, n5 = win(300e3).length, inten = n5 ? n1 / (n5 / 5) : null;
  const o30 = ofi((top || []).filter(r => tsOf(r) >= T - 30e3)), o120 = ofi(top || []), deepRec = deep?.at(-1), b1 = (l => (l && +l.bid_sz + +l.ask_sz > 0 ? (+l.bid_sz - +l.ask_sz) / (+l.bid_sz + +l.ask_sz) : null))(lvl(deepRec));
  const F = (v, c, n) => bk(v, c, n), side5 = f5 == null ? null : f5 - 0.5;
  return {
    f: { dbFlow: F(f5, [0.4, 0.47, 0.53, 0.6], ['sellers aggressive', 'sellers leaning', 'balanced', 'buyers leaning', 'buyers aggressive']),
      dbBigFlow: win(300e3).filter(t => +t.size >= 1000).length < 3 ? 'no big prints' : F(fb, [0.35, 0.65], ['big prints selling', 'big prints mixed', 'big prints buying']),
      dbBook: F(bookOf(deepRec), [-0.4, -0.15, 0.15, 0.4], ['sell wall (book heavy on asks)', 'book leaning asks', 'book balanced', 'book leaning bids', 'buy wall (book heavy on bids)']),
      dbFlow1: F(f1, [0.35, 0.47, 0.53, 0.65], ['last minute: heavy selling', 'last minute: selling', 'last minute: balanced', 'last minute: buying', 'last minute: heavy buying']),
      dbFlow15: null,
      dbAccel: f1 == null || f5 == null ? null : F(f1 - f5, [-0.15, -0.05, 0.05, 0.15], ['selling speeding up', 'selling picking up', 'steady', 'buying picking up', 'buying speeding up']),
      dbOfi30: F(o30, [-2, -0.5, 0.5, 2], ['bid side draining fast', 'bid side draining', 'quotes balanced', 'ask side draining', 'ask side draining fast']),
      dbOfi120: F(o120, [-3, -1, 1, 3], ['2 min: sell pressure on quotes', '2 min: mild sell pressure', '2 min: quotes balanced', '2 min: mild buy pressure', '2 min: buy pressure on quotes']),
      dbBook1: F(b1, [-0.5, -0.15, 0.15, 0.5], ['best ask much bigger', 'best ask bigger', 'best bid/ask even', 'best bid bigger', 'best bid much bigger']),
      dbIntensity: F(inten, [0.5, 1.5, 3], ['trading quiet', 'trading normal', 'trading burst', 'trading frenzy']),
      dbDiverge: move5 == null || side5 == null ? null : move5 < -0.001 && side5 > 0.05 ? 'falling but buyers absorbing' : move5 > 0.001 && side5 < -0.05 ? 'rising but sellers distributing' : move5 < -0.001 ? 'falling with sellers' : move5 > 0.001 ? 'rising with buyers' : 'flat' },
    o: outcomes(tr, T) };
}
// fill v2 order flow + short outcomes into every chart of a finished year (resumable via db2)
export const enrich2State = { year: null, done: 0, todo: 0, filled: 0, running: false };
export async function enrichYear2(H, y, { log = () => {}, par = 16, paused = () => false, every = 3000, onProgress = null } = {}) {
  const arr = H.rawYear(y); if (!arr) return null; const ix = Object.fromEntries([...KEYS, ...KEYS2].map(k => [k, H.KEYS.indexOf(k)])), dayOf = T => new Date(T - 5 * 3600e3).toISOString().slice(0, 10);
  const ci = H.KEYS.indexOf('cut'), keep = s => s.v[ci] === 'swing turn' || ((s.T / 60000) % 10) < 4;
  const hashT = s => { let h = (s.T / 1000) | 0; h = Math.imul(h ^ (h >>> 15), 2246822507); return (h ^ (h >>> 13)) >>> 0; };
  // spread across the whole year first (shuffled), so a usable read exists early and sharpens as more charts are filled
  const todo = arr.filter(s => s.sym && s.T && !s.db2 && dayOf(s.T) >= START && keep(s)).sort((a, b) => hashT(a) - hashT(b));
  Object.assign(enrich2State, { year: y, done: 0, todo: todo.length, filled: 0, running: true }); log(`order flow v2 ${y}: ${todo.length} charts to read`);
  for (let i = 0; i < todo.length; i += par) {
    while (paused()) await new Promise(r => setTimeout(r, 60e3));
    if (!enabled()) { enrich2State.running = false; H.saveSamples(y, arr); return null; }
    await Promise.all(todo.slice(i, i + par).map(async s => { const g = await featuresAt2(s.sym, s.T, dayOf(s.T)).catch(() => null); s.db2 = 1; if (!g) return;
      for (const [k, v] of Object.entries(g.f)) if (v != null && ix[k] >= 0) { while (s.v.length <= ix[k]) s.v.push(null); s.v[ix[k]] = v; } if (g.o) s.o = g.o; enrich2State.filled++; }));
    enrich2State.done = Math.min(todo.length, i + par);
    if (enrich2State.done % 500 < par && enrich2State.done % every >= par) H.saveSamples(y, arr);
    if (enrich2State.done % every < par) { H.saveSamples(y, arr); log(`order flow v2 ${y}: ${enrich2State.done} of ${todo.length}, ${enrich2State.filled} read, ~$${spentUSD()}`); if (onProgress) await onProgress(enrich2State.done).catch(() => {}); }
  }
  H.saveSamples(y, arr); enrich2State.running = false; log(`order flow v2 ${y}: done, ${enrich2State.filled} of ${todo.length}`); return enrich2State.filled;
}
