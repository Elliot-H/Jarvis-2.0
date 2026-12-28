// Elis Swing20 ("best as of now", Owner 2026-11-29). Paper only, unless the existing ELIS_LIVE double switch is set by the Owner.
// Study (tools/daily.py, tools/sim20long.py; Massive daily bars 2022-2026, model trained only on earlier years, year called blind):
//   each trading day pick the one common stock the model is most sure will close higher 20 trading days later; buy at the next
//   open, 15% protective stop, sell at the close of the 20th trading day. Each pick gets 1/40 of the account (2 versions x 20 days).
//   Version A ("accuracy"): any liquid common stock.     2024/2025/2026: 65.7 / 69.8 / 88.6% right, +31 / +137 / +1.9%.
//   Version M ("money"): only stocks still moving (20-day volatility >= 2%, day range >= 1.5%), which leaves out takeover
//   targets pinned to their deal price.                 2024/2025/2026: 45.2 / 61.8 / 53.8% right, +76 / +599 / +38%.
// The model (elis-swing20-model.json, LightGBM trees) is trained off-server; its features are rebuilt here from Massive's
// full-market daily bars and daily news exactly as in tools/daily.py (verified against the Python values: see tests).
// Orders carry client_order_id elisd-<A|M>-YYYYMMDD-SYMBOL-*, so the day-trading panel and its nightly-flat logic never see them.
import fs from 'node:fs';
import path from 'node:path';
import * as E from './elis.js';
import * as NR from './elis-newsread.js';
import * as M2 from './elis-model2.js';
import * as DB from './elis-dailybars.js';
import * as L from './elis-learn.js';
import zlib from 'node:zlib';

const DIR = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis'), SF = path.join(DIR, 'swing20-state.json');
const MODEL_FILE = n => new URL(`./elis-swing20-${n}.json`, import.meta.url);
const TOPN = 1500, LOAD = TOPN + 400, HOLD = 20;
// A: 1 pick/day, 15% stop, half the account over 20 overlapping lots; M: 3 picks/day, 25% stop, the other half over 60 lots
// PRIME (Owner 2026-11-29 "print the accuracy and money"): rule chosen on 2024-2025 among ~1,400 buy/exit rules, then run blind on 2026
// (honest data incl. crashes): 70.2 / 74.4 / 70.5% of trades right, +25 / +48 / +29% a year from $3,000.
//   candidates = top 40 by each model (up, big, reg); score = rank of "up" + rank of "big" among them; only stocks still moving
//   (20-day volatility >= 2%, day range >= 1.5%) with up >= 50%; buy the best one at the open; sell at +8% (limit) or -35% (stop),
//   else at the close of the 20th trading day. 1/20 of the account per pick.
// PRIME-80 (Owner 2026-11-29 "get to 80% accuracy first, then raise the investment %"): same picks, up >= 60%, +4% take profit.
//   chosen on 2024-2025 (>= 78% right both years), 2026 blind: 82.4 / 84.6 / 82.3% right, +15 / +22 / +17%, worst drawdown ~5%.
//   ELIS_SWING20_SLOTS sets the bet size (20 = 1/20 of the account per pick); lower it to raise the investment % once live results confirm.
// 2026-11-30 (tools/tweaks.py): take profit = the stock's own 20-day daily swing (clipped 2%..12%) instead of a flat 4%:
//   83.7 / 87.4 / 84.2% right (2026 blind) vs 82.4 / 84.6 / 82.3%, profit +13 / +24 / +17% vs +15 / +22 / +17%.
// 2026-12-03 (Owner): each pick = 1/7 of the book (was 1/8, before that 1/10).
// 2026-12-03: rule search on the 15-seed picks, confirmed on independent seeds 16-30: minUp 0.55, big model weight 2, tp = clip(0.75*vol20, 3%, 12%).
export const VERS = { P: { K: 1, stop: 0.25, tp: 0.04, tpVol: 0.75, tpMin: 0.03, tpMax: 0.12, minUp: 0.55, bigW: 2, slots: Number(process.env.ELIS_SWING20_SLOTS || 7) } };
// 2026-12-01: 1/10 per pick (was 1/20). Picks hold ~7 days, so at 1/20 only ~6 positions (~30% of cash) were open on average.
//   1/10 (tools/exits.py sizing check): +17 / +31 / +31% a year vs +7 / +13 / +12%, same accuracy, worst drop ~10% vs ~5%. 15-20% was not consistently better.
export const BRAKE = Number(process.env.ELIS_SWING20_BRAKE || 0.08);
// ON HOLD (Owner 2026-12-16: "isolate MSTR, put that bit on hold until it comes back up; don't let that one investment hold down or
// pause the rest of our buys"). Lots in these stocks lose their stop and their day limit and keep only a resting take-profit sell;
// no new buys in them; their paper loss is left out of the brake so it can't pause the other buys.
export const ASIDE = new Set((process.env.ELIS_SWING20_ASIDE ?? 'MSTR').split(',').map(x => x.trim()).filter(Boolean));
const asideUnreal = S => S.lots.filter(l => l.status === 'open' && ASIDE.has(l.sym)).reduce((a, l) => a + l.qty * ((PX[l.sym] || l.fill) - l.fill), 0);
export const BIG = [{ k: 't15', thr: 0.75, tp: 0.15, hold: 20 }, { k: 't10', thr: 0.75, tp: 0.10, hold: 10 }];
export const bigRule = pk => BIG.find(b => pk && pk[b.k] != null && pk[b.k] >= b.thr) || null;
export const tpFor = (v, vol20) => (VERS[v].tpVol && vol20 > 0 ? Math.min(VERS[v].tpMax, Math.max(VERS[v].tpMin, VERS[v].tpVol * vol20)) : VERS[v].tp);
export const on = () => process.env.ELIS_SWING20 !== '0' && E.enabled() && DB.on();
export const status = { building: false, built: '', rows: 0, error: '', lastTick: '' };

const MODELS = {};
export function model(n = 'up') { return (MODELS[n] ||= JSON.parse(fs.readFileSync(MODEL_FILE(n), 'utf8'))); }
export function setModel(m, n = 'up') { MODELS[n] = m; }

// LightGBM tree walk. Node: [feature, threshold, defaultLeft, missingType(0 None, 1 Zero, 2 NaN), left, right]; leaf: number
function walk(n, x) {
  while (Array.isArray(n)) {
    let v = x[n[0]]; const mt = n[3]; let goLeft;
    if (mt === 2) goLeft = Number.isNaN(v) ? n[2] === 1 : v <= n[1];
    else { if (Number.isNaN(v)) v = 0; goLeft = mt === 1 && Math.abs(v) <= 1e-35 ? n[2] === 1 : v <= n[1]; }
    n = goLeft ? n[4] : n[5];
  }
  return n;
}
export function predict(x, m = model()) {
  if (m.ensemble) { let p = 0; for (const trees of m.ensemble) { let s = 0; for (const t of trees) s += walk(t, x); p += 1 / (1 + Math.exp(-s)); } return p / m.ensemble.length; }
  let s = 0; for (const t of m.trees) s += walk(t, x); return m.kind === 'lightgbm-regression' ? s : 1 / (1 + Math.exp(-s));
}

// ---------- features (mirror of tools/daily.py) ----------
const f32 = Math.fround, NaNv = NaN;
const mean = a => { let s = 0, k = 0; for (const v of a) if (!Number.isNaN(v)) { s += v; k++; } return k ? s / k : NaNv; };
function pctRank(vals) {
  // pandas rank(pct=True), method average, NaN stays NaN
  const idx = vals.map((v, i) => [v, i]).filter(p => !Number.isNaN(p[0])).sort((a, b) => a[0] - b[0]), out = new Array(vals.length).fill(NaNv), n = idx.length;
  for (let i = 0; i < n;) { let j = i; while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++; const r = (i + j) / 2 + 1; for (let k = i; k <= j; k++) out[idx[k][1]] = r / n; i = j + 1; }
  return out;
}
function rankDesc(vals) { return pctRank(vals.map(v => -v)).map(r => r * vals.filter(v => !Number.isNaN(v)).length); }

