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
let assets = null, assetsAt = 0, lastTrend = 0, lastScan = 0, lastPub = 0;

async function scanMovers() {
  if (!assets || Date.now() - assetsAt > 6 * 3600e3) { assets = (await E.api(E.BASE, '/v2/assets?status=active&asset_class=us_equity')).filter(a => a.tradable && /^[A-Z]{1,5}$/.test(a.symbol)).map(a => a.symbol); assetsAt = Date.now(); }
  const out = [];
  for (let i = 0; i < assets.length; i += 400) {
    const snap = await E.api(E.DATA, `/v2/stocks/snapshots?symbols=${assets.slice(i, i + 400).join(',')}&feed=sip`, {}, true);
    for (const [s, x] of Object.entries(snap || {})) { const pc = x?.prevDailyBar?.c, px = x?.latestTrade?.p; if (pc >= 0.5 && px && px / pc - 1 >= 0.10) out.push({ s, pc, px, v: x?.dailyBar?.v || x?.minuteBar?.v || 0 }); }
  }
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
  if (Date.now() - lastTrend > 5 * 60e3) { lastTrend = Date.now(); try { const j = await getJ(`${ST}/trending/symbols.json`); day.trending.push([new Date().toISOString(), (j.symbols || []).map(x => x.symbol)]); } catch (e) { status.error = e.message; } }
  if (Date.now() - lastScan > 5 * 60e3) {
    lastScan = Date.now(); const mv = await scanMovers(); status.movers = mv.length; let calls = 0;
    for (const m of mv.slice(0, 40)) {
      const rec = day.movers[m.s] = day.movers[m.s] || { pc: m.pc, first: new Date().toISOString(), px: [], st: [] };
      rec.px.push([new Date().toISOString(), m.px, m.v]);
      const lastSt = rec.st.at(-1); if (calls >= 12 || (lastSt && Date.now() - Date.parse(lastSt.at) < 15 * 60e3)) continue;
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
  return true;
}
