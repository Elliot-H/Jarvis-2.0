// Elis multi-day study data (Owner 2026-11-29: "figure out the way").
// Intraday up/down tested at 50-56% with every input, so the next test is multi-day holds, where published edges last
// (post-earnings/news drift, momentum, short-term reversal, volume shocks, 52-week highs).
// Pulls Massive (Polygon) full-market daily bars, one request per trading day, plus the whole market's news by day
// (count per stock: before open / during session / after close, positive / negative from Massive's own sentiment).
// Keeps liquid stocks only (close >= $5 and >= $5M traded that day). Each finished year is gzipped and published to the
// elis-reports branch (elis/daily/YEAR.partK + elis/daily/manifest.json) without touching the server disk, and the
// heavy model runs off-server. Progress survives restarts through a small state file.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as L from './elis-learn.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'dailybars-state.json');
const KEY = () => (process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || '').trim();
const BASE = () => process.env.MASSIVE_BASE || 'https://api.polygon.io';
const pause = ms => new Promise(r => setTimeout(r, ms));
export const on = () => !!KEY();
export const status = { running: false, year: '', day: '', days: 0, calls: 0, errors: 0, lastError: '', firstYear: '', done: [], noData: [] };

function loadState() { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { done: [], noData: [], manifest: { years: {} } }; } }
function saveState(s) { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF, JSON.stringify(s)); } catch {} }

export async function get(url) {
  for (let i = 0; ; i++) {
    try {
      status.calls++; const u = new URL(url.startsWith('http') ? url : BASE() + url); if (!u.searchParams.get('apiKey')) u.searchParams.set('apiKey', KEY());
      const r = await fetch(u, { signal: AbortSignal.timeout(60000) }); const t = await r.text();
      if (r.status === 429) { await pause(Math.min(60e3, 3000 * 2 ** i)); if (i < 8) continue; }
      if (r.status === 404) return { results: null, notFound: true };
      if (r.status === 401 || r.status === 403) { status.lastError = `${r.status} ${t.slice(0, 160)}`; return { refused: true, text: t }; }
      if (!r.ok) { status.errors++; status.lastError = `${r.status} ${t.slice(0, 160)}`; if (i >= 3) return null; await pause(2000 * (i + 1)); continue; }
      return JSON.parse(t);
    } catch (e) { status.errors++; status.lastError = e.message; if (i >= 3) return null; await pause(2000 * (i + 1)); }
  }
}

// ET hour bucket of a UTC time: 0 before 9:30, 1 session, 2 after 16:00 (DST by US rule)
function etParts(ms) {
  const d = new Date(ms), y = d.getUTCFullYear();
  const nth = (m, n) => { const f = new Date(Date.UTC(y, m, 1)).getUTCDay(); return 1 + ((7 - f) % 7) + 7 * (n - 1); };
  const dstStart = Date.UTC(y, 2, nth(2, 2), 7), dstEnd = Date.UTC(y, 10, nth(10, 1), 6);
  const et = new Date(ms - (ms >= dstStart && ms < dstEnd ? 4 : 5) * 3600e3), mins = et.getUTCHours() * 60 + et.getUTCMinutes();
  return { date: et.toISOString().slice(0, 10), bucket: mins < 570 ? 0 : mins < 960 ? 1 : 2 };
}

export async function newsDay(date) {
  // every headline published on this ET calendar day (UTC window padded, bucketed by ET date)
  const out = {}; let url = `/v2/reference/news?${new URLSearchParams({ 'published_utc.gte': `${date}T04:00:00Z`, 'published_utc.lt': new Date(Date.parse(date) + 86400e3 + 5 * 3600e3).toISOString().slice(0, 19) + 'Z', order: 'asc', sort: 'published_utc', limit: '1000' })}`, pages = 0;
  while (url && pages++ < 40) {
    const j = await get(url); if (!j || j.refused) break;
    for (const n of j.results || []) {
      const ms = Date.parse(n.published_utc), p = etParts(ms); if (p.date !== date) continue;
      for (const sym of n.tickers || []) {
        const a = out[sym] || (out[sym] = [0, 0, 0, 0, 0]); a[p.bucket]++;
        const s = (n.insights || []).find(x => x.ticker === sym)?.sentiment; if (s === 'positive') a[3]++; else if (s === 'negative') a[4]++;
      }
    }
    url = j.next_url || '';
  }
  return out;
}

export async function barsDay(date) {
  const j = await get(`/v2/aggs/grouped/locale/us/market/stocks/${date}?adjusted=true&include_otc=false`);
  if (!j) return null; if (j.refused) return { refused: true };
  const b = {};
  for (const r of j.results || []) { if (!r.T || !(r.c >= 5) || !(r.c * r.v >= 5e6)) continue; b[r.T] = [r.o, r.h, r.l, r.c, Math.round(r.v), r.vw ?? null, r.n ?? null].map(x => typeof x === 'number' && !Number.isInteger(x) ? Math.round(x * 1e4) / 1e4 : x); }
  return b;
}

function weekdays(y, upto) {
  const out = []; for (let t = Date.UTC(+y, 0, 1); t <= Math.min(Date.UTC(+y, 11, 31), upto); t += 86400e3) { const d = new Date(t).getUTCDay(); if (d && d < 6) out.push(new Date(t).toISOString().slice(0, 10)); }
  return out;
}

export const YEARS = () => String(process.env.ELIS_DAILY_YEARS || '2026,2025,2024,2023,2022,2021,2020,2019,2018,2017,2016').split(',').map(x => x.trim()).filter(Boolean);

async function publishYear(y, days, st) {
  const buf = zlib.gzipSync(Buffer.from(JSON.stringify(days))), parts = Math.ceil(buf.length / 900000);
  for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/daily/${y}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error(`publish ${y} part ${i}: ${r}`); }
  st.manifest.years[y] = { parts, bytes: buf.length, days: days.length, at: new Date().toISOString() };
  const r = await L.publish('elis/daily/manifest.json', JSON.stringify({ format: 'array of {d, b:{SYM:[o,h,l,c,v,vw,n]}, n:{SYM:[pre,session,post,pos,neg]}}', ...st.manifest }));
  if (r !== 'ok') throw new Error('publish manifest: ' + r);
}

// Fills every year not yet published, newest first. A year is re-pulled each run only for the current year (it grows).
export async function run({ log = () => {}, par = 6 } = {}) {
  if (status.running || !on()) return 'busy or no key'; status.running = true;
  const st = loadState(); status.done = st.done; status.noData = st.noData;
  try {
    const cur = String(new Date().getUTCFullYear()), yesterday = Date.now() - 86400e3;
    for (const y of YEARS()) {
      if ((st.done.includes(y) && y !== cur) || st.noData.includes(y)) continue;
      if (y === cur && st.done.includes(y) && Date.now() - Date.parse(st.manifest.years[y]?.at || 0) < 7 * 86400e3) continue;
      const list = weekdays(y, yesterday), days = []; status.year = y; status.days = list.length; let refused = 0, empty = 0;
      log(`daily bars ${y}: ${list.length} weekdays`);
      for (let i = 0; i < list.length; i += par) {
        const got = await Promise.all(list.slice(i, i + par).map(async d => { const b = await barsDay(d); if (!b) return null; if (b.refused) { refused++; return null; } if (!Object.keys(b).length) { empty++; return null; } return { d, b, n: await newsDay(d) }; }));
        for (const g of got) if (g) days.push(g);
        status.day = list[Math.min(i + par, list.length) - 1];
        if (refused >= 5) break;
        if ((i / par) % 20 === 0) log(`daily bars ${y}: ${status.day}, ${days.length} trading days, ${status.calls} calls, ${status.errors} errors`);
      }
      if (!days.length) { st.noData.push(y); status.noData = st.noData; saveState(st); log(`daily bars ${y}: no data on this plan (${status.lastError})`); continue; }
      days.sort((a, b) => a.d.localeCompare(b.d)); await publishYear(y, days, st);
      if (!st.done.includes(y)) st.done.push(y); status.done = st.done; status.firstYear = st.done.slice().sort()[0]; saveState(st);
      log(`daily bars ${y}: published ${days.length} trading days${refused ? `, ${refused} days refused by the plan` : ''}`);
    }
    log('ticker types: ' + await typesNow({ log }));
    return 'ok';
  } finally { status.running = false; }
}
// common-stock list (type CS, active and delisted) so funds and leveraged ETFs can be left out of the study
export async function tickerTypes(log) {
  const out = {};
  for (const active of ['true', 'false']) {
    let url = `/v3/reference/tickers?${new URLSearchParams({ market: 'stocks', active, limit: '1000' })}`, pages = 0;
    while (url && pages++ < 200) { const j = await get(url); if (!j || j.refused) break; for (const t of j.results || []) out[t.ticker] = t.type || '?'; url = j.next_url || ''; }
  }
  log(`ticker types: ${Object.keys(out).length} tickers`); return out;
}
export async function typesNow({ log = () => {} } = {}) {
  const st = loadState(); if (st.types) return 'done';
  const t = await tickerTypes(log); if (Object.keys(t).length < 1000) return 'too few';
  const r = await L.publish('elis/daily/tickers.json', JSON.stringify(t)); if (r !== 'ok') return r;
  st.types = new Date().toISOString(); saveState(st); return 'ok';
}
export const allDone = () => { const st = loadState(); return !!st.types && YEARS().every(y => st.done.includes(y) || st.noData.includes(y)); };

