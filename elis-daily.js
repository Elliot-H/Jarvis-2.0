// Elis DAILY PICKS (Owner 2026-11-27): "on a daily basis, predict with 70% accuracy the up or the down of the most likely investments.
// Batch, learn, next batch - each batch should get better; don't average in the early bad batches."
// Exactly that: walk 2016 -> 2025 day by day. Each day Elis (one model weighing every variable) calls every chart of that day BLIND,
// ranks the calls by certainty, keeps its top K, and is graded on them; THEN it learns from the whole day and moves to the next.
// The score that counts is the recent one (last 12 months, after ~9 years of learning), not the lifetime average.
// Tried for every target Elis can call (symmetric only, so 50% is the honest coin-flip line):
//   swing 0.5% / 1% / 2% (which comes first, +X% or -X%) and direction after 15 / 30 / 60 minutes.
import fs from 'node:fs';
import path from 'node:path';
import * as H from './elis-hunt.js';
import * as ML from './elis-ml.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'daily-report.json');
const yieldNow = () => new Promise(r => setImmediate(r)), r1 = x => Math.round(x * 10) / 10;
export const TARGETS = { 'swing 0.5%': s => s.sw?.[0], 'swing 1%': s => s.sw?.[1], 'swing 2%': s => s.sw?.[2], 'direction 15 min': s => s.t?.[0], 'direction 30 min': s => s.t?.[1], 'direction 60 min': s => s.t?.[2] };
export const KS = [1, 3, 5, 10, 20];
const dayOf = T => new Date(T - 5 * 3600e3).toISOString().slice(0, 10);
export const lastReport = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return null; } };
// one online learner: predict the day blind, grade the top K, then learn the day
export async function walkDaily(days, target, { lr = 0.05, l2 = 1e-6, drop = null, warm = 250 } = {}) {
  const w = new Float32Array(ML.SIZE), g2 = new Float32Array(ML.SIZE).fill(1e-6); let b = 0, gb = 1e-6;
  const res = Object.fromEntries(KS.map(k => [k, []])), all = [];
  for (let di = 0; di < days.length; di++) {
    const [d, S] = days[di], rows = [];
    for (const s of S) { const y = target(s); const x = ML.featuresOf(s.f, drop); let z = b; for (const j of x) z += w[j]; const p = 1 / (1 + Math.exp(-z)); rows.push({ x, y, p, cert: Math.abs(p - 0.5) }); }
    if (di >= warm) {   // grade only after enough days of learning
      rows.sort((a, c) => c.cert - a.cert); const graded = rows.filter(r => r.y === 'up' || r.y === 'down');
      for (const k of KS) { const top = rows.slice(0, k).filter(r => r.y === 'up' || r.y === 'down'); if (top.length) res[k].push({ d, n: top.length, ok: top.filter(r => (r.p >= 0.5 ? 'up' : 'down') === r.y).length }); }
      if (graded.length) all.push({ d, n: graded.length, ok: graded.filter(r => (r.p >= 0.5 ? 'up' : 'down') === r.y).length });
    }
    for (const r of rows) { if (r.y !== 'up' && r.y !== 'down') continue; const yy = r.y === 'up' ? 1 : 0, g = r.p - yy;   // learn the day
      for (const j of r.x) { const gj = g + l2 * w[j]; g2[j] += gj * gj; w[j] -= lr * gj / Math.sqrt(g2[j]); } gb += g * g; b -= lr * g / Math.sqrt(gb); }
    if (di % 20 === 0) await yieldNow();
  }
  const acc = (arr, from = '') => { const a = arr.filter(x => x.d >= from), n = a.reduce((s, x) => s + x.n, 0); return { acc: n ? r1(a.reduce((s, x) => s + x.ok, 0) / n * 100) : null, calls: n, days: a.length }; };
  const last = days.at(-1)?.[0] || '', yr = d => d.slice(0, 4), lastYear = `${+yr(last) - 1}${last.slice(4)}`, twoYears = `${+yr(last) - 2}${last.slice(4)}`;
  const out = { all: { last12m: acc(all, lastYear) } };
  for (const k of KS) { const byYear = {}; for (const y of [...new Set(res[k].map(x => yr(x.d)))]) byYear[y] = acc(res[k].filter(x => yr(x.d) === y)).acc;
    out[k] = { last12m: acc(res[k], lastYear), last24m: acc(res[k], twoYears), byYear, winDays12m: (a => (a.length ? r1(a.filter(x => x.ok / x.n >= 0.7).length / a.length * 100) : null))(res[k].filter(x => x.d >= lastYear)) }; }
  return out;
}
export async function run({ log = () => {}, years = null, drop = null, file = SF } = {}) {
  const ys = years || H.years(); if (ys.length < 3) return null;
  const byDay = new Map(); for (const y of ys) for (const s of H.loadYear(y)) { if (!s.T) continue; const d = dayOf(s.T); (byDay.get(d) || byDay.set(d, []).get(d)).push(s); }
  const days = [...byDay.entries()].sort((a, c) => (a[0] < c[0] ? -1 : 1)); if (days.length < 400) return null;
  const results = {};
  for (const [name, fn] of Object.entries(TARGETS)) { results[name] = await walkDaily(days, fn, { drop }); const t = results[name]; log(`daily: ${name}: last 12 months every chart ${t.all.last12m.acc}%, daily top 1 ${t[1].last12m.acc}%, top 5 ${t[5].last12m.acc}%`); }
  let best = null; for (const [name, t] of Object.entries(results)) for (const k of KS) { const x = t[k]; if (x.last24m.calls >= 150 && x.last12m.acc != null && (!best || Math.min(x.last12m.acc, x.last24m.acc) > best.score)) best = { target: name, k, score: Math.min(x.last12m.acc, x.last24m.acc), last12m: x.last12m, last24m: x.last24m, byYear: x.byYear, winDays12m: x.winDays12m }; }
  const r = { at: new Date().toISOString(), from: days[0][0], to: days.at(-1)[0], days: days.length, results, best };
  try { fs.writeFileSync(file, JSON.stringify(r)); } catch {} return r;
}
export function text(r = lastReport()) {
  if (!r) return 'Daily picks: waiting for data';
  const b = r.best; if (!b) return 'Daily picks: not enough graded calls yet';
  return `Daily picks (learn every day, ${r.from} to ${r.to}): best is "${b.target}", top ${b.k} call${b.k > 1 ? 's' : ''} a day: last 12 months ${b.last12m.acc}% right (${b.last12m.calls} calls), last 24 months ${b.last24m.acc}%. `
    + `Days with 70%+ right in the last 12 months: ${b.winDays12m}%. By year: ${Object.entries(b.byYear).map(([y, a]) => `${y} ${a}%`).join(', ')}.`;
}