// days: [{d, b:{SYM:[o,h,l,c,v,...]}, n:{SYM:[pre,in,post,pos,neg]}}] sorted by date; types: {SYM: 'CS'|...}
// returns the feature rows of the LAST day that pass the study's filter: [{s, x:[...34], vol20, range, c}]
export function featuresLastDay(days, types, seeds = {}) {
  const F = model().features, series = new Map(), dayRows = [];
  days.forEach((d, di) => {
    const list = Object.entries(d.b).filter(([s]) => types[s] === 'CS').sort((a, b) => b[1][3] * b[1][4] - a[1][3] * a[1][4]).slice(0, LOAD);
    const rows = [];
    for (const [s, v] of list) { const nn = (d.n || {})[s] || [0, 0, 0, 0, 0]; const r = { s, di, d: d.d, o: f32(v[0]), h: f32(v[1]), l: f32(v[2]), c: f32(v[3]), v: f32(v[4]), npre: nn[0], nin: nn[1], npost: nn[2], npos: nn[3], nneg: nn[4], evf: v[7], evr: v[8] }; rows.push(r); (series.get(s) || series.set(s, []).get(s)).push(r); }
    dayRows.push(rows);
  });
  const last = days.length - 1;
  // per-stock features (only stocks present on the last day are needed for picks; market features use every row of the day)
  const lastDays = new Set([last]);
  const need = new Set(dayRows[last].map(r => r.s));
  const fx = new Map();
  for (const [s, rs] of series) {
    const full = need.has(s);
    const c = rs.map(r => r.c), n = rs.length, pct = c.map((v, i) => (i ? v / c[i - 1] - 1 : NaNv));
    const roll = (arr, i, w, minP, fn) => { if (i + 1 < minP) return NaNv; const a = arr.slice(Math.max(0, i - w + 1), i + 1).filter(v => !Number.isNaN(v)); return a.length >= minP ? fn(a) : NaNv; };
    const std = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };
    const avg = a => a.reduce((x, y) => x + y, 0) / a.length, sum = a => a.reduce((x, y) => x + y, 0);
    const vol = rs.map(x => x.v);
    const sd = seeds[s]; let lastEv = sd ? sd[0] ?? NaNv : NaNv, sinceEv = sd ? sd[1] ?? NaNv : NaNv;
    for (let i = 0; i < n; i++) {
      const r = rs[i], pc = i ? c[i - 1] : NaNv;
      const want = lastDays.has(r.di) && full;
      const ret1 = r.c / pc - 1, ret5 = i >= 5 ? r.c / c[i - 5] - 1 : NaNv, ret20 = i >= 20 ? r.c / c[i - 20] - 1 : NaNv, ret60 = i >= 60 ? r.c / c[i - 60] - 1 : NaNv;
      const gap = r.o / pc - 1;
      // window of 20 pct changes ending at i must all exist (pct[0] is NaN)
      const vol20 = i >= 20 ? std(pct.slice(i - 19, i + 1)) : NaNv;
      const vprev = i >= 20 ? avg(vol.slice(i - 20, i)) : NaNv, vratio = r.v / vprev;
      const ev = r.evf != null ? r.evf === 1 : vratio > 3 && Math.abs(gap) > 0.04;
      r.evf = ev ? 1 : 0; r.evr = ev ? (r.evr != null ? r.evr : r.c / r.o - 1 + gap) : null;
      if (ev) { lastEv = r.evr; sinceEv = 0; } else if (!Number.isNaN(sinceEv)) sinceEv++;
      const base = { ret1, ret5, ret20, ret60, gap, vratio, ma50: i >= 49 ? r.c / avg(c.slice(i - 49, i + 1)) : NaNv };
      if (!want) { fx.set(r, base); continue; }
      const rng = r.h - r.l;
      const x = {
        ...base,
        mom12_1: i >= 252 ? c[i - 21] / c[i - 252] - 1 : NaNv,
        intraday: r.c / r.o - 1, clv: rng === 0 ? NaNv : (r.c - r.l) / rng, range: rng / r.c, vol20, dv: Math.log1p(f32(r.c * r.v)),
        hi52: roll(rs.map(x => x.h), i, 252, 120, a => Math.max(...a)) ? r.c / roll(rs.map(x => x.h), i, 252, 120, a => Math.max(...a)) : NaNv,
        lo52: r.c / roll(rs.map(x => x.l), i, 252, 120, a => Math.min(...a)),
        ma200: r.c / roll(c, i, 200, 150, avg),
        news_day: r.npre + r.nin, news_post: r.npost, news_tone: r.npos - r.nneg,
        news5: i >= 4 ? sum(rs.slice(i - 4, i + 1).map(x => x.npre)) + sum(rs.slice(i - 4, i + 1).map(x => x.nin)) : NaNv,
        tone5: i >= 4 ? sum(rs.slice(i - 4, i + 1).map(x => x.npos - x.nneg)) : NaNv,
        event_today: Number.isNaN(gap) ? NaNv : ev ? Math.sign(gap) : 0,
        last_event_move: lastEv, days_since_event: Number.isNaN(lastEv) ? NaNv : sinceEv,
        dow: (new Date(r.d + 'T12:00:00Z').getUTCDay() + 6) % 7,
      };
      fx.set(r, x);
    }
  }
  // market / cross-section features of the last day
  const rows = dayRows[last], X = rows.map(r => fx.get(r));
  const mk = {}; for (const k of ['ret1', 'ret5', 'ret20']) { const vals = X.map(x => x[k]); mk['mkt_' + k] = mean(vals); mk['rk_' + k] = pctRank(vals); }
  const breadth = X.filter(x => x.ma50 > 1).length / X.length, rkV = pctRank(X.map(x => x.vratio)), rkN = pctRank(X.map(x => x.news_day));
  const vRank = rankDesc(rows.map(r => r.v));
  const out = [];
  rows.forEach((r, i) => {
    const x = X[i]; Object.assign(x, { mkt_ret1: mk.mkt_ret1, rk_ret1: mk.rk_ret1[i], mkt_ret5: mk.mkt_ret5, rk_ret5: mk.rk_ret5[i], mkt_ret20: mk.mkt_ret20, rk_ret20: mk.rk_ret20[i], breadth50: breadth, rk_vratio: rkV[i], rk_news: rkN[i] });
    if (Number.isNaN(x.ret20) || !(f32(x.vol20) >= f32(0.012)) || vRank[i] > TOPN) return;
    out.push({ s: r.s, c: r.c, vol20: x.vol20, range: x.range, x: F.map(k => (x[k] === undefined || x[k] === null ? NaNv : f32(x[k]))) });
  });
  return out;
}