// ===== full price history per symbol (unfiltered), so study exits see crashes below $5 / volume drops =====
// The day files keep only liquid stocks (>= $5, >= $5M traded); a pick that crashes out of that list would vanish from the study
// and flatter it. Request file elis/daily/req.json {id, syms:[...], from, to} on elis-reports; result elis/daily/full-<id>.partK
// (gzip JSON {SYM: [[date, o, h, l, c, v], ...]}) + full-<id>.json manifest.
// headlines that mark an earnings report (results, quarter numbers, beats/misses)
const EARN_RE = /\b(earnings|quarterly results|q[1-4] (results|revenue|eps|loss|profit)|(first|second|third|fourth)[- ]quarter (results|earnings|revenue|loss|profit)|eps (beat|miss|tops|misses)|reports? (q[1-4]|quarterly))\b/i;
export const fullStatus = { id: '', running: false, done: 0, total: 0, errors: 0, lastError: '' };
export async function ghRaw(p) {
  const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPO || 'Elliot-H/Jarvis-2.0'}/contents/${p}?ref=elis-reports`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github.raw' }, signal: AbortSignal.timeout(60000) });
  if (r.status === 404) return null; if (!r.ok) throw new Error(`github ${r.status} ${p}`); return Buffer.from(await r.arrayBuffer());
}
export async function fullNow({ log = () => {}, par = 8 } = {}) {
  if (fullStatus.running || !on()) return 'busy'; const raw = await ghRaw('elis/daily/req.json'); if (!raw) return 'no request';
  const req = JSON.parse(raw.toString()), st = loadState(); if (st.fullDone === req.id) return 'done';
  if (req.kind === 'alpaca_bars') return alpacaBars(req, st, log);
  if (req.kind === 'alpaca_intraday') return alpacaIntraday(req, st, log);
  if (req.kind === 'sec_earn') return secEarnings(req, st, log);
  if (req.kind === 'insider') return finnhubInsider(req, st, log);
  if (req.kind === 'alpaca_news') return alpacaNews(req, st, log);
  if (req.kind === 'alpaca_options') return alpacaOptions(req, st, log);
  if (req.kind === 'massive_optvol') return massiveOptVol(req, st, log);
  if (req.kind === 'massive_elisopt' || req.kind === 'massive_popopt') return massiveElisOpt(req, st, log);
  if (req.kind === 'alpaca_min1') return alpacaMin1(req, st, log);
  if (req.kind === 'alpaca_min1d') return alpacaMin1d(req, st, log);
  if (req.kind === 'databento_pop') return databentoPop(req, st, log);
  if (req.kind === 'alpaca_ignite') return alpacaIgnite(req, st, log);
  if (req.kind === 'alpaca_assets') { const E = await import('./elis.js');   // shortability snapshot: {SYM: [shortable, easy_to_borrow, marginable]} for all active US equities
    const list = await E.api(E.BASE, '/v2/assets?status=active&asset_class=us_equity'), out = {};
    for (const x of list || []) out[x.symbol] = [x.shortable ? 1 : 0, x.easy_to_borrow ? 1 : 0, x.marginable ? 1 : 0];
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, n: Object.keys(out).length, assets: out, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('publish ' + r);
    st.fullDone = req.id; saveState(st); log(`alpaca assets ${req.id}: ${Object.keys(out).length}`); return 'ok';
  }
  if (req.kind === 'massive_probe') {   // fetch a few Massive paths and publish the first part of each answer (plan checks)
    const out = {};
    for (const p of req.paths || []) { try { const j = await get(p); out[p] = JSON.stringify(j).slice(0, 3000); } catch (e) { out[p] = 'ERROR ' + e.message; } }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, out, at: new Date().toISOString() }, null, 1)); if (r !== 'ok') throw new Error('publish ' + r);
    st.fullDone = req.id; saveState(st); log(`massive probe ${req.id} done`); return 'ok';
  }
  Object.assign(fullStatus, { id: req.id, running: true, done: 0, total: req.syms.length, errors: 0 });
  try {
    // 150 symbols per chunk keeps memory small; chunk k -> full-<id>-c<k>.partN
    const pub = async (p, b) => { let r = ''; for (let t = 0; t < 4; t++) { r = await L.publish(p, b); if (r === 'ok') return r; fullStatus.lastError = `${p}: ${r}`; await pause(3000 * (t + 1)); } return r; };
    // resume: chunks already published for this request are kept
    const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks; fullStatus.done = chunks.length * 150;
    for (let c0 = chunks.length * 150; c0 < req.syms.length; c0 += 150) {
      const out = {}, group = req.syms.slice(c0, c0 + 150);
      for (let i = 0; i < group.length; i += par) {
        await Promise.all(group.slice(i, i + par).map(async s => {
          const rows = [], kind = req.kind || 'bars', T = encodeURIComponent(s);
          let url = kind === 'short_interest' ? `/stocks/v1/short-interest?ticker=${T}&settlement_date.gte=${req.from}&settlement_date.lte=${req.to}&limit=50000&sort=settlement_date.asc`
            : kind === 'short_volume' ? `/stocks/v1/short-volume?ticker=${T}&date.gte=${req.from}&date.lte=${req.to}&limit=50000&sort=date.asc`
            : kind === 'float' ? `/stocks/vX/float?ticker=${T}&limit=5000`
            : kind === 'details' ? `/v3/reference/tickers/${T}`
            : kind === 'shares_hist' ? `/v3/reference/tickers/${T}`
            : kind === 'dividends' ? `/v3/reference/dividends?ticker=${T}&limit=1000&order=asc&sort=ex_dividend_date`
            : kind === 'related' ? `/v1/related-companies/${T}`
            : kind === 'splits' ? `/v3/reference/splits?ticker=${T}&limit=1000&order=asc&sort=execution_date`
            : kind === 'disclosures8k' ? `/stocks/filings/8-K/vX/disclosures?tickers=${T}&limit=1000&sort=filing_date.asc`
            : kind === 'edgar_index' ? `/stocks/filings/vX/index?ticker=${T}&form_type.any_of=${req.forms || '10-Q,10-K,8-K,10-Q/A,10-K/A'}&limit=10000&sort=filing_date.asc`
            : kind === 'financials' ? `/vX/reference/financials?ticker=${T}&timeframe=quarterly&limit=100&order=asc&sort=filing_date`
            : kind === 'earn_news' || kind === 'news_all' ? `/v2/reference/news?ticker=${T}&published_utc.gte=${req.from}&published_utc.lte=${req.to}T23:59:59Z&limit=1000&sort=published_utc&order=asc`
            : `/v2/aggs/ticker/${T}/range/1/day/${req.from}/${req.to}?adjusted=true&sort=asc&limit=50000`, pages = 0;
          while (url && pages++ < (kind === 'earn_news' || kind === 'news_all' ? 300 : 20)) { const j = await get(url); if (!j || j.refused) { fullStatus.errors++; break; }
            if (kind === 'shares_hist') { const dl = req.dates || []; for (let q = 0; q < dl.length; q++) { const jj = await get(`/v3/reference/tickers/${T}?date=${dl[q]}`); const b = jj && jj.results && !Array.isArray(jj.results) ? jj.results : null; rows.push([dl[q], b ? b.share_class_shares_outstanding ?? null : null, b ? b.weighted_shares_outstanding ?? null : null, b ? b.market_cap ?? null : null]); } url = ''; continue; }
            if (kind === 'details' && j.results && !Array.isArray(j.results)) { const b = j.results; rows.push([b.sic_code || null, b.sic_description || null, b.type || null, b.list_date || null]); url = ''; continue; }
            for (const b of j.results || []) rows.push(kind === 'short_interest' ? [b.settlement_date, b.short_interest, b.avg_daily_volume, b.days_to_cover]
              : kind === 'short_volume' ? [b.date, b.short_volume, b.total_volume, b.short_volume_ratio]
              : kind === 'float' ? [b.effective_date, b.free_float, b.free_float_percent]
              : kind === 'dividends' ? [b.ex_dividend_date, b.cash_amount, b.frequency, b.declaration_date]
              : kind === 'related' ? [b.ticker]
              : kind === 'splits' ? [b.execution_date, b.split_from, b.split_to]
              : kind === 'disclosures8k' ? [b.filing_date || null, b.primary_category || null, b.secondary_category || null, b.tertiary_category || null]
              : kind === 'edgar_index' ? [b.filing_date || null, b.form_type || null]
              : kind === 'financials' ? [b.filing_date || null, b.fiscal_period || null, b.fiscal_year || null, b.financials?.income_statement?.diluted_earnings_per_share?.value ?? null, b.financials?.income_statement?.revenues?.value ?? null, b.end_date || null]
              : kind === 'news_all' ? [b.published_utc, (b.title || '').slice(0, 120), (b.insights || []).find(x => x.ticker === T)?.sentiment || null, (b.tickers || []).length, b.publisher?.name || null]
              : kind === 'earn_news' ? (EARN_RE.test(b.title || '') ? [b.published_utc, (b.title || '').slice(0, 90)] : null)
              : [new Date(b.t + 12 * 3600e3).toISOString().slice(0, 10), b.o, b.h, b.l, b.c, Math.round(b.v)]);
            url = j.next_url || ''; }
          out[s] = rows.filter(Boolean); fullStatus.done++;
        }));
      }
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
      for (let i = 0; i < parts; i++) { const r = await pub(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error(`publish c${k} part ${i}: ${r}`); }
      chunks.push(parts); saveState(st); log(`full history ${req.id}: ${fullStatus.done}/${fullStatus.total}`);
    }
    const r = await pub(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, syms: req.syms.length, errors: fullStatus.errors, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`full history ${req.id}: published ${chunks.length} chunks`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// ===== which extra Massive data this plan has (earnings, financials, short interest, options, dividends...) =====
export const probeResult = {};
export async function probeData() {
  const tries = {
    earnings_benzinga: '/benzinga/v1/earnings?ticker=AAPL&limit=5', financials: '/vX/reference/financials?ticker=AAPL&limit=2',
    short_interest: '/stocks/v1/short-interest?ticker=AAPL&limit=5', short_volume: '/stocks/v1/short-volume?ticker=AAPL&limit=5',
    dividends: '/v3/reference/dividends?ticker=AAPL&limit=5', splits: '/v3/reference/splits?ticker=AAPL&limit=5',
    analyst_ratings: '/benzinga/v1/ratings?ticker=AAPL&limit=5', guidance: '/benzinga/v1/guidance?ticker=AAPL&limit=5',
    options_contracts: '/v3/reference/options/contracts?underlying_ticker=AAPL&limit=5', options_snapshot: '/v3/snapshot/options/AAPL?limit=5',
    ticker_events: '/vX/reference/tickers/AAPL/events', related: '/v1/related-companies/AAPL', ipos: '/vX/reference/ipos?limit=5',
    float: '/stocks/vX/float?ticker=AAPL', indicators_rsi: '/v1/indicators/rsi/AAPL?timespan=day&limit=5',
  };
  for (const [k, p] of Object.entries(tries)) {
    try { const u = new URL(BASE() + p); u.searchParams.set('apiKey', KEY()); const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); const t = await r.text(); let n = null; try { const j = JSON.parse(t); n = Array.isArray(j.results) ? j.results.length : j.results ? 1 : 0; } catch {}
      probeResult[k] = { status: r.status, items: n, sample: t.slice(0, 160) };
    } catch (e) { probeResult[k] = { error: e.message }; }
  }
  return probeResult;
}

// ===== Alpaca daily bars (free plan has SIP history back to 2016; Massive's plan starts Dec 2021) =====
// req {id, kind:'alpaca_bars', syms:'ALL' | [...], from, to}; 'ALL' = every US-listed equity Alpaca knows, active and delisted.
async function alpacaBars(req, st, log) {
  const E = await import('./elis.js');
  const pub = async (p, b) => { let r = ''; for (let t = 0; t < 4; t++) { r = await L.publish(p, b); if (r === 'ok') return r; fullStatus.lastError = `${p}: ${r}`; await pause(3000 * (t + 1)); } return r; };
  let syms = req.syms;
  if (syms === 'ALL') {
    const all = [];
    for (const status of ['active', 'inactive']) { const a = await E.api(E.BASE, `/v2/assets?asset_class=us_equity&status=${status}`); for (const x of a) if (['NYSE', 'NASDAQ', 'ARCA', 'AMEX', 'BATS', 'NYSEARCA'].includes(x.exchange) && /^[A-Z]{1,5}$/.test(x.symbol)) all.push(x.symbol); }
    syms = [...new Set(all)].sort();
  }
  Object.assign(fullStatus, { id: req.id, running: true, done: 0, total: syms.length, errors: 0 });
  try {
    const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks; fullStatus.done = chunks.length * 150;
    for (let c0 = chunks.length * 150; c0 < syms.length; c0 += 150) {
      const group = syms.slice(c0, c0 + 150), out = Object.fromEntries(group.map(s => [s, []])); let pt = '', pages = 0;
      do {
        let j = null;
        for (let t = 0; t < 4 && !j; t++) { try { j = await E.api(E.DATA, `/v2/stocks/bars?symbols=${group.join(',')}&timeframe=1Day&start=${req.from}&end=${req.to}&adjustment=split&feed=sip&limit=10000${pt ? '&page_token=' + pt : ''}`); } catch (e) { fullStatus.lastError = e.message; await pause(3000 * (t + 1)); } }
        if (!j) { fullStatus.errors++; break; }
        for (const [s, bars] of Object.entries(j.bars || {})) for (const b of bars) (out[s] ||= []).push([new Date(Date.parse(b.t) + 12 * 3600e3).toISOString().slice(0, 10), b.o, b.h, b.l, b.c, b.v]);
        pt = j.next_page_token || '';
      } while (pt && pages++ < 400);
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
      for (let i = 0; i < parts; i++) { const r = await pub(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error(`publish c${k} part ${i}: ${r}`); }
      chunks.push(parts); saveState(st); fullStatus.done = Math.min(syms.length, c0 + 150); log(`alpaca bars ${req.id}: ${fullStatus.done}/${fullStatus.total}`);
    }
    const r = await pub(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, syms: syms.length, errors: fullStatus.errors, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// ===== automatic research results (GitHub Actions job "Elis research" -> elis/research/*.json on elis-reports) =====
let RES = { at: 0, v: null };
export async function researchLatest() {
  if (RES.v && Date.now() - RES.at < 3600e3) return RES.v;
  try {
    const rules = JSON.parse((await ghRaw('elis/research/latest.json'))?.toString() || 'null'), model = JSON.parse((await ghRaw('elis/research/model-latest.json'))?.toString() || 'null');
    RES = { at: Date.now(), v: { rules: rules && { at: rules.at, tested: rules.tested, better: rules.better, live: rules.live?.result, top: (rules.top || []).slice(0, 3) }, model } };
  } catch (e) { RES = { at: Date.now(), v: { error: e.message } }; }
  return RES.v;
}

// ===== Alpaca 5-minute bars for given (symbol, date) pairs: entry-timing study (req {id, kind:'alpaca_intraday', items:[[sym, date], ...]}) =====
// Alpaca (Benzinga) news history with exact timestamps: [created_at, headline, source, n symbols]; resumable by chunk of 200 symbols.
async function alpacaNews(req, st, log) {
  const E = await import('./elis.js'); const syms = req.syms || [], N = Math.ceil(syms.length / 200);
  Object.assign(fullStatus, { id: req.id, running: true, done: 0, total: syms.length, errors: 0 });
  try {
    if (!st.an || st.an.id !== req.id) st.an = { id: req.id, k: 0, chunks: [] };
    fullStatus.done = st.an.k * 200;
    for (let k = st.an.k; k < N; k++) {
      const out = {};
      for (const s of syms.slice(k * 200, (k + 1) * 200)) {
        const rows = []; let tok = '', pages = 0;
        try {
          do { const q = new URLSearchParams({ symbols: s, start: req.from || '2022-01-01T00:00:00Z', end: req.to || new Date().toISOString(), limit: '50', sort: 'asc' }); if (tok) q.set('page_token', tok);
            const j = await E.api(E.DATA, `/v1beta1/news?${q}`, {}, true);
            for (const n of j.news || []) rows.push([n.created_at, (n.headline || '').slice(0, 140), n.source || null, (n.symbols || []).length]);
            tok = j.next_page_token || ''; } while (tok && ++pages < 200);
        } catch (e) { fullStatus.errors++; fullStatus.lastError = e.message; }
        out[s] = rows; fullStatus.done++;
      }
      const buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000) || 1;
      for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error('publish ' + r); }
      st.an.chunks[k] = parts; st.an.k = k + 1; saveState(st); log(`alpaca news ${req.id}: chunk ${k + 1}/${N}`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks: st.an.chunks, syms: syms.length, errors: fullStatus.errors, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}
async function alpacaIntraday(req, st, log) {
  const E = await import('./elis.js');
  Object.assign(fullStatus, { id: req.id, running: true, done: 0, total: req.items.length, errors: 0 });
  try {
    const out = {};
    for (let i = 0; i < req.items.length; i += 8) {
      await Promise.all(req.items.slice(i, i + 8).map(async ([s, d]) => {
        try { const j = await E.api(E.DATA, `/v2/stocks/${s}/bars?timeframe=5Min&start=${d}T${req.h0 || '13:00'}:00Z&end=${d}T21:00:00Z&adjustment=split&feed=sip&limit=250`);
          out[`${s}|${d}`] = (j.bars || []).map(b => [b.t, b.o, b.h, b.l, b.c, b.v]); } catch (e) { fullStatus.errors++; fullStatus.lastError = e.message; }
        fullStatus.done++;
      }));
    }
    const buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
    for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/daily/full-${req.id}-c0.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error('publish ' + r); }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks: [parts], items: req.items.length, errors: fullStatus.errors, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`alpaca intraday ${req.id}: ${req.items.length} done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// ===== Alpaca historical call options for Elis picks (options backtest). items: [sym, entryDate, entryPrice]. For each pick: call contracts
