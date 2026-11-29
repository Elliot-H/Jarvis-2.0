// Elis TRADING SIMULATION (Owner 2026-11-29): "show me what it would have looked like if we started the beginning of this year with $3k,
// wins and losses; we use it as the average going forward."
// Strategy (built to make money at ~55% accuracy instead of needing 70%): every day Elis scores every chart blind, takes only its most
// certain few, risks a fixed 1% of the account per trade, stop at 0.4x the stock's daily range (small, fast losses), exit at the horizon
// (winners can run several times the risk). Costs are in every trade (0.05R).
// Honest test: the rules (horizon, trades per day, how sure it must be) are chosen ONLY on 2023-2025. 2026 is then run once, day by day,
// with Elis still learning after each day exactly as it would live. Nothing from 2026 is used to choose anything.
import fs from 'node:fs';
import path from 'node:path';
import * as H from './elis-hunt.js';
import * as ML from './elis-ml.js';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'sim-report.json');
const yieldNow = () => new Promise(r => setImmediate(r)), r2 = x => Math.round(x * 100) / 100, r1 = x => Math.round(x * 10) / 10;
const dayOf = T => new Date(T - 5 * 3600e3).toISOString().slice(0, 10);
export const HORIZON = ['15 min', '30 min', '60 min'];
export const lastReport = () => { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return null; } };
// one learning pass for a horizon: each day predict every chart blind, keep that day's 12 most certain (one per stock), then learn the day
export async function pass(days, hi, { lr = 0.05, l2 = 1e-6 } = {}) {
  const w = new Float32Array(ML.SIZE), g2 = new Float32Array(ML.SIZE).fill(1e-6); let b = 0, gb = 1e-6; const out = [];
  for (let di = 0; di < days.length; di++) {
    const [d, S] = days[di], rows = [];
    for (const s of S) { const R = s.r?.[hi]; if (!R || R[0] == null || R[1] == null) continue; const x = ML.featuresOf(s.f); let z = b; for (const j of x) z += w[j]; const p = 1 / (1 + Math.exp(-z)); rows.push({ s, x, p, cert: Math.abs(p - 0.5), y: R[0] > R[1] ? 1 : 0 }); }
    rows.sort((a, c) => c.cert - a.cert); const seen = new Set(), top = [];
    for (const r of rows) { const sym = r.s.sym || '?' + top.length; if (seen.has(sym)) continue; seen.add(sym); const up = r.p >= 0.5; top.push({ sym: r.s.sym || null, T: r.s.T, dir: up ? 'long' : 'short', cert: r.cert, R: r.s.r[hi][up ? 0 : 1] }); if (top.length >= 12) break; }
    out.push([d, top]);
    for (const r of rows) { const g = r.p - r.y; for (const j of r.x) { const gj = g + l2 * w[j]; g2[j] += gj * gj; w[j] -= lr * gj / Math.sqrt(g2[j]); } gb += g * g; b -= lr * g / Math.sqrt(gb); }
    if (di % 20 === 0) await yieldNow();
  }
  return out;
}
// account simulation on a date range from a pass
export function account(passOut, { from, to, K, th, risk = 0.01, start = 3000 }) {
  let eq = start, peak = start, maxDD = 0, wins = 0, n = 0, sumR = 0; const trades = [], daily = [];
  for (const [d, top] of passOut) { if (d < from || d > to) continue; let dayPnl = 0;
    for (const t of top.filter(x => x.cert >= th).slice(0, K)) { const pnl = eq * risk * t.R; eq += pnl; dayPnl += pnl; n++; sumR += t.R; if (t.R > 0) wins++; trades.push({ d, sym: t.sym, dir: t.dir, R: r2(t.R), pnl: r2(pnl), eq: r2(eq) }); }
    peak = Math.max(peak, eq); maxDD = Math.max(maxDD, (peak - eq) / peak); daily.push({ d, pnl: r2(dayPnl), eq: r2(eq) }); }
  const months = {}; for (const t of trades) { const m = t.d.slice(0, 7); (months[m] ||= { trades: 0, wins: 0, pnl: 0 }); months[m].trades++; if (t.R > 0) months[m].wins++; months[m].pnl = r2(months[m].pnl + t.pnl); }
  return { start, end: r2(eq), returnPct: r1((eq / start - 1) * 100), trades: n, winPct: n ? r1(wins / n * 100) : 0, avgR: n ? r2(sumR / n) : 0, maxDrawdownPct: r1(maxDD * 100), tradeDays: daily.filter(x => x.pnl !== 0).length, months, trades_list: trades, daily };
}
export async function run({ log = () => {}, simYear = String(new Date().getUTCFullYear()), start = 3000 } = {}) {
  const ys = H.years(); if (!ys.includes(simYear)) return { waiting: `no ${simYear} data yet` };
  const byDay = new Map(); for (const y of ys) for (const s of H.loadYear(y)) { if (!s.T || !s.r) continue; const d = dayOf(s.T); (byDay.get(d) || byDay.set(d, []).get(d)).push(s); }
  const days = [...byDay.entries()].sort((a, c) => (a[0] < c[0] ? -1 : 1));
  const vFrom = `${+simYear - 3}-01-01`, vTo = `${+simYear - 1}-12-31`, sFrom = `${simYear}-01-01`, sTo = `${simYear}-12-31`;
  const passes = [], grid = [];
  for (let hi = 0; hi < 3; hi++) { passes[hi] = await pass(days, hi); log(`sim: learning pass ${HORIZON[hi]} done`);
    for (const K of [1, 2, 3]) for (const th of [0, 0.02, 0.05, 0.1]) { const a = account(passes[hi], { from: vFrom, to: vTo, K, th, start }); if (a.trades >= 150) grid.push({ hi, K, th, returnPct: a.returnPct, maxDD: a.maxDrawdownPct, winPct: a.winPct, avgR: a.avgR, trades: a.trades, score: a.avgR * Math.sqrt(a.trades) }); } }
  grid.sort((a, c) => c.score - a.score); const best = grid[0]; if (!best) return { waiting: 'not enough trades in the choosing years' };
  const choose = account(passes[best.hi], { from: vFrom, to: vTo, K: best.K, th: best.th, start });
  const sim = account(passes[best.hi], { from: sFrom, to: sTo, K: best.K, th: best.th, start });
  const sim2 = account(passes[best.hi], { from: sFrom, to: sTo, K: best.K, th: best.th, start, risk: 0.02 });
  const r = { at: new Date().toISOString(), simYear, rule: { horizon: HORIZON[best.hi], perDay: best.K, minCertainty: best.th, risk: '1% of the account per trade', stop: '0.4x daily range', exit: `after ${HORIZON[best.hi]} unless stopped` },
    chosenOn: { from: vFrom, to: vTo, ...strip(choose) }, result: strip(sim), result2pct: strip(sim2), trades: sim.trades_list, daily: sim.daily, grid: grid.slice(0, 8) };
  try { fs.writeFileSync(SF, JSON.stringify(r)); } catch {} return r;
}
const strip = a => { const { trades_list, daily, ...rest } = a; return rest; };
export function text(r = lastReport()) {
  if (!r) return 'Simulation: not run yet'; if (r.waiting) return 'Simulation: ' + r.waiting;
  const x = r.result, m = Object.entries(x.months).map(([k, v]) => `${k} ${v.pnl >= 0 ? '+' : ''}$${Math.round(v.pnl)} (${v.wins}/${v.trades})`).join(', ');
  return `If Elis had traded ${r.simYear} from Jan 1 with $${x.start}: $${Math.round(x.end)} today (${x.returnPct >= 0 ? '+' : ''}${x.returnPct}%), ${x.trades} trades, ${x.winPct}% winners, avg ${x.avgR}R per trade, worst drop ${x.maxDrawdownPct}%.\n`
    + `Rule (chosen on ${r.chosenOn.from.slice(0, 4)}-${r.chosenOn.to.slice(0, 4)} only, where it made ${r.chosenOn.returnPct}%): top ${r.rule.perDay} most certain call${r.rule.perDay > 1 ? 's' : ''} a day, ${r.rule.risk}, stop ${r.rule.stop}, exit ${r.rule.exit}.\n`
    + `At 2% risk per trade instead: $${Math.round(r.result2pct.end)} (${r.result2pct.returnPct}%), worst drop ${r.result2pct.maxDrawdownPct}%.\nBy month: ${m}`;
}
