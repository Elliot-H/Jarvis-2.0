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
export const enabled = () => !!key() && !(st.authFailed && st.authFailedKey === fp());
const st = (() => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { bytes: 0, calls: 0, fails: 0, last: '', capped: false }; } })();
const save = () => { try { fs.writeFileSync(SF, JSON.stringify(st)); } catch {} };
export const budget = () => +(process.env.DATABENTO_BUDGET_USD || 20);
export const spentUSD = () => Math.round(st.bytes / 1e9 * PRICE_PER_GB * 100) / 100;
export const status = () => ({ keySet: !!key(), enabled: enabled(), dataset: DATASET, calls: st.calls, fails: st.fails, estSpentUSD: spentUSD(), budgetUSD: budget(), capped: st.capped, last: st.last, authFailed: !!(st.authFailed && st.authFailedKey === fp()) });
let onCap = null; export const setOnCap = f => { onCap = f; };
async function range(schema, sym, startMs, endMs, limit = 20000) {
  if (!enabled()) return null;
  if (spentUSD() >= budget()) { if (!st.capped) { st.capped = true; save(); onCap?.(`Databento spending cap reached (~$${spentUSD()} of $${budget()}); Elis stopped calling it. Raise DATABENTO_BUDGET_USD in Railway to continue.`); } return null; }
  const q = new URLSearchParams({ dataset: DATASET, symbols: sym, schema, start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString(), stype_in: 'raw_symbol', encoding: 'json', pretty_px: 'true', pretty_ts: 'true', limit: String(limit) });
  try {
    const r = await fetch(`${BASE}?${q}`, { headers: { Authorization: 'Basic ' + Buffer.from(key() + ':').toString('base64') }, signal: AbortSignal.timeout(25000) });
    const txt = await r.text(); st.calls++;
    if (r.status === 401 || r.status === 403) { st.authFailed = true; st.authFailedKey = fp(); st.last = `${r.status} key refused`; save(); onCap?.('Databento refused the API key (check DATABENTO_API_KEY in Railway, including the "db-" prefix).'); return null; }
    if (!r.ok) { st.fails++; st.last = `${r.status} ${txt.slice(0, 120)}`; save(); return null; }
    st.bytes += txt.length * 0.35;   // JSON is ~3x the billed binary size
    if (st.calls % 25 === 0) save();
    return txt.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch (e) { st.fails++; st.last = e.message; return null; }
}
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