// THE DATABENTO TEST: same daily-picks walk on the years that have Databento data, once with and once without the Databento variables
const AB = path.join(DIR, 'databento-ab.json');
export const lastAB = () => { try { return JSON.parse(fs.readFileSync(AB, 'utf8')); } catch { return null; } };
export async function databentoAB({ log = () => {} } = {}) {
  const ys = H.years().filter(y => H.versionOf(y) >= 6 && y >= '2018'); if (ys.length < 3) return null;
  const withDB = await run({ log, years: ys, file: path.join(DIR, 'daily-with-db.json') }), without = await run({ log, years: ys, drop: ['dbFlow', 'dbBigFlow', 'dbBook'], file: path.join(DIR, 'daily-without-db.json') });
  const pick = (r, t, k) => r?.results?.[t]?.[k]?.last12m?.acc ?? null, rows = [];
  for (const t of Object.keys(TARGETS)) for (const k of [1, 5, 20]) rows.push({ target: t, k, with: pick(withDB, t, k), without: pick(without, t, k) });
  const ab = { at: new Date().toISOString(), years: ys, best: withDB?.best, rows }; try { fs.writeFileSync(AB, JSON.stringify(ab)); } catch {} return ab;
}
export function abText(ab = lastAB()) {
  if (!ab) return 'Databento test: waiting for 3 years with Databento data';
  const top = [...ab.rows].filter(r => r.with != null && r.without != null).sort((a, b) => (b.with - b.without) - (a.with - a.without)).slice(0, 4);
  return `Databento test on ${ab.years.join(', ')} (daily picks, last 12 months): ` + top.map(r => `${r.target} top ${r.k}: ${r.with}% with order-flow data vs ${r.without}% without`).join('; ')
    + (ab.best ? `. Best with Databento: "${ab.best.target}" top ${ab.best.k}: ${ab.best.last12m.acc}% (24 months ${ab.best.last24m.acc}%).` : '');
}

