// Elis NEWS BACKFILL (2026-11-29): the independent review found the replay's news download failing silently (every chart = "no news"),
// so news was never actually tested. This fills real Alpaca/Benzinga news into the already-collected charts (they carry sym + cut time T):
// overnight news (before the open), the last hour before the cut, by outlet/author, tone, type and headline count. Every failure is counted
// and the last error kept (shown on /elis-report as newsFill), so it can never fail silently again.
import * as RD from './elis-read.js';
import * as E from './elis.js';
import { catOf } from './elis-learn.js';

export const status = { year: null, days: 0, doneDays: 0, calls: 0, items: 0, samples: 0, withNews: 0, errors: 0, lastError: '', running: false };
const pause = ms => new Promise(r => setTimeout(r, ms));
async function A(p) { for (let i = 0; ; i++) { try { status.calls++; return await E.api(E.DATA, p, {}, true); } catch (e) { status.errors++; status.lastError = String(e.message).slice(0, 200); if (i >= 4 || (e.status && e.status !== 429 && e.status < 500)) throw e; await pause(Math.min(30e3, 2000 * 2 ** i)); } } }
const dayOf = T => new Date(T - 5 * 3600e3).toISOString().slice(0, 10);
export async function dayNews(syms, d) {
  const out = [];
  for (let i = 0; i < syms.length; i += 20) { let token = '', pages = 0;
    do { const q = new URLSearchParams({ symbols: syms.slice(i, i + 20).join(','), start: new Date(E.etMs(d, 570) - 18 * 3600e3).toISOString(), end: new Date(E.etMs(d, 960)).toISOString(), limit: '50', sort: 'asc' }); if (token) q.set('page_token', token);
      const j = await A(`/v1beta1/news?${q}`); out.push(...(j.news || [])); token = j.next_page_token || ''; } while (token && ++pages < 25); }
  status.items += out.length;
  return out.map(n => ({ t: Date.parse(n.created_at), syms: n.symbols || [], tone: RD.tone(n.headline), cat: catOf(n.headline, true), src: [n.source, n.author].filter(Boolean).join('/').slice(0, 60) || 'unknown' }));
}
// the same variables samplesForDay builds, from the news known at the cut
export function newsVars(items, t0, T) {
  const pre = items.filter(x => x.t < t0), pos = pre.filter(x => x.tone === 'pos').length, neg = pre.filter(x => x.tone === 'neg').length, hr = items.filter(x => x.t >= T - 3600e3 && x.t < T);
  const by = a => (a.length ? `${a.at(-1).src}: ${a.at(-1).tone || 'neutral'}` : 'no news'), nc = hr.length;
  return { news: !pre.length ? 'no news' : pos > neg ? 'news pos' : neg > pos ? 'news neg' : 'news neutral', newsType: pre.length ? pre.at(-1).cat || 'other' : 'none', newsBy: by(pre), newsByHour: by(hr),
    newsCount: nc === 0 ? 'no headlines last hour' : nc === 1 ? '1 headline last hour' : nc <= 3 ? '2-3 headlines last hour' : '4+ headlines last hour' };
}
export async function fillYear(H, y, { log = () => {}, paused = () => false } = {}) {
  const arr = H.rawYear(y); if (!arr) return null; const ix = Object.fromEntries(['news', 'newsType', 'newsBy', 'newsByHour', 'newsCount'].map(k => [k, H.KEYS.indexOf(k)]));
  const byDay = new Map(); for (const s of arr) { if (!s.sym || !s.T || s.nw) continue; const d = dayOf(s.T); (byDay.get(d) || byDay.set(d, []).get(d)).push(s); }
  const days = [...byDay.keys()].sort(); Object.assign(status, { year: y, days: days.length, doneDays: 0, running: true }); log(`news fill ${y}: ${days.length} days`);
  for (const d of days) {
    while (paused()) await pause(60e3);
    const S = byDay.get(d); let items;
    try { items = await dayNews([...new Set(S.map(s => s.sym))], d); } catch (e) { log(`news fill ${d}: ${status.lastError}`); continue; }   // the day is retried on the next run
    const t0 = E.etMs(d, 570);
    for (const s of S) { const v = newsVars(items.filter(x => x.syms.includes(s.sym)), t0, s.T); for (const [k, val] of Object.entries(v)) if (ix[k] >= 0) { while (s.v.length <= ix[k]) s.v.push(null); s.v[ix[k]] = val; } s.nw = 1; status.samples++; if (v.news !== 'no news' || v.newsCount !== 'no headlines last hour') status.withNews++; }
    status.doneDays++; if (status.doneDays % 20 === 0) { H.saveSamples(y, arr); log(`news fill ${y}: ${status.doneDays}/${days.length} days, ${status.items} headlines, ${status.errors} errors`); }
  }
  H.saveSamples(y, arr); status.running = false; log(`news fill ${y}: done, ${status.withNews} of ${status.samples} charts had news`); return status.withNews;
}