// expiring ~30 and ~60 days out at strikes near 100% / 105% / 110% of the entry price, plus their daily bars from entry to entry+45 days.
async function alpacaOptions(req, st, log) {
  const E = await import('./elis.js');
  const addDays = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
  const pub = async (p, b) => { let r = ''; for (let t = 0; t < 4; t++) { r = await L.publish(p, b); if (r === 'ok') return r; fullStatus.lastError = `${p}: ${r}`; await pause(3000 * (t + 1)); } return r; };
  // resumable: 100 picks per chunk, chunks already published for this request are kept across restarts
  const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks;
  Object.assign(fullStatus, { id: req.id, running: true, done: chunks.length * 100, total: req.items.length, errors: 0 });
  const one = async ([s, d, px]) => {
    let all = [];
    for (const status of ['inactive', 'active']) {
      let pt = '', pages = 0;
      do { const j = await E.api(E.BASE, `/v2/options/contracts?underlying_symbols=${s}&status=${status}&type=call&expiration_date_gte=${addDays(d, 21)}&expiration_date_lte=${addDays(d, 75)}&strike_price_gte=${(px * 0.95).toFixed(2)}&strike_price_lte=${(px * 1.15).toFixed(2)}&limit=1000${pt ? '&page_token=' + pt : ''}`, {}, true);
        all = all.concat(j.option_contracts || []); pt = j.next_page_token || ''; } while (pt && pages++ < 5);
    }
    const pick = [];
    for (const target of [30, 60]) {
      const exps = [...new Set(all.map(c => c.expiration_date))].filter(e => e >= addDays(d, target - 7)).sort(); const ex = exps[0]; if (!ex) continue;
      const atE = all.filter(c => c.expiration_date === ex);
      for (const k of [1.0, 1.05, 1.1]) { const c = atE.slice().sort((a, b) => Math.abs(a.strike_price - px * k) - Math.abs(b.strike_price - px * k))[0]; if (c && !pick.find(x => x.symbol === c.symbol)) pick.push({ symbol: c.symbol, strike: Number(c.strike_price), exp: ex, k, target }); }
    }
    if (pick.length) {
      const j = await E.api(E.DATA, `/v1beta1/options/bars?symbols=${pick.map(x => x.symbol).join(',')}&timeframe=1Day&start=${d}&end=${addDays(d, 45)}&limit=1000`, {}, true);
      for (const x of pick) x.bars = ((j.bars || {})[x.symbol] || []).map(b => [b.t.slice(0, 10), b.o, b.h, b.l, b.c, b.v]);
    }
    return pick;
  };
  try {
    for (let c0 = chunks.length * 100; c0 < req.items.length; c0 += 100) {
      const out = {}, group = req.items.slice(c0, c0 + 100);
      for (let i = 0; i < group.length; i += 4) {
        await Promise.all(group.slice(i, i + 4).map(async it => {
          try { out[`${it[0]}|${it[1]}`] = await Promise.race([one(it), new Promise((_, rej) => setTimeout(() => rej(new Error('pick timeout 90s')), 90e3))]); }
          catch (e) { fullStatus.errors++; fullStatus.lastError = `${it[0]} ${it[1]}: ${e.message}`.slice(0, 200); }
          fullStatus.done++;
        }));
      }
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
      for (let i = 0; i < parts; i++) { const r = await pub(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error('publish ' + r); }
      chunks.push(parts); saveState(st); log(`alpaca options ${req.id}: ${fullStatus.done}/${fullStatus.total}`);
    }
    const r = await pub(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, items: req.items.length, errors: fullStatus.errors, lastError: fullStatus.lastError, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`alpaca options ${req.id}: ${req.items.length} done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// ===== Massive daily options volume per underlying (Rocket options-flow study). For each stock: every call/put contract listed since
// req.from (expired included), its daily bars, summed per day: [date, callVol, putVol, callNotional$, putNotional$, callVol <=30d expiry,
// call trades count]. Resumable, 50 stocks per published chunk.
async function massiveOptVol(req, st, log) {
  const from = req.from || '2022-12-06', to = req.to || new Date().toISOString().slice(0, 10);
  const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks;
  Object.assign(fullStatus, { id: req.id, running: true, done: chunks.length * 50, total: req.syms.length, errors: 0 });
  const one = async T => {
    const cs = [];
    for (const exp of ['true', 'false']) {
      let url = `/v3/reference/options/contracts?underlying_ticker=${T}&expired=${exp}&expiration_date.gte=${from}&limit=1000`, pages = 0;
      while (url && pages++ < 40) { const j = await get(url); if (!j || j.refused) break; for (const c of j.results || []) cs.push(c); url = j.next_url || ''; }
    }
    const day = new Map();
    for (let i = 0; i < cs.length; i += 40) {
      await Promise.all(cs.slice(i, i + 40).map(async c => {
        const end = c.expiration_date < to ? c.expiration_date : to;
        const j = await get(`/v2/aggs/ticker/${c.ticker}/range/1/day/${from}/${end}?adjusted=false&limit=50000`);
        for (const b of (j && j.results) || []) {
          const d = new Date(b.t).toISOString().slice(0, 10), r = day.get(d) || [0, 0, 0, 0, 0, 0]; const call = c.contract_type === 'call';
          const dte = (Date.parse(c.expiration_date) - Date.parse(d)) / 86400e3;
          if (call) { r[0] += b.v; r[2] += b.v * (b.vw || b.c) * 100; if (dte <= 30) r[4] += b.v; r[5] += b.n || 0; } else { r[1] += b.v; r[3] += b.v * (b.vw || b.c) * 100; }
          day.set(d, r);
        }
      }));
    }
    return { n: cs.length, days: [...day.entries()].sort().map(([d, r]) => [d, ...r.map(x => Math.round(x))]) };
  };
  try {
    for (let c0 = chunks.length * 50; c0 < req.syms.length; c0 += 50) {
      const out = {};
      const grp = req.syms.slice(c0, c0 + 50);
      for (let q = 0; q < grp.length; q += 3) await Promise.all(grp.slice(q, q + 3).map(async T => {
        try { out[T] = await Promise.race([one(T), new Promise((_, rej) => setTimeout(() => rej(new Error('symbol timeout 20 min')), 20 * 60e3))]); }
        catch (e) { fullStatus.errors++; fullStatus.lastError = `${T}: ${e.message}`.slice(0, 200); }
        fullStatus.done++;
      }));
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
      for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error('publish ' + r); }
      chunks.push(parts); saveState(st); log(`massive optvol ${req.id}: ${fullStatus.done}/${fullStatus.total}`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, syms: req.syms.length, errors: fullStatus.errors, lastError: fullStatus.lastError, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`massive optvol ${req.id}: done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// ===== Massive call options for Elis picks (better options backtest: 2023+, minute prices at the entry). items: [sym, entryDate, entryPrice].
// Per pick: calls expiring ~30 and ~60 days out at ~100/105/110% strikes (as listed on the entry date), daily bars entry..+45d,
// and minute bars for the entry day 9:30-11:00 ET.
async function massiveElisOpt(req, st, log) {
  const addDays = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
  const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks;
  Object.assign(fullStatus, { id: req.id, running: true, done: chunks.length * 100, total: req.items.length, errors: 0 });
  const one = async ([s, d, px]) => {
    const pop = req.kind === 'massive_popopt';   // pop study: nearest weekly expiries, strikes at/above the trigger price, same-day minute bars only
    const j = await get(`/v3/reference/options/contracts?underlying_ticker=${s}&as_of=${d}&contract_type=call&expiration_date.gte=${pop ? d : addDays(d, 21)}&expiration_date.lte=${addDays(d, pop ? 20 : 75)}&strike_price.gte=${(px * (pop ? 0.85 : 0.95)).toFixed(2)}&strike_price.lte=${(px * (pop ? 1.4 : 1.15)).toFixed(2)}&limit=1000`);
    const all = (j && j.results) || []; const pick = [];
    if (pop) {
      const exps = [...new Set(all.map(c => c.expiration_date))].sort().slice(0, 2);
      for (const ex of exps) { const atE = all.filter(c => c.expiration_date === ex); for (const k of [0.9, 1.0, 1.1, 1.25]) { const c = atE.slice().sort((a, b) => Math.abs(a.strike_price - px * k) - Math.abs(b.strike_price - px * k))[0]; if (c && !pick.find(x => x.symbol === c.ticker)) pick.push({ symbol: c.ticker, strike: c.strike_price, exp: ex, k }); } }
      await Promise.all(pick.map(async x => { const mj = await get(`/v2/aggs/ticker/${x.symbol}/range/1/minute/${d}/${d}?adjusted=false&limit=50000`); x.min = ((mj && mj.results) || []).map(b => [b.t, b.o, b.h, b.l, b.c, b.v, b.vw]); }));
      return pick;
    }
    for (const target of [30, 60]) {
      const exps = [...new Set(all.map(c => c.expiration_date))].filter(e => e >= addDays(d, target - 7)).sort(); const ex = exps[0]; if (!ex) continue;
      const atE = all.filter(c => c.expiration_date === ex);
      for (const k of [1.0, 1.05, 1.1]) { const c = atE.slice().sort((a, b) => Math.abs(a.strike_price - px * k) - Math.abs(b.strike_price - px * k))[0]; if (c && !pick.find(x => x.symbol === c.ticker)) pick.push({ symbol: c.ticker, strike: c.strike_price, exp: ex, k, target }); }
    }
    await Promise.all(pick.map(async x => {
      const dj = await get(`/v2/aggs/ticker/${x.symbol}/range/1/day/${d}/${addDays(d, 45)}?adjusted=false&limit=5000`);
      x.bars = ((dj && dj.results) || []).map(b => [new Date(b.t).toISOString().slice(0, 10), b.o, b.h, b.l, b.c, b.v, b.vw]);
      const mj = await get(`/v2/aggs/ticker/${x.symbol}/range/1/minute/${d}/${d}?adjusted=false&limit=50000`);
      x.min = ((mj && mj.results) || []).map(b => [b.t, b.o, b.h, b.l, b.c, b.v, b.vw]).filter(b => { const t = new Date(b[0]); const m = (t.getUTCHours() * 60 + t.getUTCMinutes()); return m <= 17 * 60; });
    }));
    return pick;
  };
  try {
    for (let c0 = chunks.length * 100; c0 < req.items.length; c0 += 100) {
      const out = {}, group = req.items.slice(c0, c0 + 100);
      for (let i = 0; i < group.length; i += 5) await Promise.all(group.slice(i, i + 5).map(async it => {
        try { out[`${it[0]}|${it[1]}`] = await one(it); } catch (e) { fullStatus.errors++; fullStatus.lastError = `${it[0]} ${it[1]}: ${e.message}`.slice(0, 200); }
        fullStatus.done++;
      }));
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
      for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error('publish ' + r); }
      chunks.push(parts); saveState(st); log(`massive elisopt ${req.id}: ${fullStatus.done}/${fullStatus.total}`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, items: req.items.length, errors: fullStatus.errors, lastError: fullStatus.lastError, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`massive elisopt ${req.id}: done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// ===== Rocket daily data (Owner 2026-12-05: Rocket live on paper). After each close (and a backfill from ROCKET_FROM), publish:
//   elis/rocket/bars/{date}.json.gz  all US stocks' grouped daily bars {T: [o,h,l,c,v,vw,n]} (no price filter: Rocket hunts small caps)
//   elis/rocket/news/{date}.json.gz  every headline that day {T: [[published_utc, title(120), sentiment, ntickers, publisher], ...]}
// Read by tools/rocket_live.py (GitHub Actions) to build the morning Rocket alerts.
export const rocketStatus = { last: '', done: 0, error: '', running: false };
const ROCKET_FROM = process.env.ROCKET_FROM || '2026-11-27';
export async function rocketDaily(log = () => {}) {
  if (rocketStatus.running || !KEY()) return; rocketStatus.running = true;
  try {
    const st = loadState(); st.rocketDone = st.rocketDone || [];
    const today = etParts(Date.now()).date;
    const etNow = new Date(Date.parse(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }))); const afterClose = etNow.getHours() * 60 + etNow.getMinutes() >= 17 * 60 + 30;
    for (let t = Date.parse(ROCKET_FROM); ; t += 86400e3) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (d > today || (d === today && !afterClose)) break;
      const wd = new Date(t).getUTCDay(); if (wd === 0 || wd === 6 || st.rocketDone.includes(d)) continue;
      const j = await get(`/v2/aggs/grouped/locale/us/market/stocks/${d}?adjusted=true&include_otc=false`);
      if (!j || j.refused) { rocketStatus.error = `bars ${d}: ${j ? 'refused' : 'no answer'}`; break; }
      const res = j.results || [];
      if (!res.length) { if (d < today) { st.rocketDone.push(d); saveState(st); } continue; }  // holiday
      const b = {}; for (const r of res) if (r.T) b[r.T] = [r.o, r.h, r.l, r.c, Math.round(r.v || 0), r.vw ?? null, r.n ?? null].map(x => typeof x === 'number' && !Number.isInteger(x) ? Math.round(x * 1e4) / 1e4 : x);
      const n = {}; let url = `/v2/reference/news?${new URLSearchParams({ 'published_utc.gte': `${d}T00:00:00Z`, 'published_utc.lte': `${d}T23:59:59Z`, order: 'asc', sort: 'published_utc', limit: '1000' })}`, pages = 0;
      while (url && pages++ < 60) { const k = await get(url); if (!k || k.refused) break;
        for (const a of k.results || []) for (const T of a.tickers || []) (n[T] = n[T] || []).push([a.published_utc, (a.title || '').slice(0, 120), (a.insights || []).find(x => x.ticker === T)?.sentiment || null, (a.tickers || []).length, a.publisher?.name || null]);
        url = k.next_url || ''; }
      for (const [p, o] of [[`elis/rocket/bars/${d}.json.gz`, b], [`elis/rocket/news/${d}.json.gz`, n]]) {
        // files over 900 KB go out as numbered parts (p.part0, p.part1, ...) so each publish stays small
        const buf = zlib.gzipSync(Buffer.from(JSON.stringify(o))), parts = Math.ceil(buf.length / 900000);
        for (let i = 0; i < parts; i++) { let r = ''; for (let t = 0; t < 6 && r !== 'ok'; t++) { if (t) await pause(4000 * t); r = await L.publish(`${p}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); } if (r !== 'ok') throw new Error(`publish ${p}: ${r}`); }
      }
      st.rocketDone.push(d); saveState(st); rocketStatus.last = d; rocketStatus.done++; log(`rocket data ${d}: ${Object.keys(b).length} bars, ${Object.keys(n).length} news tickers`);
    }
    // short interest reports (FINRA settlement ~15th and month-end; published about a week later): one file per settlement date
    st.rocketSI = st.rocketSI || [];
    for (let t = Date.parse('2026-11-01'); t <= Date.now(); t += 86400e3) {
      const d = new Date(t).toISOString().slice(0, 10), day = +d.slice(8), wd = new Date(t).getUTCDay();
      if (wd === 0 || wd === 6 || st.rocketSI.includes(d) || !((day >= 12 && day <= 16) || day >= 25 || day <= 2)) continue;
      if (Date.now() - t > 40 * 86400e3) continue;
      const rows = []; let url = `/stocks/v1/short-interest?settlement_date=${d}&limit=50000`, pages = 0;
      while (url && pages++ < 10) { const j = await get(url); if (!j || j.refused) break; for (const b of j.results || []) rows.push([b.ticker, b.settlement_date, b.short_interest, b.avg_daily_volume, b.days_to_cover]); url = j.next_url || ''; }
      if (!rows.length) continue;
      const buf = zlib.gzipSync(Buffer.from(JSON.stringify(rows))); let r = '';
      for (let k = 0; k < 6 && r !== 'ok'; k++) { if (k) await pause(4000 * k); r = await L.publish(`elis/rocket/si/${d}.json.gz.part0`, buf); }
      if (r === 'ok') { st.rocketSI.push(d); saveState(st); log(`rocket SI ${d}: ${rows.length} rows`); }
    }
    rocketStatus.si = st.rocketSI.slice(-4);
    rocketStatus.error = rocketStatus.error.startsWith('bars') ? rocketStatus.error : '';
  } catch (e) { rocketStatus.error = e.message; } finally {
    rocketStatus.running = false; rocketStatus.at = new Date().toISOString();
    await L.publish('elis/rocket/data-status.json', JSON.stringify(rocketStatus)).catch(() => {});
  }
}