// 2026-12-02: industry strength (SIC 2-digit from Massive; tools/auto_models.py ELIS_SECTOR, tools/final5s.py). 10-seed average vs live:
//   2024 81.4% / +8.5 vs 79.9% / +7.9, 2025 87.8% / +23.3 vs 88.0% / +20.5, 2026 82.2% / +13.6 vs 80.3% / +7.4.
// For each of ret5/ret20/ret60: the industry's average among today's candidates (>= 3 stocks) and the stock minus it.
let SIC = null, SIC_AT = 0, LISTD = null;
export function setListDates(m) { LISTD = m; }
export function setSic(m) { SIC = m; }
export function withIndustry(rows, sic = SIC) {
  const base = model('up').features, ix = k => base.indexOf(k), ind = rows.map(r => (sic && sic[r.s]) || '?'), extra = rows.map(() => ({}));
  for (const k of ['ret5', 'ret20', 'ret60']) {
    const j = ix(k), g = new Map();
    rows.forEach((r, i) => { const v = r.x[j]; if (!Number.isNaN(v)) { const a = g.get(ind[i]) || g.set(ind[i], [0, 0]).get(ind[i]); a[0] += v; a[1]++; } });
    rows.forEach((r, i) => { const a = g.get(ind[i]); const m = a && a[1] >= 3 ? a[0] / a[1] : NaNv; extra[i]['ind_' + k] = Number.isNaN(m) ? NaNv : f32(m); extra[i]['rel_' + k] = Number.isNaN(m) || Number.isNaN(r.x[j]) ? NaNv : f32(r.x[j] - m); });
  }
  const names = model('up5s').features.slice(base.length);
  return rows.map((r, i) => ({ ...r, x2: r.x.concat(names.map(n => extra[i][n] ?? NaNv)) }));
}
// 2026-12-02: + short interest (tools/final5x.py). 10-seed average vs the industry model: 2024 85.9% / +15.5 vs 81.4% / +8.5,
//   2025 86.5% / +15.4 vs 87.8% / +23.3, 2026 84.6% / +19.6 vs 82.2% / +13.6 -> worst year 84.6% / +15.4 vs 81.4% / +8.5 (more consistent).
export function pick(rows, ctx = {}) {
  // 2026-11-30: average of 5 seeds (a single model's picks swung 74-84% right in 2024 by seed alone; the average is steady)
  const useInd = !!SIC, useSI = useInd && ctx.si && ctx.si.length > 1000 && ctx.asOf && rows.every(r => r.v > 0);
  let rr = useInd ? withIndustry(rows) : rows, mUp = model('up5'), mBig = model('big5'), key = 'x';
  if (useSI) { rr = siFeatures(rr.map(r => ({ ...r, x: r.x2 })), ctx.si, ctx.asOf); mUp = model('up5x'); mBig = model('big5x');
    // 2026-12-02: + years since listing (tools/final5xa.py). 10-seed worst year 85.6% / +18.2 vs 84.6% / +15.4.
    // 2026-12-03: 15-seed average (tools/final5xb.py), same inputs: steadier; worst year across seed/noise checks 85.5% / +15.5 vs 83.7% / +13.4.
    if (LISTD) { const t = Date.parse(ctx.asOf); rr = rr.map(r => ({ ...r, x: r.x.concat([LISTD[r.s] ? f32((t - Date.parse(LISTD[r.s])) / 86400e3 / 365) : NaNv]) })); mUp = model('up5xb'); mBig = model('big5xb'); } }
  else if (useInd) { mUp = model('up5s'); mBig = model('big5s'); key = 'x2'; }
  const sc = rr.map(r => ({ ...r, up: predict(r[key], mUp), big: predict(r[key], mBig), reg: 0 }));
  const cand = [...new Set(['up', 'big'].flatMap(k => [...sc].sort((a, b) => b[k] - a[k]).slice(0, 40)))];
  const ru = pctRank(cand.map(c => c.up)), rb = pctRank(cand.map(c => c.big)); cand.forEach((c, i) => { c.combo = ru[i] + VERS.P.bigW * rb[i]; });
  // Owner 2026-12-18 ("this stock is done for and needs to not be on the list"): stocks on hold, on the ban list (ELIS_SWING20_BAN) or read
  // as bad news in the last 7 days are removed from the ranking itself, so they never show as the pick
  const BAN = new Set([...ASIDE, ...(process.env.ELIS_SWING20_BAN ?? '').split(',').map(x => x.trim()).filter(Boolean)]);
  const ok = cand.filter(c => c.up >= VERS.P.minUp && c.vol20 >= 0.02 && c.range >= 0.015 && !BAN.has(c.s) && !NR.badNow(c.s)).sort((a, b) => b.combo - a.combo);
  // 2026-12-04 big-move targets (tools/research_big15.py + bigtest.py, confirmed on seeds 16-30): keep the pick, but if the
  // big-move models are confident, aim higher: P(touch +15% in 20d) >= .75 -> 15% target; else P(touch +10% in 10d) >= .75 -> 10% target, 10-day hold.
  if (mUp.target && /15 seeds/.test(mUp.target)) for (const c of ok.slice(0, 10)) { try { c.t15 = predict(c[key], model('t15_20')); c.t10 = predict(c[key], model('t10_10')); } catch { } }
  const strip = r => r && { s: r.s, p: Math.round(r.up * 1000) / 1000, big: Math.round(r.big * 1000) / 1000, reg: Math.round(r.reg * 1000) / 1000, combo: Math.round(r.combo * 1000) / 1000, c: r.c, vol20: Math.round(r.vol20 * 10000) / 10000, ...(r.t15 != null ? { t15: Math.round(r.t15 * 1000) / 1000, t10: Math.round(r.t10 * 1000) / 1000 } : {}) };
  return { P: ok.slice(0, VERS.P.K).map(strip), top: ok.slice(0, 10).map(strip), scored: rows.length, model: mUp.target };
}