// EARLY READ (Owner 2026-11-29: "at least some feedback % yet"): the years already collected with Databento, learn ~6 months, grade the rest,
// with vs without the Databento variables. Smaller sample than the full test, so it is a first look, not the verdict.
const EARLY = path.join(DIR, 'databento-early.json');
export const lastEarly = () => { try { return JSON.parse(fs.readFileSync(EARLY, 'utf8')); } catch { return null; } };
export async function earlyAB({ log = () => {} } = {}) {
  const ys = H.years().filter(y => H.versionOf(y) >= 6); if (!ys.length) return null;
  const byDay = new Map(); let n = 0, filled = 0; for (const y of ys) for (const s of H.loadYear(y)) { if (!s.T) continue; n++; if (s.f.dbFlow != null) filled++; const d = dayOf(s.T); (byDay.get(d) || byDay.set(d, []).get(d)).push(s); }
  const days = [...byDay.entries()].sort((a, c) => (a[0] < c[0] ? -1 : 1)); if (days.length < 150) return null;
  const warm = Math.floor(days.length / 2), rows = [];
  // the fair comparison: only the charts that actually have Databento data
  const dbDays = days.map(([d, S]) => [d, S.filter(s => s.f.dbFlow != null)]).filter(([, S]) => S.length), onlyRows = [];
  if (dbDays.length >= 150) { const w2 = Math.floor(dbDays.length / 2);
    for (const [name, fn] of Object.entries(TARGETS)) { const w = await walkDaily(dbDays, fn, { warm: w2 }), wo = await walkDaily(dbDays, fn, { warm: w2, drop: ['dbFlow', 'dbBigFlow', 'dbBook'] });
      for (const k of [1, 5, 20]) onlyRows.push({ target: name, k, with: w[k].last24m.acc, without: wo[k].last24m.acc, calls: w[k].last24m.calls, all: w.all.last12m.acc, allWithout: wo.all.last12m.acc }); } }
  for (const [name, fn] of Object.entries(TARGETS)) { const w = await walkDaily(days, fn, { warm }), wo = await walkDaily(days, fn, { warm, drop: ['dbFlow', 'dbBigFlow', 'dbBook'] });
    for (const k of [1, 5, 20]) rows.push({ target: name, k, with: w[k].last24m.acc, without: wo[k].last24m.acc, calls: w[k].last24m.calls }); log(`early databento read: ${name} done`); }
  const r = { at: new Date().toISOString(), years: ys, days: days.length, graded: days.length - warm, samples: n, withDatabento: n ? Math.round(filled / n * 1000) / 10 : 0, rows, onlyRows };
  try { fs.writeFileSync(EARLY, JSON.stringify(r)); } catch {} return r;
}
export function earlyText(r = lastEarly()) {
  if (!r) return 'Early Databento read: waiting for a year with Databento data';
  const best = [...r.rows].filter(x => x.with != null).sort((a, b) => b.with - a.with)[0], gain = [...r.rows].filter(x => x.with != null && x.without != null).sort((a, b) => (b.with - b.without) - (a.with - a.without))[0];
  return `Early Databento read (${r.years.join(', ')}; learned ${r.days - r.graded} days, graded ${r.graded}; ${r.withDatabento}% of charts had Databento data): `
    + `best "${best.target}" top ${best.k}: ${best.with}% with Databento vs ${best.without}% without (${best.calls} calls). Biggest gain: "${gain.target}" top ${gain.k}: ${gain.with}% vs ${gain.without}%.`
    + (r.onlyRows?.length ? (o => ` Only charts that have Databento data: best "${o.target}" top ${o.k}: ${o.with}% with vs ${o.without}% without (${o.calls} calls); every such chart ${o.all}% vs ${o.allWithout}%.`)([...r.onlyRows].filter(x => x.with != null).sort((a, b) => b.with - a.with)[0]) : '');
}