// ===== Alpaca 1-minute bars (SIP, 4:00-20:00 ET) for [sym, date] items; resumable, 200 items per published chunk. Rocket intraday study.
async function alpacaMin1(req, st, log) {
  const E = await import('./elis.js');
  const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks;
  Object.assign(fullStatus, { id: req.id, running: true, done: chunks.length * 200, total: req.items.length, errors: 0 });
  try {
    for (let c0 = chunks.length * 200; c0 < req.items.length; c0 += 200) {
      const out = {}, group = req.items.slice(c0, c0 + 200);
      for (let i = 0; i < group.length; i += 6) await Promise.all(group.slice(i, i + 6).map(async ([s, d]) => {
        try {
          let rows = [], pt = '', pages = 0;
          do { const j = await E.api(E.DATA, `/v2/stocks/${s}/bars?timeframe=1Min&start=${d}T08:00:00Z&end=${d}T23:59:00Z&adjustment=split&feed=sip&limit=10000${pt ? '&page_token=' + pt : ''}`, {}, true);
            rows = rows.concat((j.bars || []).map(b => [b.t.slice(11, 16), b.o, b.h, b.l, b.c, b.v, b.vw])); pt = j.next_page_token || ''; } while (pt && pages++ < 5);
          out[`${s}|${d}`] = rows;
        } catch (e) { fullStatus.errors++; fullStatus.lastError = `${s} ${d}: ${e.message}`.slice(0, 200); }
        fullStatus.done++;
      }));
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
      for (let i = 0; i < parts; i++) { let r = ''; for (let t = 0; t < 6 && r !== 'ok'; t++) { if (t) await pause(4000 * t); r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); } if (r !== 'ok') throw new Error('publish ' + r); }
      chunks.push(parts); saveState(st); log(`alpaca min1 ${req.id}: ${fullStatus.done}/${fullStatus.total}`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, items: req.items.length, errors: fullStatus.errors, lastError: fullStatus.lastError, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`alpaca min1 ${req.id}: done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// 1-min SIP bars for many stocks per date (multi-symbol endpoint: far fewer calls). req.dates = [[date, [syms]], ...].
// Output per chunk of 20 dates: {"SYM|date": [[utcMinute, o, h, l, c, v, trades], ...]}, 08:00-21:00Z. Resumable.
async function alpacaMin1d(req, st, log) {
  const E = await import('./elis.js'), P = x => Number(Number(x).toPrecision(5)), D = req.dates || [], CH = 20;
  const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks;
  const total = D.reduce((a, x) => a + x[1].length, 0);
  Object.assign(fullStatus, { id: req.id, running: true, done: D.slice(0, chunks.length * CH).reduce((a, x) => a + x[1].length, 0), total, errors: 0 });
  try {
    for (let c0 = chunks.length * CH; c0 < D.length; c0 += CH) {
      const out = {};
      for (const [d, syms] of D.slice(c0, c0 + CH)) {
        for (let i = 0; i < syms.length; i += 50) {
          const g = syms.slice(i, i + 50); let pt = '', pages = 0;
          try {
            do { const j = await E.api(E.DATA, `/v2/stocks/bars?symbols=${g.map(encodeURIComponent).join(',')}&timeframe=1Min&start=${d}T08:00:00Z&end=${d}T21:00:00Z&adjustment=split&feed=sip&limit=10000${pt ? '&page_token=' + pt : ''}`, {}, true);
              for (const [s, bs] of Object.entries(j.bars || {})) { const k = `${s}|${d}`; (out[k] = out[k] || []).push(...bs.map(b => [Number(b.t.slice(11, 13)) * 60 + Number(b.t.slice(14, 16)), P(b.o), P(b.h), P(b.l), P(b.c), Math.round(b.v), b.n || 0])); }
              pt = j.next_page_token || ''; } while (pt && pages++ < 60);
          } catch (e) { fullStatus.errors++; fullStatus.lastError = `${d}: ${e.message}`.slice(0, 200); }
          fullStatus.done += g.length;
        }
      }
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
      for (let i = 0; i < parts; i++) { let r = ''; for (let t = 0; t < 6 && r !== 'ok'; t++) { if (t) await pause(4000 * t); r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); } if (r !== 'ok') throw new Error('publish ' + r); }
      chunks.push(parts); saveState(st); log(`alpaca min1d ${req.id}: ${fullStatus.done}/${fullStatus.total}`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, items: total, errors: fullStatus.errors, lastError: fullStatus.lastError, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`alpaca min1d ${req.id}: done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// Order flow at each pop trigger (Rocket why #2, 2026-12-07): Nasdaq ITCH trades 5 min before T, top-of-book 2 min, 10-level book at T.
// req.items = [[sym, date, T_ms], ...]; output {"SYM|date": {numeric features}} per 200-item chunk. Resumable. Cost capped by DATABENTO_BUDGET_USD.
async function databentoPop(req, st, log) {
  const DB = await import('./elis-databento.js');
  const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks;
  Object.assign(fullStatus, { id: req.id, running: true, done: chunks.length * 200, total: req.items.length, errors: 0 });
  const ts = r => Date.parse(r.ts_event || r.ts_recv || 0);
  const one = async ([s, d, T]) => {
    const [tr, top] = await Promise.all([DB.range('trades', s, T - 300e3, T, 60000), DB.range('bbo-1s', s, T - 120e3, T, 200)]), deep = (top || []).slice(-1);
    if (!tr || !tr.length) return null;
    const w = ms => tr.filter(t => ts(t) >= T - ms), sz = a => a.reduce((x, t) => x + (+t.size || 0), 0);
    const t1 = w(60e3), t5 = tr, big = tr.filter(t => +t.size >= 1000);
    const lastBook = deep?.at(-1); let bid = 0, ask = 0, bid1 = 0, ask1 = 0, bpx = 0, apx = 0;
    if (lastBook) for (let i = 0; i < 10; i++) { const k = String(i).padStart(2, '0'); bid += +lastBook[`bid_sz_${k}`] || 0; ask += +lastBook[`ask_sz_${k}`] || 0; if (!i) { bid1 = +lastBook.bid_sz_00 || 0; ask1 = +lastBook.ask_sz_00 || 0; bpx = +lastBook.bid_px_00 || 0; apx = +lastBook.ask_px_00 || 0; } }
    const r3 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000;
    return { n1: t1.length, n5: t5.length, v1: sz(t1), v5: sz(t5), f1: r3(DB.flowOf(t1)), f5: r3(DB.flowOf(t5)), fbig: r3(DB.flowOf(t5, 1000)), nbig: big.length,
      odd: r3(t5.filter(t => +t.size < 100).length / t5.length), avgsz: r3(sz(t5) / t5.length), ofi30: r3(DB.ofi((top || []).filter(r => ts(r) >= T - 30e3))), ofi120: r3(DB.ofi(top || [])),
      book10: r3(bid + ask ? (bid - ask) / (bid + ask) : null), book1: r3(bid1 + ask1 ? (bid1 - ask1) / (bid1 + ask1) : null), spread: r3(bpx > 0 && apx > 0 ? (apx - bpx) / ((apx + bpx) / 2) * 1e4 : null),
      askdepth: Math.round(ask * (apx || 0)), biddepth: Math.round(bid * (bpx || 0)) };
  };
  try {
    for (let c0 = chunks.length * 200; c0 < req.items.length; c0 += 200) {
      const out = {}, group = req.items.slice(c0, c0 + 200);
      for (let i = 0; i < group.length; i += 16) await Promise.all(group.slice(i, i + 16).map(async it => {
        try { out[`${it[0]}|${it[1]}`] = await one(it); } catch (e) { fullStatus.errors++; fullStatus.lastError = `${it[0]} ${it[1]}: ${e.message}`.slice(0, 200); }
        fullStatus.done++;
      }));
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000) || 1;
      for (let i = 0; i < parts; i++) { let r = ''; for (let t = 0; t < 6 && r !== 'ok'; t++) { if (t) await pause(4000 * t); r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); } if (r !== 'ok') throw new Error('publish ' + r); }
      chunks.push(parts); saveState(st); log(`databento pop ${req.id}: ${fullStatus.done}/${fullStatus.total} ~$${DB.spentUSD()}`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, items: req.items.length, errors: fullStatus.errors, lastError: fullStatus.lastError, spent: DB.spentUSD(), at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`databento pop ${req.id}: done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// ROCKET IGNITION SCAN (Owner 2026-12-06 23:10: "to-the-second premarket and spike analysis"). For each trading day in req.days
// ([[day, prevDay], ...]) over req.syms: prior close (daily bar, split-adjusted), 4:00-9:30 ET 1-min bars for every stock; an IGNITION is
// the first premarket minute whose close is >= +10% over the prior close (price >= $0.50). For every ignition: the full day 4:00-16:00
// in 1-min bars; for the 15 biggest by premarket dollar volume also every trade from 1 min before to 45 min after the ignition,
// aggregated to 1-second bars [sec from ignition, o, h, l, c, v, trades]. Output per 10-day chunk {"SYM|day": {pc, ign, m, s}}. Resumable.
async function alpacaIgnite(req, st, log) {
  const E = await import('./elis.js'), P = x => Number(Number(x).toPrecision(5)), D = req.days || [], CH = 10, syms = req.syms || [];
  const chunks = st.fullId === req.id ? (st.fullChunks || []) : []; st.fullId = req.id; st.fullChunks = chunks;
  Object.assign(fullStatus, { id: req.id, running: true, done: chunks.length * CH, total: D.length, errors: 0 });
  const multi = async (list, q, maxPages = 200) => { const out = {}; for (let i = 0; i < list.length; i += 400) { let pt = '', pages = 0;
    do { const j = await E.api(E.DATA, `/v2/stocks/bars?symbols=${list.slice(i, i + 400).join(',')}&${q}&adjustment=split&feed=sip&limit=10000${pt ? '&page_token=' + pt : ''}`, {}, true);
      for (const [k, bs] of Object.entries(j.bars || {})) (out[k] = out[k] || []).push(...bs); pt = j.next_page_token || ''; } while (pt && ++pages < maxPages); } return out; };
  const um = b => { const t = Date.parse(b.t); return [Math.round(t / 60e3), P(b.o), P(b.h), P(b.l), P(b.c), Math.round(b.v), b.n || 0]; };
  try {
    for (let c0 = chunks.length * CH; c0 < D.length; c0 += CH) {
      const out = {};
      await Promise.all(D.slice(c0, c0 + CH).map(async ([d, pd]) => {
        try {
          const daily = await multi(syms, `timeframe=1Day&start=${pd}&end=${pd}`, 20); const pc = {};
          for (const [k, bs] of Object.entries(daily)) if (bs.length && bs[bs.length - 1].c >= 0.5) pc[k] = bs[bs.length - 1].c;
          const t4 = new Date(E.etMs(d, 240)).toISOString(), t930 = new Date(E.etMs(d, 570)).toISOString(), t16 = new Date(E.etMs(d, 690)).toISOString();   // to 11:30 ET (runs peak a median 64 min after ignition)
          const pre = await multi(Object.keys(pc), `timeframe=1Min&start=${t4}&end=${t930}`);
          const ign = [];
          for (const [k, bs] of Object.entries(pre)) { const p = pc[k]; const i = bs.findIndex(b => b.c >= p * 1.10); if (i < 0) continue;
            ign.push({ k, t: Date.parse(bs[i].t) + 60e3, dv: bs.reduce((a, b) => a + b.v * b.vw, 0) }); }
          if (!ign.length) { fullStatus.done++; return; }
          const full = await multi(ign.map(x => x.k), `timeframe=1Min&start=${t4}&end=${t16}`);
          ign.sort((a, b) => b.dv - a.dv);
          await Promise.all(ign.map(async (x, n) => {
            const rec = { pc: pc[x.k], ign: x.t, m: (full[x.k] || []).map(um), s: [] };
            if (n < 8) {
              const sec = new Map(); let pt = '', pages = 0;
              do { const j = await E.api(E.DATA, `/v2/stocks/${x.k}/trades?start=${new Date(x.t - 60e3).toISOString()}&end=${new Date(x.t + 45 * 60e3).toISOString()}&feed=sip&limit=10000${pt ? '&page_token=' + pt : ''}`, {}, true);
                for (const tr of j.trades || []) { const sc = Math.floor((Date.parse(tr.t) - x.t) / 1000); const b = sec.get(sc);
                  if (!b) sec.set(sc, [sc, tr.p, tr.p, tr.p, tr.p, tr.s, 1]); else { b[2] = Math.max(b[2], tr.p); b[3] = Math.min(b[3], tr.p); b[4] = tr.p; b[5] += tr.s; b[6]++; } }
                pt = j.next_page_token || ''; } while (pt && ++pages < 12);
              rec.s = [...sec.values()].map(b => [b[0], P(b[1]), P(b[2]), P(b[3]), P(b[4]), b[5], b[6]]);   // raw (unadjusted) trade prices
            }
            out[`${x.k}|${d}`] = rec;
          }));
        } catch (e) { fullStatus.errors++; fullStatus.lastError = `${d}: ${e.message}`.slice(0, 200); }
        fullStatus.done++;
      }));
      const k = chunks.length, buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000) || 1;
      for (let i = 0; i < parts; i++) { let r = ''; for (let t = 0; t < 6 && r !== 'ok'; t++) { if (t) await pause(4000 * t); r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); } if (r !== 'ok') throw new Error('publish ' + r); }
      chunks.push(parts); saveState(st); log(`alpaca ignite ${req.id}: ${fullStatus.done}/${fullStatus.total} days`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks, days: D.length, errors: fullStatus.errors, lastError: fullStatus.lastError, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`alpaca ignite ${req.id}: done`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}

// SEC filings for Rocket (2026-12-07; GitHub Actions is refused by SEC, so the server pulls). Runs beside the data-job lane.
// Request elis/rocket/sec_req.json {id, syms, from}; result elis/rocket/sec_filings.json.gz {SYM: [[acceptanceDateTime, form, items], ...]}.
export const secStatus = { id: '', running: false, done: 0, total: 0, error: '' };
export async function secFilingsNow(log = () => {}) {
  if (secStatus.running) return; const raw = await ghRaw('elis/rocket/sec_req.json').catch(() => null); if (!raw) return;
  const req = JSON.parse(raw.toString()), st = loadState(); if (st.secDone === req.id) return;
  Object.assign(secStatus, { id: req.id, running: true, done: 0, total: req.syms.length, error: '' });
  const UA = `Elis research ${process.env.ELIS_SEC_CONTACT || 'Elliot-H@users.noreply.github.com'}`;
  const sec = async url => { for (let t = 0; t < 4; t++) { try { const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); if (r.ok) return r.json(); if (r.status === 404) return null; secStatus.error = `${r.status}`; } catch (e) { secStatus.error = e.message; } await pause(2000 * (t + 1)); } return null; };
  try {
    const map = await sec('https://www.sec.gov/files/company_tickers.json'); if (!map) throw new Error('ticker map refused ' + secStatus.error);
    const cik = {}; for (const v of Object.values(map)) cik[String(v.ticker).toUpperCase()] = String(v.cik_str).padStart(10, '0');
    const out = {}, from = req.from || '2023-12-01';
    const CF = path.join(DIR, `sec-${req.id}.json`); let cache = {}; try { cache = JSON.parse(fs.readFileSync(CF, 'utf8')); } catch {}
    Object.assign(out, cache);
    for (const s of req.syms) {
      if (out[s]) { secStatus.done++; continue; }
      if (secStatus.done % 300 === 0) try { fs.writeFileSync(CF, JSON.stringify(out)); } catch {}
      const c = cik[s] || cik[s.replace('.', '-')]; secStatus.done++; if (!c) continue;
      const j = await sec(`https://data.sec.gov/submissions/CIK${c}.json`); await pause(130); if (!j) continue;
      const rows = []; const take = r => { for (let i = 0; i < (r.form || []).length; i++) if (r.filingDate[i] >= from) rows.push([r.acceptanceDateTime[i], r.form[i], r.items?.[i] || '']); };
      take(j.filings?.recent || {});
      for (const f of j.filings?.files || []) if ((f.filingTo || '') >= from) { const k = await sec(`https://data.sec.gov/submissions/${f.name}`); await pause(130); if (k) take(k); }
      out[s] = rows.sort();
    }
    const buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000) || 1;
    for (let i = 0; i < parts; i++) { let r = ''; for (let t = 0; t < 6 && r !== 'ok'; t++) { if (t) await pause(4000 * t); r = await L.publish(`elis/rocket/sec_filings.json.gz.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); } if (r !== 'ok') throw new Error('publish ' + r); }
    const r = await L.publish('elis/rocket/sec_filings.json', JSON.stringify({ id: req.id, parts, companies: Object.keys(out).length, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.secDone = req.id; saveState(st); log(`sec filings ${req.id}: ${Object.keys(out).length} companies`);
  } catch (e) { secStatus.error = e.message; } finally { secStatus.running = false; }
}

// ===== SEC EDGAR earnings-release dates (8-K item 2.02), free; polite: identified User-Agent, <= 5 requests/second =====
// Finnhub insider transactions (Owner's free key in Railway FINNHUB_API_KEY; free tier ~60 calls/min).
// Keeps open-market buys (P) and sells (S): [filingDate, transactionDate, code, shares changed, price]. 1,000 stocks per chunk, resumes after restarts.
async function finnhubInsider(req, st, log) {
  const KEY = process.env.FINNHUB_API_KEY; if (!KEY) { fullStatus.lastError = 'FINNHUB_API_KEY missing'; return 'no key'; }
  const fh = async s => { for (let t = 0; t < 5; t++) { try { const r = await fetch(`https://finnhub.io/api/v1/stock/insider-transactions?symbol=${encodeURIComponent(s)}&from=${req.from || '2020-01-01'}&token=${KEY}`, { signal: AbortSignal.timeout(30000) }); if (r.ok) return r.json(); fullStatus.lastError = `${r.status}`; if (r.status === 401 || r.status === 403) return { refused: r.status }; await pause(r.status === 429 ? 5000 * (t + 1) : 2000); } catch (e) { fullStatus.lastError = e.message; await pause(2000); } } return null; };
  const syms = req.syms || [], N = Math.ceil(syms.length / 1000), chunks = [];
  Object.assign(fullStatus, { id: req.id, running: true, done: 0, total: syms.length, errors: 0 });
  try {
    if (!st.fin || st.fin.id !== req.id) st.fin = { id: req.id, k: 0, chunks: [] };
    fullStatus.done = st.fin.k * 1000;
    for (let k = st.fin.k; k < N; k++) {
      const out = {};
      for (const s of syms.slice(k * 1000, (k + 1) * 1000)) {
        const j = await fh(s); await pause(1100);
        if (j?.refused) throw new Error('Finnhub refused ' + j.refused);
        if (!j) { fullStatus.errors++; fullStatus.done++; continue; }
        out[s] = (j.data || []).filter(x => x.transactionCode === 'P' || x.transactionCode === 'S').map(x => [x.filingDate || null, x.transactionDate || null, x.transactionCode, x.change ?? null, x.transactionPrice ?? null]);
        fullStatus.done++;
      }
      const buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000) || 1;
      for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/daily/full-${req.id}-c${k}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error('publish ' + r); }
      st.fin.chunks[k] = parts; st.fin.k = k + 1; saveState(st); log(`insider ${req.id}: chunk ${k + 1}/${N}`);
    }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks: st.fin.chunks, syms: syms.length, errors: fullStatus.errors, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}
async function secEarnings(req, st, log) {
  const UA = process.env.ELIS_SEC_CONTACT || 'Elis research Elliot-H@users.noreply.github.com';
  const sec = async url => { for (let t = 0; t < 4; t++) { const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); if (r.ok) return r.json(); fullStatus.lastError = `${r.status} ${url}`; if (r.status === 404) return null; await pause(2000 * (t + 1)); } return null; };
  Object.assign(fullStatus, { id: req.id, running: true, done: 0, total: 0, errors: 0 });
  try {
    const map = await sec('https://www.sec.gov/files/company_tickers.json'); if (!map) throw new Error('SEC ticker map refused: ' + fullStatus.lastError);
    const cik = {}; for (const v of Object.values(map)) cik[v.ticker] = String(v.cik_str).padStart(10, '0');
    const syms = (req.syms || []).filter(s => cik[s]); fullStatus.total = syms.length; const out = {};
    for (const s of syms) {
      const j = await sec(`https://data.sec.gov/submissions/CIK${cik[s]}.json`); await pause(220);
      if (!j) { fullStatus.errors++; fullStatus.done++; continue; }
      const r = j.filings?.recent || {}, rows = [];
      for (let i = 0; i < (r.form || []).length; i++) if (/^8-K/.test(r.form[i]) && /(^|,)2\.02/.test(r.items?.[i] || '')) rows.push([r.filingDate[i], r.acceptanceDateTime?.[i] || null]);
      out[s] = rows; fullStatus.done++;
      if (fullStatus.done % 500 === 0) log(`sec earnings: ${fullStatus.done}/${fullStatus.total}`);
    }
    const buf = zlib.gzipSync(Buffer.from(JSON.stringify(out))), parts = Math.ceil(buf.length / 900000);
    for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/daily/full-${req.id}-c0.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error('publish ' + r); }
    const r = await L.publish(`elis/daily/full-${req.id}.json`, JSON.stringify({ id: req.id, chunks: [parts], syms: Object.keys(out).length, errors: fullStatus.errors, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('manifest ' + r);
    st.fullDone = req.id; saveState(st); log(`sec earnings ${req.id}: ${Object.keys(out).length} stocks`); return 'ok';
  } catch (e) { fullStatus.lastError = e.message; throw e; } finally { fullStatus.running = false; }
}