// ---------- rolling history pack (binary; last KEEP rows per stock + event state before them) ----------
// Python's history starts in 2022: the deepest feature needs 252 earlier rows and events carry forward, so the server keeps a
// rolling pack instead of re-reading years of data. Row = 13 float32: di,o,h,l,c,v,npre,nin,npost,npos,nneg,evf,evr.
const KEEP = 262, W = 13, ACTIVE = () => Number(process.env.ELIS_SWING20_ACTIVE || 5000);
export const PACK_TYPES = new Proxy({}, { get: () => 'CS' });
export function emptyPack() { return { dates: [], stocks: new Map(), seeds: {} }; }
function selectDay(d, types) {
  return Object.entries(d.b).filter(([s]) => types[s] === 'CS').sort((a, b) => b[1][3] * b[1][4] - a[1][3] * a[1][4]).slice(0, LOAD);
}
// append one raw Massive day ({d, b, n}) to the pack, exactly as tools/daily.py would see it
export function rollPack(pack, day, types) {
  const di = pack.dates.length; pack.dates.push(day.d);
  for (const [s, v] of selectDay(day, types)) {
    const old = pack.stocks.get(s) || new Float32Array(0), n = old.length / W, nn = (day.n || {})[s] || [0, 0, 0, 0, 0];
    const o = f32(v[0]), c = f32(v[3]), vol = f32(v[4]);
    let ev = 0, evr = NaNv;
    if (n >= 20) { const pc = old[(n - 1) * W + 4]; let sv = 0; for (let k = n - 20; k < n; k++) sv += old[k * W + 5]; const vratio = vol / (sv / 20), gap = o / pc - 1;
      if (vratio > 3 && Math.abs(gap) > 0.04) { ev = 1; evr = c / o - 1 + gap; } }
    let keepFrom = Math.max(0, n + 1 - KEEP);
    for (let k = 0; k < keepFrom; k++) { const sd = pack.seeds[s]; if (old[k * W + 11] === 1) pack.seeds[s] = [old[k * W + 12], 0]; else if (sd) sd[1]++; }
    const out = new Float32Array((n - keepFrom + 1) * W); out.set(old.subarray(keepFrom * W)); out.set([di, o, f32(v[1]), f32(v[2]), c, vol, nn[0], nn[1], nn[2], nn[3], nn[4], ev, evr], (n - keepFrom) * W);
    pack.stocks.set(s, out);
  }
  // forget stocks gone for ACTIVE trading days, then drop dates no row uses
  for (const [s, a] of pack.stocks) if (a[a.length - W] < di - ACTIVE()) { pack.stocks.delete(s); delete pack.seeds[s]; }
  const used = new Set(); for (const a of pack.stocks.values()) for (let k = 0; k < a.length; k += W) used.add(a[k]);
  if (used.size < pack.dates.length) { const keep = [...used].sort((x, y) => x - y), re = new Map(keep.map((x, i) => [x, i]));
    pack.dates = keep.map(x => pack.dates[x]); for (const a of pack.stocks.values()) for (let k = 0; k < a.length; k += W) a[k] = re.get(a[k]); }
  return pack;
}
// today's candidates straight from the pack's typed arrays (low memory; same math as featuresLastDay / tools/daily.py)
export function featuresFromPack(pack) {
  const F = model().features, last = pack.dates.length - 1, dow = (new Date(pack.dates[last] + 'T12:00:00Z').getUTCDay() + 6) % 7, X = [], syms = [], vols = [];
  for (const [s, a] of pack.stocks) {
    const n = a.length / W; if (a[(n - 1) * W] !== last) continue;
    const g = (k, j) => a[k * W + j], i = n - 1, c = k => g(k, 4), pc = i ? c(i - 1) : NaNv;
    const ret = k => (i >= k ? c(i) / c(i - k) - 1 : NaNv), gap = g(i, 1) / pc - 1;
    let vol20 = NaNv; if (i >= 20) { const p = []; for (let k = i - 19; k <= i; k++) p.push(c(k) / c(k - 1) - 1); const m = p.reduce((x, y) => x + y, 0) / 20; vol20 = Math.sqrt(p.reduce((x, y) => x + (y - m) ** 2, 0) / 19); }
    let vratio = NaNv; if (i >= 20) { let sv = 0; for (let k = i - 20; k < i; k++) sv += g(k, 5); vratio = g(i, 5) / (sv / 20); }
    const win = (j, w, minP, fn) => { const from = Math.max(0, i - w + 1); if (i - from + 1 < minP) return NaNv; let r = fn === 'max' ? -Infinity : fn === 'min' ? Infinity : 0; for (let k = from; k <= i; k++) { const v = g(k, j); r = fn === 'max' ? Math.max(r, v) : fn === 'min' ? Math.min(r, v) : r + v; } return fn === 'avg' ? r / (i - from + 1) : r; };
    const sd = pack.seeds[s]; let lastEv = sd ? sd[0] : NaNv, since = sd ? sd[1] : NaNv;
    for (let k = 0; k <= i; k++) { if (g(k, 11) === 1) { lastEv = g(k, 12); since = 0; } else if (!Number.isNaN(since)) since++; }
    const sum5 = j => (i >= 4 ? [0, 1, 2, 3, 4].reduce((t, d) => t + g(i - d, j), 0) : NaNv), rng = g(i, 2) - g(i, 3);
    const x = {
      ret1: ret(1), ret5: ret(5), ret20: ret(20), ret60: ret(60), mom12_1: i >= 252 ? c(i - 21) / c(i - 252) - 1 : NaNv, gap,
      intraday: c(i) / g(i, 1) - 1, clv: rng === 0 ? NaNv : (c(i) - g(i, 3)) / rng, range: rng / c(i), vol20, vratio, dv: Math.log1p(f32(c(i) * g(i, 5))),
      hi52: c(i) / win(2, 252, 120, 'max'), lo52: c(i) / win(3, 252, 120, 'min'), ma50: i >= 49 ? c(i) / win(4, 50, 50, 'avg') : NaNv, ma200: c(i) / win(4, 200, 150, 'avg'),
      news_day: g(i, 6) + g(i, 7), news_post: g(i, 8), news_tone: g(i, 9) - g(i, 10),
      news5: i >= 4 ? sum5(6) + sum5(7) : NaNv, tone5: i >= 4 ? sum5(9) - sum5(10) : NaNv,
      event_today: Number.isNaN(gap) ? NaNv : g(i, 11) === 1 ? Math.sign(gap) : 0, last_event_move: lastEv, days_since_event: Number.isNaN(lastEv) ? NaNv : since, dow,
    };
    X.push(x); syms.push(s); vols.push(g(i, 5));
  }
  const mk = {}; for (const k of ['ret1', 'ret5', 'ret20']) { const v = X.map(x => x[k]); mk['mkt_' + k] = mean(v); mk['rk_' + k] = pctRank(v); }
  const breadth = X.filter(x => x.ma50 > 1).length / X.length, rkV = pctRank(X.map(x => x.vratio)), rkN = pctRank(X.map(x => x.news_day)), vRank = rankDesc(vols);
  const out = [];
  X.forEach((x, i) => {
    Object.assign(x, { mkt_ret1: mk.mkt_ret1, rk_ret1: mk.rk_ret1[i], mkt_ret5: mk.mkt_ret5, rk_ret5: mk.rk_ret5[i], mkt_ret20: mk.mkt_ret20, rk_ret20: mk.rk_ret20[i], breadth50: breadth, rk_vratio: rkV[i], rk_news: rkN[i] });
    if (Number.isNaN(x.ret20) || !(f32(x.vol20) >= f32(0.012)) || vRank[i] > TOPN) return;
    const a = pack.stocks.get(syms[i]);
    out.push({ s: syms[i], c: a[a.length - W + 4], vol20: x.vol20, range: x.range, x: F.map(k => (x[k] === undefined || x[k] === null ? NaNv : f32(x[k]))) });
  });
  return out;
}
export function encodePack(pack) {
  const syms = [...pack.stocks.keys()], hdr = Buffer.from(JSON.stringify({ v: 2, dates: pack.dates, syms: syms.map(s => [s, pack.stocks.get(s).length / W]), seeds: pack.seeds }));
  const total = syms.reduce((t, s) => t + pack.stocks.get(s).length, 0), body = new Float32Array(total); let off = 0;
  for (const s of syms) { body.set(pack.stocks.get(s), off); off += pack.stocks.get(s).length; }
  const len = Buffer.alloc(4); len.writeUInt32LE(hdr.length); return Buffer.concat([len, hdr, Buffer.from(body.buffer)]);
}
export function decodePack(buf) {
  const hl = buf.readUInt32LE(0), h = JSON.parse(buf.subarray(4, 4 + hl).toString()), body = new Float32Array(buf.buffer.slice(buf.byteOffset + 4 + hl, buf.byteOffset + buf.length));
  const stocks = new Map(); let off = 0; for (const [s, n] of h.syms) { stocks.set(s, body.slice(off, off + n * W)); off += n * W; }
  return { dates: h.dates, stocks, seeds: h.seeds };
}


