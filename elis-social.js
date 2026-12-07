// Rocket social logger (Owner 2026-12-07: "people get the info and jump on the bandwagon"). Our history has no social data, so
// from today the server records it live for every premarket mover: StockTwits trending list (every 5 min) and, for each stock
// trading >= +10% over yesterday's close (scanned every 5 min, 4:00-11:30 ET), its StockTwits stream (message count, times,
// bull/bear tags, watchers) on first sight and every 15 min. Saved per day to elis/rocket/social/{date}.json for the Rocket study.
import * as E from './elis.js';
import * as L from './elis-learn.js';

export const status = { lastTick: '', error: '', movers: 0, streams: 0, lastPublish: '' };
const ST = 'https://api.stocktwits.com/api/2';
const day = { date: '', trending: [], movers: {} };
const getJ = async u => { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Elis research)', Accept: 'application/json' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status} ${u.split('?')[0]}`); return r.json(); };
let lastTrend = 0, lastScan = 0, lastPub = 0;

async function scanMovers() {
  // Alpaca's plan refuses recent SIP snapshots (403), so movers come from Massive's gainers snapshot (covers premarket; may lag ~15 min)
  const key = (process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || '').trim(), base = process.env.MASSIVE_BASE || 'https://api.polygon.io';
  const r = await fetch(`${base}/v2/snapshot/locale/us/markets/stocks/gainers?apiKey=${key}`, { signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`massive gainers ${r.status}`);
  const j = await r.json(), out = [];
  for (const t of j.tickers || []) { const pc = t.prevDay?.c, px = t.lastTrade?.p || t.min?.c || t.day?.c; if (pc >= 0.5 && px && px / pc - 1 >= 0.10) out.push({ s: t.ticker, pc, px, v: t.min?.av || t.day?.v || 0 }); }
  return out.sort((a, b) => b.px / b.pc - a.px / a.pc);
}

async function stream(sym) {
  const j = await getJ(`${ST}/streams/symbol/${sym}.json`);
  const msgs = (j.messages || []).map(m => [m.created_at, m.entities?.sentiment?.basic || '', (m.body || '').length, m.user?.followers || 0]);
  return { at: new Date().toISOString(), watchers: j.symbol?.watchlist_count ?? null, msgs };
}

async function tick() {
  const now = E.et(); status.lastTick = new Date().toISOString();
  if (now.min < 240 || now.min > 690) return;
  if (day.date !== now.date) Object.assign(day, { date: now.date, trending: [], movers: {} });
  if (Date.now() - lastTrend > 10 * 60e3) { lastTrend = Date.now(); try { const j = await getJ(`${ST}/trending/symbols.json`); day.trending.push([new Date().toISOString(), (j.symbols || []).map(x => x.symbol)]); } catch (e) { status.error = e.message; } }
  if (Date.now() - lastScan > 5 * 60e3) {
    lastScan = Date.now(); const mv = await scanMovers(); status.movers = mv.length; let calls = 0;
    for (const m of mv.slice(0, 40)) {
      const rec = day.movers[m.s] = day.movers[m.s] || { pc: m.pc, first: new Date().toISOString(), px: [], st: [] };
      rec.px.push([new Date().toISOString(), m.px, m.v]);
      const lastSt = rec.st.at(-1); if (calls >= 6 || (lastSt && Date.now() - Date.parse(lastSt.at) < 15 * 60e3)) continue;
      try { rec.st.push(await stream(m.s)); calls++; status.streams++; } catch (e) { status.error = e.message; if (/429/.test(e.message)) break; }
    }
  }
}
async function publish() {
  if (!day.date || Date.now() - lastPub < 15 * 60e3) return; lastPub = Date.now();
  const r = await L.publish(`elis/rocket/social/${day.date}.json`, JSON.stringify(day)).catch(e => e.message); status.lastPublish = `${new Date().toISOString()} ${r}`;
}
let timer = null, busy = false;
export function start() {
  if (timer || process.env.ELIS_SOCIAL === '0') return false;
  timer = setInterval(() => { if (busy) return; busy = true; tick().catch(e => { status.error = e.message; }).finally(() => { busy = false; publish().catch(() => {}); }); }, 60e3);
  setInterval(() => sthistNow(m => console.log('[elis-social] ' + m)).catch(() => {}), 5 * 60e3);
  return true;
}

// ===== StockTwits HISTORY for past Rocket ignitions (Owner 2026-12-07: "scroll StockTwits backwards"). Side lane, resumable.
// Request elis/rocket/sthist_req.json {id, items: [[sym, ignitionUtcMs], ...]}. StockTwits message ids rise with time, so
// first map id -> time (interpolation search on SPY's stream, cached per day), then for each ignition fetch the stream with
// max = the id at the ignition: the messages posted BEFORE it (1 page = up to 30). Throttled to 1 call / 30 s while the live logger runs (4:00-11:30 ET), else 1 / 18 s (StockTwits allows ~200/hour per IP); backs off on 429.
// Output elis/rocket/sthist-{id}.json {"SYM|ms": [[created_at, sentiment, followers], ...]}.
import fs from 'node:fs';
import path from 'node:path';
const SDIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis');
export const histStatus = { id: '', running: false, done: 0, total: 0, calls: 0, error: '' };
let lastCall = 0;
async function stGet(u) {
  for (let t = 0; t < 6; t++) {
    const live = E.et().min >= 240 && E.et().min <= 690, wait = (live ? 30e3 : 18e3) - (Date.now() - lastCall); if (wait > 0) await new Promise(r => setTimeout(r, wait)); lastCall = Date.now(); histStatus.calls++;
    try { return await getJ(u); } catch (e) { histStatus.error = e.message; if (/429/.test(e.message)) await new Promise(r => setTimeout(r, 5 * 60e3)); else if (/404/.test(e.message)) return null; }
  }
  return null;
}
// id -> time: interpolation search with a plain halving every 3rd step; cache keys carry 'v2:' because earlier ids were not converged.
async function idAt(ms, cache) {
  const key = 'v2:' + new Date(ms).toISOString().slice(0, 13); if (cache[key]) return cache[key];
  let lo = 0, hi = 0, loT = 0, hiT = 0;
  const probe = async id => { const j = await stGet(`${ST}/streams/symbol/SPY.json${id ? `?max=${id}` : ''}`); const m = j?.messages?.[0]; histStatus.lastProbe = m ? [id, m.id, m.created_at] : [id, 'none']; return m ? [m.id, Date.parse(m.created_at)] : null; };
  const now = cache.now && Date.now() - cache.now[2] < 6 * 3600e3 ? cache.now : await probe(0).then(p => p && (cache.now = [...p, Date.now()])); if (!now) return null; hi = now[0]; hiT = now[1]; lo = 1; loT = Date.parse('2010-01-01');
  for (const [i, t] of Object.entries(cache.pts || {})) { const id = +i; if (t <= ms && t > loT) { lo = id; loT = t; } if (t >= ms && t < hiT) { hi = id; hiT = t; } }
  for (let k = 0; k < 30 && hi - lo > 200 && hiT - ms > 2 * 3600e3; k++) {
    const f = Math.min(0.98, Math.max(0.02, (ms - loT) / Math.max(1, hiT - loT))), guess = Math.round(lo + (hi - lo) * (k % 3 === 2 ? 0.5 : f));
    const p = await probe(guess); if (!p) break; (cache.pts = cache.pts || {})[p[0]] = p[1];
    if (p[1] <= ms) { lo = p[0]; loT = p[1]; } else { hi = guess; hiT = p[1]; }
  }
  return (cache[key] = hi);
}
export async function sthistNow(log = () => {}) {
  if (histStatus.running) return; const raw = await (await import('./elis-dailybars.js')).ghRaw('elis/rocket/sthist_req.json').catch(() => null);
  if (!raw) return; const req = JSON.parse(raw.toString());
  const CF = path.join(SDIR, `sthist-${req.id}.json`); let S = {}; try { S = JSON.parse(fs.readFileSync(CF, 'utf8')); } catch {}
  if (S.done) return; S.out = S.out || {}; S.cache = S.cache || {};
  Object.assign(histStatus, { id: req.id, running: true, total: req.items.length, done: Object.keys(S.out).length, error: '' });
  try {
    for (const [sym, ms] of req.items) {
      const k = `${sym}|${ms}`; if (S.out[k] && !(S.out[k].length === 1 && S.out[k][0][0] === null && !S.retried?.[k])) continue; if (S.out[k]) (S.retried = S.retried || {})[k] = 1;
      const id = await idAt(ms, S.cache); let msgs = [];
      if (id) { let max = id;
        for (let p = 0; p < 1; p++) { const j = await stGet(`${ST}/streams/symbol/${sym}.json?max=${max}`); const m = (j?.messages || []).filter(x => Date.parse(x.created_at) <= ms);
          msgs.push(...m.map(x => [x.created_at, x.entities?.sentiment?.basic || '', x.user?.followers || 0])); if (!j?.cursor?.more || !m.length || Date.parse(m.at(-1).created_at) < ms - 3 * 86400e3) break; max = j.cursor.max; } }
      S.out[k] = msgs.length ? msgs : [[null]]; histStatus.done++;
      if (histStatus.done % 10 === 0) { fs.mkdirSync(SDIR, { recursive: true }); fs.writeFileSync(CF, JSON.stringify(S)); }
      if (histStatus.done % 25 === 0) await L.publish(`elis/rocket/sthist-${req.id}.json`, JSON.stringify(S.out)).catch(() => {});
    }
    const r = await L.publish(`elis/rocket/sthist-${req.id}.json`, JSON.stringify(S.out)); if (r !== 'ok') throw new Error('publish ' + r);
    S.done = true; fs.writeFileSync(CF, JSON.stringify(S)); log(`sthist ${req.id} done`);
  } catch (e) { histStatus.error = e.message; } finally { histStatus.running = false; }
}