// probe: how far back does this account's news history go? (NVDA on known news days)
export let probe = null;
export async function runProbe() {
  const days = ['2020-05-21', '2023-05-25', '2024-05-23', '2025-02-27', '2025-08-28', '2026-02-26', '2026-08-27'], out = {};
  for (const d of days) { try { const q = new URLSearchParams({ symbols: 'NVDA', start: `${d}T00:00:00Z`, end: `${d}T23:59:00Z`, limit: '50' }); const j = await E.api(E.DATA, `/v1beta1/news?${q}`, {}, true); out[d] = (j.news || []).length; } catch (e) { out[d] = 'error ' + String(e.message).slice(0, 80); } }
  probe = { at: new Date().toISOString(), nvdaHeadlines: out }; return probe;
}

// ===== MASSIVE (formerly Polygon) news history (Owner 2026-11-29: Alpaca's news history is empty on this account) =====
// Key: Railway variable MASSIVE_API_KEY. One request pages through a stock's whole year of news; the cut-time variables are then built
// exactly as above (only headlines published before the cut count). Massive's own per-stock sentiment is used when it has one.
const MKEY = () => (process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || '').trim();
const MBASE = () => process.env.MASSIVE_BASE || 'https://api.polygon.io';
export const massiveOn = () => !!MKEY();
export const mstatus = { calls: 0, errors: 0, lastError: '', symbols: 0, items: 0 };
async function mget(url) {
  for (let i = 0; ; i++) {
    try { mstatus.calls++; const u = new URL(url.startsWith('http') ? url : MBASE() + url); if (!u.searchParams.get('apiKey')) u.searchParams.set('apiKey', MKEY());
      const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); const t = await r.text();
      if (r.status === 429) { await pause(Math.min(60e3, 3000 * 2 ** i)); if (i < 6) continue; }
      if (!r.ok) { mstatus.errors++; mstatus.lastError = `${r.status} ${t.slice(0, 150)}`; if (r.status === 401 || r.status === 403) throw Object.assign(new Error('Massive refused the key'), { fatal: true }); if (i >= 3) return null; await pause(2000 * (i + 1)); continue; }
      return JSON.parse(t);
    } catch (e) { if (e.fatal) throw e; mstatus.errors++; mstatus.lastError = e.message; if (i >= 3) return null; await pause(2000 * (i + 1)); }
  }
}
export async function yearNewsFor(sym, y) {
  const out = []; let url = `/v2/reference/news?${new URLSearchParams({ ticker: sym, 'published_utc.gte': `${y}-01-01T00:00:00Z`, 'published_utc.lte': `${y}-12-31T23:59:59Z`, order: 'asc', sort: 'published_utc', limit: '1000' })}`, pages = 0;
  while (url && pages++ < 30) { const j = await mget(url); if (!j) break;
    for (const n of j.results || []) { const ins = (n.insights || []).find(x => x.ticker === sym), s = ins?.sentiment;
      out.push({ t: Date.parse(n.published_utc), syms: n.tickers || [sym], tone: s === 'positive' ? 'pos' : s === 'negative' ? 'neg' : s === 'neutral' ? 'neutral' : RD.tone(n.title || ''), cat: catOf(n.title || '', true), src: [n.publisher?.name, n.author].filter(Boolean).join('/').slice(0, 60) || 'unknown' }); }
    url = j.next_url || ''; }
  mstatus.symbols++; mstatus.items += out.length; return out;
}
export async function fillYearMassive(H, y, { log = () => {}, paused = () => false, par = 4 } = {}) {
  const arr = H.rawYear(y); if (!arr) return null; const ix = Object.fromEntries(['news', 'newsType', 'newsBy', 'newsByHour', 'newsCount'].map(k => [k, H.KEYS.indexOf(k)]));
  const todo = arr.filter(s => s.sym && s.T && !s.nw2), syms = [...new Set(todo.map(s => s.sym))];
  Object.assign(status, { year: y, days: syms.length, doneDays: 0, running: true, samples: 0, withNews: 0 }); log(`massive news ${y}: ${syms.length} stocks, ${todo.length} charts`);
  const bySym = new Map(); for (const s of todo) (bySym.get(s.sym) || bySym.set(s.sym, []).get(s.sym)).push(s);
  for (let i = 0; i < syms.length; i += par) {
    while (paused()) await pause(60e3);
    await Promise.all(syms.slice(i, i + par).map(async sym => { const items = await yearNewsFor(sym, y);
      for (const s of bySym.get(sym)) { const d = dayOf(s.T), v = newsVars(items.filter(x => x.t < s.T + 1 && x.t >= E.etMs(d, 570) - 18 * 3600e3), E.etMs(d, 570), s.T);
        for (const [k, val] of Object.entries(v)) if (ix[k] >= 0) { while (s.v.length <= ix[k]) s.v.push(null); s.v[ix[k]] = val; } s.nw2 = 1; status.samples++; if (v.news !== 'no news' || v.newsCount !== 'no headlines last hour') status.withNews++; } }));
    status.doneDays = Math.min(syms.length, i + par);
    if (status.doneDays % 200 < par) { H.saveSamples(y, arr); log(`massive news ${y}: ${status.doneDays}/${syms.length} stocks, ${mstatus.items} headlines, ${mstatus.errors} errors`); }
  }
  H.saveSamples(y, arr); status.running = false; log(`massive news ${y}: done, ${status.withNews} of ${status.samples} charts had news`); return status.withNews;
}