// ---------- SHADOW: the short-interest version, picked and scored daily, no orders (Owner 2026-11-30) ----------
// Study (tools/research_si.py): 2024 84.3% / +19%, 2025 84.6% / +29%, but 2026 (held out) 79.7% / +5% vs the live rule's 82.3% / +17%.
// Logged side by side with the live rule (both scored the same way from daily bars) until live results settle which is better.
const DAY = 86400e3;
export function siFeatures(rows, si, asOf) {
  // si: [[sym, settlement, short_interest, avg_daily_volume, days_to_cover], ...]; a report counts 12 days after settlement
  const by = new Map(); for (const r of si) (by.get(r[0]) || by.set(r[0], []).get(r[0])).push(r);
  const t = Date.parse(asOf), out = new Map();
  for (const [s, a] of by) {
    const u = [...new Map(a.map(r => [r[1], r])).values()].sort((x, y) => (x[1] < y[1] ? -1 : 1)), clip = v => (Number.isNaN(v) ? NaNv : Math.max(-1, Math.min(5, v)));
    let k = -1; for (let i = 0; i < u.length; i++) if (Date.parse(u[i][1]) + 12 * DAY <= t) k = i;
    if (k < 0) continue; const r = u[k];
    out.set(s, { dtc: r[4], chg: k >= 1 ? clip(r[2] / u[k - 1][2] - 1) : NaNv, chg3: k >= 3 ? clip(r[2] / u[k - 3][2] - 1) : NaNv, si: r[2], age: Math.round((t - (Date.parse(r[1]) + 12 * DAY)) / DAY) });
  }
  const X = rows.map(r => { const v = out.get(r.s); return v ? [v.dtc, v.chg, v.chg3, v.si / r.v, v.age] : [NaNv, NaNv, NaNv, NaNv, NaNv]; });
  const rk = pctRank(X.map(x => x[0]));
  return rows.map((r, i) => ({ ...r, x: r.x.concat([...X[i], rk[i]].map(v => (v == null ? NaNv : f32(v)))) }));
}
export function pickSI(rows) {
  const sc = rows.map(r => ({ ...r, up: predict(r.x, model('up_si')), big: predict(r.x, model('big_si')) }));
  const cand = [...new Set(['up', 'big'].flatMap(k => [...sc].sort((a, b) => b[k] - a[k]).slice(0, 40)))];
  const ru = pctRank(cand.map(c => c.up)), rb = pctRank(cand.map(c => c.big)); cand.forEach((c, i) => { c.combo = ru[i] + rb[i]; });
  const ok = cand.filter(c => c.up >= VERS.P.minUp && c.vol20 >= 0.02 && c.range >= 0.015).sort((a, b) => b.combo - a.combo);
  return ok.slice(0, 1).map(r => ({ s: r.s, p: Math.round(r.up * 1000) / 1000, big: Math.round(r.big * 1000) / 1000, c: r.c, vol20: Math.round(r.vol20 * 10000) / 10000 }));
}
async function siRecent(asOf) {
  // one query per settlement date (FINRA: the 15th and the last business day of each month); a single bulk query skipped rows
  const from = Date.parse(asOf) - 220 * DAY, dates = [];
  for (let t = from; t <= Date.parse(asOf); t += DAY) { const d = new Date(t); if (d.getUTCDay() % 6) dates.push(d.toISOString().slice(0, 10)); }
  const out = [], seen = new Set();
  // find which weekdays are settlement dates by probing mid-month and month-end windows
  const want = dates.filter(d => { const day = +d.slice(8); return (day >= 12 && day <= 16) || day >= 25 || day <= 2; });
  for (let i = 0; i < want.length; i += 6) {
    await Promise.all(want.slice(i, i + 6).map(async d => {
      let url = `/stocks/v1/short-interest?settlement_date=${d}&limit=50000`, pages = 0;
      while (url && pages++ < 10) { const j = await DB.get(url); if (!j || j.refused) break; for (const b of j.results || []) { const k = b.ticker + '|' + b.settlement_date; if (!seen.has(k)) { seen.add(k); out.push([b.ticker, b.settlement_date, b.short_interest, b.avg_daily_volume, b.days_to_cover]); } } url = j.next_url || ''; }
    }));
  }
  return out;
}
// score open shadow picks from the pack's daily bars (entry next open, +tp / -stop / 20 rows, same as the study)
export function scoreShadow(S, pack) {
  for (const z of S.shadow || []) {
    if (z.status === 'closed') continue;
    const a = pack.stocks.get(z.s); if (!a) continue;
    const rows = []; for (let k = 0; k < a.length; k += W) { const d = pack.dates[a[k]]; if (d > z.signal) rows.push([d, a[k + 1], a[k + 2], a[k + 3], a[k + 4]]); }
    if (!rows.length) continue;
    const ent = rows[0][1], tp = ent * (1 + (z.tpPct || VERS.P.tp)), sl = ent * (1 - VERS.P.stop); z.entry = ent; z.entryDay = rows[0][0];
    for (let k = 0; k < Math.min(rows.length, 20); k++) { const [d, o, h, l, c] = rows[k]; let ex = null;
      if (k && o <= sl) ex = o; else if (k && o >= tp) ex = o; else if (l <= sl) ex = sl; else if (h >= tp) ex = tp; else if (k === 19) ex = c;
      if (ex != null) { z.status = 'closed'; z.exit = ex; z.exitDay = d; z.ret = Math.round((ex / ent - 1 - 0.002) * 10000) / 100; break; }
      z.last = c; z.status = 'open'; }
  }
}
export function shadowBoard(S = load()) {
  const out = {};
  for (const v of ['P', 'SI']) { const z = (S.shadow || []).filter(x => x.v === v), c = z.filter(x => x.status === 'closed'), r = c.filter(x => x.ret > 0).length;
    out[v] = { picks: z.length, closed: c.length, right: r, rightPct: c.length ? Math.round(r / c.length * 1000) / 10 : null, avgRet: c.length ? Math.round(c.reduce((a, x) => a + x.ret, 0) / c.length * 100) / 100 : null, recent: z.slice(-5).map(x => `${x.signal} ${x.s} ${x.status}${x.ret != null ? ' ' + x.ret + '%' : ''}`) }; }
  return out;
}