// SHORT-RANGE READ (2026-11-29): order flow predicts the next minutes. Charts that have Databento v2: call up/down for the next 1 / 2 / 5 min,
// learn the first half of the days, grade the second half; daily top picks; with vs without the 11 Databento variables.
export const SHORT = { 'next 1 min': s => s.o?.[0], 'next 2 min': s => s.o?.[1], 'next 5 min': s => s.o?.[2] };
export const DB_ALL = ['dbFlow', 'dbBigFlow', 'dbBook', 'dbFlow1', 'dbFlow15', 'dbAccel', 'dbOfi30', 'dbOfi120', 'dbBook1', 'dbIntensity', 'dbDiverge'];
const SHORTF = path.join(DIR, 'databento-short.json');
export const lastShort = () => { try { return JSON.parse(fs.readFileSync(SHORTF, 'utf8')); } catch { return null; } };
export async function shortAB({ log = () => {} } = {}) {
  const ys = H.years().filter(y => H.versionOf(y) >= 6); const byDay = new Map(); let n = 0;
  for (const y of ys) for (const s of H.loadYear(y)) { if (!s.T || !s.o) continue; n++; const d = dayOf(s.T); (byDay.get(d) || byDay.set(d, []).get(d)).push(s); }
  const days = [...byDay.entries()].sort((a, c) => (a[0] < c[0] ? -1 : 1)); if (days.length < 120) return null;
  const warm = Math.floor(days.length / 2), rows = [];
  for (const [name, fn] of Object.entries(SHORT)) { const w = await walkDaily(days, fn, { warm }), wo = await walkDaily(days, fn, { warm, drop: DB_ALL });
    rows.push({ target: name, k: 'every chart', with: w.all.last12m.acc, without: wo.all.last12m.acc, calls: w.all.last12m.calls });
    for (const k of [1, 5, 20]) rows.push({ target: name, k, with: w[k].last24m.acc, without: wo[k].last24m.acc, calls: w[k].last24m.calls }); log(`short read: ${name} done`); }
  const r = { at: new Date().toISOString(), years: ys, charts: n, days: days.length, graded: days.length - warm, rows }; try { fs.writeFileSync(SHORTF, JSON.stringify(r)); } catch {} return r;
}
export function shortText(r = lastShort()) {
  if (!r) return 'Short-range order-flow read: waiting for charts with Databento v2';
  const best = [...r.rows].filter(x => x.with != null && x.k !== 'every chart').sort((a, b) => b.with - a.with)[0];
  return `Order-flow read, next 1-5 minutes (${r.charts} charts with Databento, learned ${r.days - r.graded} days, graded ${r.graded}): `
    + r.rows.filter(x => x.k === 'every chart').map(x => `${x.target}: every chart ${x.with}% with order flow vs ${x.without}% without`).join('; ')
    + (best ? `. Best daily picks: "${best.target}" top ${best.k}: ${best.with}% with vs ${best.without}% without (${best.calls} calls).` : '');
}