// ---------- data ----------
let typesCache = { at: 0, v: null };
async function types() {
  if (typesCache.v && Date.now() - typesCache.at < 7 * 86400e3) return typesCache.v;
  const t = await DB.tickerTypes(() => {}); if (Object.keys(t).length > 1000) typesCache = { at: Date.now(), v: t }; return typesCache.v || t;
}
// trading days up to and including `upto` (newest last), from the broker calendar
async function tradingDays(upto, n) {
  const start = new Date(Date.parse(upto) - Math.ceil(n * 1.5 + 20) * 86400e3).toISOString().slice(0, 10);
  const cal = await E.api(E.BASE, `/v2/calendar?start=${start}&end=${upto}`);
  return cal.map(x => x.date).slice(-n);
}
async function nextTradingDays(after, n) {
  const end = new Date(Date.parse(after) + Math.ceil(n * 1.6 + 10) * 86400e3).toISOString().slice(0, 10);
  const cal = await E.api(E.BASE, `/v2/calendar?start=${after}&end=${end}`);
  return cal.map(x => x.date).filter(d => d > after).slice(0, n);
}
// the pack lives on the elis-reports branch (elis/swing20/pack.partK + pack.json); memory copy between mornings
const GH_REPO = () => process.env.GITHUB_REPO || 'Elliot-H/Jarvis-2.0';
async function ghRaw(p) {
  const r = await fetch(`https://api.github.com/repos/${GH_REPO()}/contents/${p}?ref=elis-reports`, { headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github.raw' }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`github ${r.status} ${p}`); return Buffer.from(await r.arrayBuffer());
}
let PACK = null;
async function loadPack() {
  if (PACK) return PACK;
  const m = JSON.parse((await ghRaw('elis/swing20/pack.json')).toString()), parts = [];
  for (let i = 0; i < m.parts; i++) parts.push(await ghRaw(`elis/swing20/${m.prefix}.part${i}`));
  PACK = decodePack(zlib.gunzipSync(Buffer.concat(parts))); return PACK;
}
async function savePack(pack) {
  const buf = zlib.gzipSync(encodePack(pack)), parts = Math.ceil(buf.length / 900000), prefix = `pack-${pack.dates.at(-1)}`;
  for (let i = 0; i < parts; i++) { const r = await L.publish(`elis/swing20/${prefix}.part${i}`, buf.subarray(i * 900000, (i + 1) * 900000)); if (r !== 'ok') throw new Error(`pack part ${i}: ${r}`); }
  const r = await L.publish('elis/swing20/pack.json', JSON.stringify({ prefix, parts, asOf: pack.dates.at(-1), stocks: pack.stocks.size, at: new Date().toISOString() })); if (r !== 'ok') throw new Error('pack manifest: ' + r);
}
export async function build(signalDay, { log = () => {} } = {}) {
  const pack = await loadPack(), have = pack.dates.at(-1);
  if (have > signalDay) throw new Error(`pack is ahead of ${signalDay}`);
  let added = 0;
  if (have < signalDay) {
    const cal = await E.api(E.BASE, `/v2/calendar?start=${have}&end=${signalDay}`), todo = cal.map(x => x.date).filter(d => d > have && d <= signalDay), T = await types();
    for (const d of todo) { const b = await DB.barsDay(d); if (!b || b.refused) throw new Error(`Massive bars ${d}: ${b?.refused ? 'refused' : 'failed'}`); if (!Object.keys(b).length) throw new Error(`Massive has no bars for ${d} yet`);
      rollPack(pack, { d, b, n: await DB.newsDay(d) }, T); added++; }
  }
  if (!SIC || Date.now() - (SIC_AT || 0) > 7 * DAY) { try { SIC = JSON.parse((await ghRaw('elis/swing20/sic2.json')).toString()); SIC_AT = Date.now(); LISTD = JSON.parse((await ghRaw('elis/swing20/listdates.json')).toString()); } catch (e) { log('swing20 industry codes: ' + e.message); } }
  const rows = featuresFromPack(pack); log(`swing20 ${signalDay}: pack +${added} day(s), ${pack.stocks.size} stocks, ${rows.length} candidates`);
  let shadow = null;
  try { const si = await siRecent(signalDay); const last = pack.dates.length - 1, vols = new Map(); for (const [s2, a] of pack.stocks) if (a[a.length - W] === last) vols.set(s2, a[a.length - W + 5]);
    shadow = { si: pickSI(siFeatures(rows.map(r => ({ ...r, v: vols.get(r.s) })), si, signalDay)), siRows: si.length, siData: si, vols }; } catch (e) { shadow = { error: e.message }; }
  if (shadow?.vols) for (const r of rows) r.v = shadow.vols.get(r.s);
  if (added) savePack(pack).catch(e => E.noteOut('swing20 pack save: ' + e.message));
  const si = shadow?.siData; if (shadow) { delete shadow.siData; delete shadow.vols; }
  return { rows, days: pack.dates.length, shadow, pack, si, asOf: signalDay };
}

// ---------- state + trading ----------
function load() { try { return JSON.parse(fs.readFileSync(SF, 'utf8')); } catch { return { picks: {}, lots: [] }; } }
function save(s) { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(SF + '.tmp', JSON.stringify(s)); fs.renameSync(SF + '.tmp', SF); } catch (e) { E.noteOut('swing20 save failed: ' + e.message); } }
export const state = () => load();
// Owner 2026-11-29: Elis is shown and sized as his own $3,000 portfolio (not the whole paper account).
export const BOOK_START = Number(process.env.ELIS_BOOK_START || 3000);
const PX = {};
async function lastPrice(sym) { try { const j = await E.api(E.DATA, `/v2/stocks/${sym}/trades/latest?feed=iex`); const p = +j?.trade?.p; if (p > 0) PX[sym] = p; } catch {} return PX[sym]; }
export function book(S = load()) {
  const closed = S.lots.filter(l => l.status === 'closed'), open = S.lots.filter(l => l.status === 'open' || l.status === 'pending');
  const realized = closed.reduce((a, l) => a + (l.pnl || 0), 0), tied = open.reduce((a, l) => a + l.qty * (l.fill || l.refPx || 0), 0);
  const unreal = open.filter(l => l.status === 'open').reduce((a, l) => a + l.qty * ((PX[l.sym] || l.fill) - l.fill), 0);
  const equity = BOOK_START + realized + unreal, cash = BOOK_START + realized - tied, right = closed.filter(l => l.pnl > 0).length;
  return { start: BOOK_START, startDay: S.bookStart || null, equity: Math.round(equity * 100) / 100, cash: Math.round(cash * 100) / 100, realized: Math.round(realized * 100) / 100, unrealized: Math.round(unreal * 100) / 100,
    closed: closed.length, right, rightPct: closed.length ? Math.round(right / closed.length * 1000) / 10 : null, open: open.map(l => ({ sym: l.sym, qty: l.qty, fill: l.fill || null, px: PX[l.sym] || null, tp: l.tpPx || null, stop: l.stopPx || null, exitDay: l.exitDay })) };
}
const cid = (v, day, sym, what) => `elisd-${v}-${day.replace(/-/g, '')}-${sym}${what ? '-' + what : ''}`.slice(0, 48);

export async function enter(S, date, v, pk) {
  if (!pk) return;
  if (S.lots.some(l => l.v === v && l.entryDay === date && l.sym === pk.s)) return;
  const a = await E.api(E.BASE, '/v2/account'), bp = +a.buying_power, B = book(S);
  let qty = Math.floor(Math.min(B.equity / VERS[v].slots, B.cash, bp * 0.9) / pk.c);
  // small book (Owner's $3,000): a pick priced above the 1/20 slot still gets 1 share if that is at most 15% of the book
  if (qty < 1 && pk.c <= Math.min(B.cash, 0.15 * B.equity, bp * 0.9)) qty = 1;
  const lot = { v, sym: pk.s, p: pk.p, signal: pk.signal, entryDay: date, qty, refPx: pk.c, tpPct: bigRule(pk)?.tp || tpFor(v, pk.vol20), hold: bigRule(pk)?.hold || HOLD, status: 'skipped', why: '' };
  if (qty < 1) { lot.why = `size under 1 share (book cash $${B.cash})`; S.lots.push(lot); return; }
  try { const pos = await E.api(E.BASE, `/v2/positions/${pk.s}`); if (pos && !S.lots.some(l => l.sym === pk.s && l.status === 'open')) { lot.why = 'held by another strategy'; S.lots.push(lot); return; } } catch (e) { if (e.status !== 404) throw e; }
  const exits = await nextTradingDays(pk.signal, lot.hold); lot.exitDay = exits.at(-1);
  const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: pk.s, qty: String(qty), side: 'buy', type: 'market', time_in_force: 'day', client_order_id: cid(v, date, pk.s, 'buy') }) });
  Object.assign(lot, { status: 'pending', entryId: o.id }); S.lots.push(lot);
  await E.tellOut(`swing20 BUY ${pk.s}`, `${qty} sh at the open (up ${Math.round(pk.p * 100)}%, big-move ${Math.round(pk.big * 100)}%). Sell at +${(lot.tpPct * 100).toFixed(1)}%${bigRule(pk) ? ' (big-move target)' : ''} or stop -${VERS[v].stop * 100}%, else ${lot.exitDay} close.`);
}
export async function manage(S, date, nowMin, closingSoon) {
  for (const l of S.lots) {
    try {
      if (l.status === 'pending') {
        const o = await E.api(E.BASE, `/v2/orders/${l.entryId}`);
        if (o.status === 'filled') {
          l.fill = +o.filled_avg_price; l.qty = +o.filled_qty; l.status = 'open';
          l.stopPx = +(l.fill * (1 - VERS[l.v].stop)).toFixed(2); l.tpPx = +(l.fill * (1 + (l.tpPct || VERS[l.v].tp))).toFixed(2);
          if (l.tpPx) {
            try { const oc = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: l.sym, qty: String(l.qty), side: 'sell', type: 'limit', time_in_force: 'gtc', order_class: 'oco', take_profit: { limit_price: l.tpPx.toFixed(2) }, stop_loss: { stop_price: l.stopPx.toFixed(2) }, client_order_id: cid(l.v, l.entryDay, l.sym, 'oco') }) }); l.ocoId = oc.id; }
            catch (e) { E.noteOut(`swing20 ${l.sym}: OCO refused (${e.message}), plain stop instead`); }
          }
          if (!l.ocoId) { const st = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: l.sym, qty: String(l.qty), side: 'sell', type: 'stop', stop_price: l.stopPx.toFixed(2), time_in_force: 'gtc', client_order_id: cid(l.v, l.entryDay, l.sym, 'stop') }) }); l.stopId = st.id; }
        } else if (['canceled', 'expired', 'rejected'].includes(o.status)) { l.status = 'skipped'; l.why = 'entry ' + o.status; }
      } else if (l.status === 'open' && ASIDE.has(l.sym) && l.fill) {
        if (!l.aside) {
          if (l.ocoId) { const oc = await E.api(E.BASE, `/v2/orders/${l.ocoId}?nested=true`).catch(() => null);
            for (const x of oc ? [oc, ...(oc.legs || [])] : []) await E.api(E.BASE, `/v2/orders/${x.id}`, { method: 'DELETE' }).catch(() => {}); }
          if (l.stopId) await E.api(E.BASE, `/v2/orders/${l.stopId}`, { method: 'DELETE' }).catch(() => {});
          l.ocoId = null; l.stopId = null; l.aside = date; l.exitDay = 'on hold'; l.stopPx = null;
          await E.tellOut(`swing20 ON HOLD ${l.sym}`, `${l.sym} lot bought at $${l.fill}: stop and day limit removed, sells only at its target $${l.tpPx}.`);
        }
        if (l.asideId) { const o = await E.api(E.BASE, `/v2/orders/${l.asideId}`);
          if (o.status === 'filled') { l.exitPx = +o.filled_avg_price; l.status = 'closed'; l.why = `take profit +${((l.exitPx / l.fill - 1) * 100).toFixed(1)}% (after hold)`; l.pnl = Math.round((l.exitPx - l.fill) * l.qty * 100) / 100; l.closedDay = date;
            await E.tellOut(`swing20 SOLD ${l.sym}`, `${l.why}: +$${l.pnl}.`); }
          else if (['canceled', 'expired', 'rejected'].includes(o.status)) l.asideId = null; }
        if (!l.asideId && l.status === 'open') { const o = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: l.sym, qty: String(l.qty), side: 'sell', type: 'limit', limit_price: l.tpPx.toFixed(2), time_in_force: 'gtc', client_order_id: cid(l.v, l.entryDay, l.sym, 'hold' + Date.now().toString(36).slice(-4)) }) }); l.asideId = o.id; }
      } else if (l.status === 'open') {
        if (l.ocoId && !l.exitId) {
          const oc = await E.api(E.BASE, `/v2/orders/${l.ocoId}?nested=true`), hit = [oc, ...(oc.legs || [])].find(x => x.status === 'filled');
          if (hit) { l.exitPx = +hit.filled_avg_price; l.status = 'closed'; l.why = hit.id === oc.id ? `take profit +${((l.tpPct || VERS[l.v].tp) * 100).toFixed(1)}%` : `stop -${VERS[l.v].stop * 100}%`; }
          else if ([oc, ...(oc.legs || [])].every(x => ['canceled', 'expired', 'rejected'].includes(x.status))) { l.ocoId = null; const ns = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: l.sym, qty: String(l.qty), side: 'sell', type: 'stop', stop_price: l.stopPx.toFixed(2), time_in_force: 'gtc', client_order_id: cid(l.v, l.entryDay, l.sym, 'stop' + Date.now().toString(36).slice(-4)) }) }); l.stopId = ns.id; }
          else if (date > l.exitDay || (date === l.exitDay && (nowMin >= 15 * 60 + 50 || closingSoon)) || (NR.exitWhy(l.sym) && (l.newsWhy = NR.exitWhy(l.sym)))) {
            for (const x of [oc, ...(oc.legs || [])]) await E.api(E.BASE, `/v2/orders/${x.id}`, { method: 'DELETE' }).catch(() => {});
            const x = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: l.sym, qty: String(l.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(l.v, l.entryDay, l.sym, 'exit') }) }); l.exitId = x.id;
          }
          if (l.status === 'closed') { l.pnl = Math.round((l.exitPx - l.fill) * l.qty * 100) / 100; l.closedDay = date; await E.tellOut(`swing20 SOLD ${l.sym}`, `${l.why}: ${l.pnl >= 0 ? '+' : ''}$${l.pnl} (${(((l.exitPx / l.fill) - 1) * 100).toFixed(1)}%).`); }
          continue;
        }
        const st = l.stopId ? await E.api(E.BASE, `/v2/orders/${l.stopId}`) : null;
        if (st && st.status === 'filled') { l.exitPx = +st.filled_avg_price; l.status = 'closed'; l.why = `stop -${VERS[l.v].stop * 100}%`; }
        else if (st && ['canceled', 'expired', 'rejected'].includes(st.status) && !l.exitId) {
          const ns = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: l.sym, qty: String(l.qty), side: 'sell', type: 'stop', stop_price: l.stopPx.toFixed(2), time_in_force: 'gtc', client_order_id: cid(l.v, l.entryDay, l.sym, 'stop' + Date.now().toString(36).slice(-4)) }) }); l.stopId = ns.id;
        } else if ((date > l.exitDay || (date === l.exitDay && (nowMin >= 15 * 60 + 50 || closingSoon))) && !l.exitId) {
          if (l.stopId) await E.api(E.BASE, `/v2/orders/${l.stopId}`, { method: 'DELETE' }).catch(() => {});
          const x = await E.api(E.BASE, '/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: l.sym, qty: String(l.qty), side: 'sell', type: 'market', time_in_force: 'day', client_order_id: cid(l.v, l.entryDay, l.sym, 'exit') }) }); l.exitId = x.id;
        } else if (l.exitId) {
          const x = await E.api(E.BASE, `/v2/orders/${l.exitId}`); if (x.status === 'filled') { l.exitPx = +x.filled_avg_price; l.status = 'closed'; l.why = l.newsWhy ? `bad news: ${l.newsWhy}` : '20-day exit'; }
        }
        if (l.status === 'closed') { l.pnl = Math.round((l.exitPx - l.fill) * l.qty * 100) / 100; l.closedDay = date; await E.tellOut(`swing20 SOLD ${l.sym}`, `${l.why}: ${l.pnl >= 0 ? '+' : ''}$${l.pnl} (${(((l.exitPx / l.fill) - 1) * 100).toFixed(1)}%).`); }
      }
    } catch (e) { E.noteOut(`swing20 ${l.sym}: ${e.message}`); }
  }
}
export function scoreboard(S = load()) {
  const out = {};
  for (const v of Object.keys(VERS)) { const c = S.lots.filter(l => l.v === v && l.status === 'closed'); out[v] = { open: S.lots.filter(l => l.v === v && l.status === 'open').map(l => l.sym), closed: c.length, right: c.filter(l => l.pnl > 0).length, rightPct: c.length ? Math.round(c.filter(l => l.pnl > 0).length / c.length * 1000) / 10 : null, pnl: Math.round(c.reduce((a, l) => a + (l.pnl || 0), 0) * 100) / 100 }; }
  return out;
}
async function sendHud(S) {
  try {
    for (const l of S.lots) if (l.status === 'open') await lastPrice(l.sym);
    const B = book(S), date = E.et().date; S.bookStart ||= date; S.daily ||= {}; S.daily[date] = B.equity;
    const days = Object.keys(S.daily).sort(), prev = days.filter(d => d < date).at(-1), today = B.equity - (prev ? S.daily[prev] : BOOK_START);
    const msg = { type: 'elis', mode: E.mode(), book: true, start: BOOK_START, equity: B.equity, today: Math.round(today * 100) / 100, lifetime: Math.round((B.equity - BOOK_START) * 100) / 100,
      right: B.right, closed: B.closed, rightPct: B.rightPct, open: B.open.map(o => o.sym), cash: B.cash, rule: `+daily swing (2-12%) / -${VERS.P.stop * 100}% / 20d`,
      series: days.map(d => ({ d, cum: Math.round((S.daily[d] - BOOK_START) * 100) / 100 })), m2: (() => { try { return M2.hudInfo(); } catch { return null; } })(),
      ps: await import('./elis-rocket.js').then(m => m.hudInfo()).catch(() => null) };
    lastMsg = msg; E.hudSend(msg);
  } catch (e) { E.noteOut('swing20 hud: ' + e.message); }
}
let lastMsg = null;
export const lastHud = () => lastMsg;
// status snapshot on the elis-reports branch every 30 minutes (Claude's checks read it with git)
let lastPub = Date.now() - 28 * 60e3;   // first write ~2 min after start, once the startup test pick is ready
async function publishStatus(S) {
  if (Date.now() - lastPub < 30 * 60e3) return; lastPub = Date.now(); const DBS = DB.fullStatus;
  try { const P = S.picks || {}, days = Object.keys(P).sort().slice(-3);
    const res = await L.publish('elis/swing20/status.json', JSON.stringify({ at: new Date().toISOString(), book: book(S), lots: S.lots.slice(-25), picks: Object.fromEntries(days.map(d => [d, P[d]])), shadow: shadowBoard(S), status, rules: VERS, busy, busySince, dataJob: DBS, brake: { peak: S.peak, pauseLeft: S.pauseLeft } }, null, 1)); status.lastPublish = `${new Date().toISOString()} ${res}`; if (res !== 'ok') { lastPub = 0; E.noteOut('swing20 status publish: ' + res); } } catch (e) { status.lastPublish = 'error ' + e.message; lastPub = 0; E.noteOut('swing20 status publish: ' + e.message); }
}
let busy = false, timer = null;
let busySince = 0;
async function tick() {
  // watchdog: a hung broker/data call must never freeze Elis for the day
  if (busy && Date.now() - busySince > 10 * 60e3) { E.noteOut('swing20 watchdog: tick stuck for 10 min, resetting'); busy = false; }
  if (busy) return; busy = true; busySince = Date.now();
  try {
    const c = await E.api(E.BASE, '/v2/clock'), now = E.et(), date = now.date; status.lastTick = new Date().toISOString();
    const opensToday = c.is_open || E.et(Date.parse(c.next_open)).date === date;
    const S = load();
    await sendHud(S); save(S); void publishStatus(S);
    if (!opensToday) return;
    // morning: build today's picks from the previous trading day's close (all news through midnight is in by then)
    if (!S.picks[date] && !status.building && now.min >= 7 * 60 && now.min < 9 * 60 + 25) {
      status.building = true;
      try { const prev = (await tradingDays(new Date(Date.parse(date) - 86400e3).toISOString().slice(0, 10), 1))[0];
        const { rows, days, shadow, pack, si, asOf } = await build(prev, { log: m => E.noteOut(m) }); const pk = pick(rows, { si, asOf });
        S.shadow ||= []; for (const [v, list] of [['P', pk.P], ['SI', shadow?.si || []]]) for (const x of list) if (!S.shadow.some(z => z.v === v && z.signal === prev)) S.shadow.push({ v, signal: prev, s: x.s, p: x.p, tpPct: tpFor('P', x.vol20), status: 'waiting' });
        scoreShadow(S, pack); if (shadow?.error) E.noteOut('swing20 shadow: ' + shadow.error);
        // NEWS IN THE RANKING (Owner 2026-12-18): before the list is final, the news reader reads every top-10 candidate's headlines
        // (AI judge, wide keyword backup); bad-news stocks come off the list and the pick is the best one left. Good news is shown,
        // not used to move a stock up (good news as a booster tested worse: 77% vs 82% hit).
        const newsRead = [];
        for (const c of pk.top) { const g = await NR.gate(c.s, 7, true); newsRead.push({ s: c.s, verdict: g.verdict || (g.ok ? 'neutral' : 'bad'), why: g.why || g.reason || '' }); c.news = newsRead.at(-1).verdict; }
        pk.top = pk.top.filter(c => c.news !== 'bad'); pk.P = pk.top.slice(0, VERS.P.K); pk.newsRead = newsRead;
        for (const k of Object.keys(VERS)) for (const x of pk[k]) x.signal = prev;
        S.picks[date] = { signal: prev, days, candidates: rows.length, ...pk, at: new Date().toISOString() }; status.built = date; status.rows = rows.length; status.error = ''; save(S);
        await E.tellOut('swing20 picks', `From ${prev} close: ${pk.P.map(x => `${x.s} (up ${Math.round(x.p * 100)}%, big-move ${Math.round(x.big * 100)}%)`).join(', ') || 'no pick today'}. Buying at the open; take profit ${pk.P.map(x => ((bigRule(x)?.tp || tpFor('P', x.vol20)) * 100).toFixed(1) + '%' + (bigRule(x) ? ` (big-move, ${bigRule(x).hold} days max)` : '')).join(', ')}, -35% stop, 20 days max otherwise.`);
      } catch (e) { status.error = e.message; E.noteOut('swing20 build: ' + e.message); } finally { status.building = false; }
    }
    if (!c.is_open) return;
    const P = S.picks[date];
    // one retry for picks skipped as too small before the 1-share rule existed (2026-12-01)
    if (P && P.entered && !P.sizeRetried && now.min < 11 * 60) { const sk = S.lots.filter(l => l.entryDay === date && l.status === 'skipped' && /^size under/.test(l.why || '')); if (sk.length) { S.lots = S.lots.filter(l => !sk.includes(l)); P.entered = false; P.sizeRetried = true; } }
    // 2026-12-02 brake (tools/ddcut.py): when the book falls 8% from its high, no new buys for 5 trading days (open trades run on).
    //   Worst drop 26.6% -> 19.4% and 19.0% -> 15.7% on the two seed sets, worst-year profit -1 to -4 points.
    // on-hold stocks are left out of the brake (Owner 2026-12-16); first run after the change lifts a pause the on-hold loss caused
    // one-time: 2026-12-17 the on-hold MSTR pick blocked the day's buy; re-run today's entry with the next-best pick (before 11:00)
    if (!S.asideV4 && S.asideV3 && P && P.entered && (P.newsSkip || []).some(x => /AI Stocks Have Plunged/i.test(x)) && !(S.lots || []).some(l => l.entryDay === date) && now.min < 11 * 60) { S.asideV4 = date; P.entered = false; P.newsSkip = []; }
    if (!S.asideV3 && S.asideV2 && P && P.entered && (P.newsSkip || []).some(x => /Bragar|Class Action/i.test(x)) && !(S.lots || []).some(l => l.entryDay === date) && now.min < 11 * 60) { S.asideV3 = date; P.entered = false; P.newsSkip = []; }
    if (!S.asideV2 && P && P.entered && !(S.lots || []).some(l => l.entryDay === date) && now.min < 11 * 60) { S.asideV2 = date; P.entered = false; }
    if (!S.asideV1) { S.asideV1 = date; const eq = book(S).equity - asideUnreal(S); if (eq >= (S.peak || BOOK_START) * (1 - BRAKE)) { S.pauseLeft = 0; if (P && P.skipped === 'brake' && now.min < 11 * 60) { P.entered = false; delete P.skipped; } } }
    if (S.brakeDay !== date) { S.brakeDay = date; const B = { equity: Math.round((book(S).equity - asideUnreal(S)) * 100) / 100 }; S.peak = Math.max(S.peak || BOOK_START, B.equity);
      if (S.pauseLeft > 0) S.pauseLeft--;
      else if (B.equity < S.peak * (1 - BRAKE)) { S.pauseLeft = 5; S.peak = B.equity; await E.tellOut('swing20 brake', `Book down ${BRAKE * 100}% from its high ($${B.equity}): no new buys for 5 trading days; open trades keep their exits.`); } }
    if (P && !P.entered && S.pauseLeft > 0 && now.min >= 9 * 60 + 31) { P.entered = true; P.skipped = 'brake'; }
    if (P && now.min >= 9 * 60 + 31 && !P.entered) { P.entered = true;
      for (const v of Object.keys(VERS)) for (let pk of [].concat(P[v] || [])) { const sig = pk.signal;
        // news gate (Owner 2026-12-14): read the last 7 days of headlines; a bad one (share sale, reverse split, delisting, bankruptcy,
        // fraud) skips the pick and the next-best candidate from the same list is used instead
        // 2026-12-16: wide bad-news list; a flagged pick is skipped with NO replacement (replacing tested worse: 80.5/78.8/81.9%)
        // a pick that is on hold (MSTR) is swapped for the next-best pick so the hold never stops a day's buy (Owner 2026-12-16)
        let base = pk; pk = null;
        if (ASIDE.has(base.s)) { const alt = (P.top || []).find(x => !ASIDE.has(x.s)); (P.newsSkip ||= []).push(`${base.s}: on hold${alt ? `, using ${alt.s}` : ''}`); if (alt) base = alt; }
        if (!ASIDE.has(base.s)) { const g = await NR.gate(base.s, 7, true);
          if (g.ok) pk = { ...base, signal: sig }; else { (P.newsSkip ||= []).push(`${base.s}: ${g.why}`); E.noteOut(`swing20 news skip ${base.s}: ${g.why}`); } }
        if (pk) await enter(S, date, v, pk).catch(e => E.noteOut(`swing20 enter ${v} ${pk.s}: ${e.message}`)); } }
    await manage(S, date, now.min, Date.parse(c.next_close) - Date.now() < 5 * 60e3);
    save(S);
  } catch (e) { status.error = e.message; } finally { busy = false; }
}
export function start() {
  if (!on() || timer) return false;
  timer = setInterval(() => tick(), 60e3); setTimeout(() => tick(), 20e3);
  // status snapshot on its own timer (keeps reporting even if a tick stalls)
  setInterval(() => { try { publishStatus(load()); } catch {} }, 5 * 60e3);
  // one dry run at startup: proves the pack loads and picks can be made (no orders)
  setTimeout(async () => { try { const prev = (await tradingDays(new Date(Date.now() - 86400e3).toISOString().slice(0, 10), 1))[0]; const { rows, shadow, si, asOf } = await build(prev, { log: m => E.noteOut(m) }); const pk = pick(rows, { si, asOf }); status.dry = { signal: prev, candidates: rows.length, P: pk.P, top: pk.top.slice(0, 5), model: pk.model, shadowSI: shadow }; } catch (e) { status.dry = { error: e.message }; } }, 45e3);
  return true;
}
