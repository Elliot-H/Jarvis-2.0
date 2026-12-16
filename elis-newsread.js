// NEWS READER (Owner 2026-12-14: "what is the function of knowing there's news if you don't read it"). Reads the actual headlines
// for a stock from both paid feeds (Alpaca news + Massive news with its per-stock sentiment) and sorts each one into a category.
// Used two ways:
//   1) before any Elis buy (Model 1, Model 2, Perfect Storm): skip the stock if the last 7 days carry a bad headline
//      (share sale / offering, reverse split, delisting notice, bankruptcy / going concern, fraud charges).
//      Backtest basis: reverse split -10.8% and delisting notice -6.3% average over 20 days (tools/an2_test.py); Model 1 top picks with
//      offering headlines hit +5% only 4 of 10 times; skipping them was equal or better every year (tools/m1_news_test.py).
//   2) every morning at 9:20 ET: reads the overnight headlines on every stock Elis holds; bad and good ones both go to Jarvis (no auto-sell).
// Good news is reported, not used to pick: Model 1 top picks with a good headline in the prior 7 days hit +5% 77.3% vs 81.8% without
//   (positive sentiment 77.8% vs 82.6%; no news at all 84.2%) - good news is usually already in the price (2026-12-15, /tmp/m1news.pkl).
import * as E from './elis.js';

const BAD = [
  ['share sale', /\b(public offering|registered direct|private placement|at-the-market|atm (program|offering)|pric(e|es|ed|ing) .{0,40}offering|offering of .{0,40}(shares|units|warrants)|shelf registration|dilutive offering)/i],
  ['reverse split', /reverse (stock )?split|share consolidation/i],
  ['delisting notice', /delist|deficiency (notice|letter)|minimum bid|non-?compliance|nasdaq notif|nyse notif|listing rule/i],
  ['bankruptcy', /bankrupt|chapter (7|11)\b|going concern|insolven|restructuring support agreement|wind[- ]down/i],
  ['fraud charges', /\bsec (charges|sues)|fraud (charges|indictment)|indicted|subpoena|class action filed/i],
];
// WIDE list, Model 1 only (2026-12-16 after MSTR: the feeds carried 'Strategy Stock Crashes 15% as Bitcoin Tumbles', 'Bitcoin Just Hit
// a 2-Year Low', 'MSCI Is Cutting Strategy From Its Indexes' and the narrow list caught none). Tested on Model 1 top picks 2024-26
// (tools/m1_bad2.py): flagged picks hit +5% 73.0% vs 82.7%; skipping them without a replacement: 82.8/79.9/85.6% vs 81.0/77.2/86.8%.
const WIDE = [
  ['price crash', /crash(es|ed)?\b|plunge|plummet|tumble|\bsinks?\b|\bsank\b|craters?\b|collapse|(52|fifty-two)-week low|(\d+|multi)-year low|all-time low|record low/i],
  ['index removal', /(cut|cutting|remov\w*|drop\w*|delet\w*|exclud\w*) .{0,40}from .{0,20}ind(ex|ices)/i],
  ['downgrade / guidance cut', /downgrade|cuts? (its )?(guidance|outlook|forecast)|lowers? (guidance|outlook|forecast)|miss(es|ed)? .{0,20}(estimates|expectations)/i],
  ['probe / lawsuit / exit', /investigation|lawsuit|recall|halt(ed)? trading|resign|steps? down|ousted/i],
];
const GOOD = [
  ['results beat', /\b(beats?|tops?|exceeds?) .{0,30}(estimates|expectations|consensus)|record (revenue|quarter|results)/i],
  ['upgrade', /\bupgrade|raises? (price )?target|initiates? .{0,20}buy/i],
  ['deal / contract', /\b(contract|agreement|partnership|award(ed)?|acquire[sd]?|merger)\b/i],
  ['approval', /\b(fda|ema) (approv|clear)|approval of/i],
];
export function classify(title = '') {
  for (const [k, r] of BAD) if (r.test(title)) return { kind: 'bad', cat: k };
  for (const [k, r] of WIDE) if (r.test(title)) return { kind: 'bad', cat: k, wide: true };
  for (const [k, r] of GOOD) if (r.test(title)) return { kind: 'good', cat: k };
  return { kind: 'other', cat: '' };
}
const MKEY = () => (process.env.MASSIVE_API_KEY || process.env.POLYGON_API_KEY || '').trim();
async function massive(sym, sinceMs) {
  if (!MKEY()) return [];
  const u = new URL('https://api.polygon.io/v2/reference/news');
  for (const [k, v] of Object.entries({ ticker: sym, 'published_utc.gte': new Date(sinceMs).toISOString(), order: 'desc', sort: 'published_utc', limit: '50', apiKey: MKEY() })) u.searchParams.set(k, v);
  const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`massive news ${r.status}`);
  return ((await r.json()).results || []).map(n => { const ins = (n.insights || []).find(x => x.ticker === sym);
    return { t: Date.parse(n.published_utc), title: n.title || '', src: n.publisher?.name || 'Massive', tone: ins?.sentiment || '', why: ins?.sentiment_reasoning || '' }; });
}
async function alpaca(sym, sinceMs) {
  const j = await E.api(E.DATA, `/v1beta1/news?symbols=${sym}&start=${new Date(sinceMs).toISOString()}&limit=50`);
  return (j.news || []).map(h => ({ t: Date.parse(h.created_at), title: h.headline || '', src: h.source || 'Alpaca', tone: '', why: '' }));
}
// all headlines for a stock since sinceMs, both feeds, de-duplicated, newest first, each classified
export async function read(sym, sinceMs) {
  const got = await Promise.allSettled([massive(sym, sinceMs), alpaca(sym, sinceMs)]);
  const seen = new Set(), out = [];
  for (const g of got) if (g.status === 'fulfilled') for (const h of g.value) { const k = h.title.toLowerCase().replace(/\W+/g, ' ').slice(0, 80);
    if (!h.title || seen.has(k)) continue; seen.add(k); out.push({ ...h, ...classify(h.title) }); }
  const errors = got.filter(g => g.status === 'rejected').map(g => g.reason?.message);
  return { items: out.sort((a, b) => b.t - a.t), errors };
}
export const status = { checks: 0, blocked: [], morning: null, lastError: '' };
// pre-buy gate: { ok, why, headline }
export async function gate(sym, days = 7, wide = false) {
  try { const { items, errors } = await read(sym, Date.now() - days * 86400e3); status.checks++; if (errors.length) status.lastError = errors.join('; ');
    const b = items.find(h => h.kind === 'bad' && (wide || !h.wide));
    if (b) { const why = `${b.cat}: "${b.title.slice(0, 120)}" (${b.src}, ${new Date(b.t).toISOString().slice(0, 10)})`; status.blocked = [...status.blocked, { at: new Date().toISOString(), sym, why }].slice(-30); return { ok: false, why }; }
    return { ok: true, read: items.length };
  } catch (e) { status.lastError = e.message; return { ok: true, read: 0, error: e.message }; }
}
// morning read of held stocks: holdings = [{ sym, book }]
export async function morning(holdings) {
  const since = Date.now() - 18 * 3600e3, rep = [];
  for (const h of holdings) { const { items } = await read(h.sym, since).catch(() => ({ items: [] }));
    const bad = items.filter(x => x.kind === 'bad'), good = items.filter(x => x.kind === 'good');
    rep.push({ sym: h.sym, book: h.book, headlines: items.length, bad: bad.map(x => `${x.cat}: ${x.title.slice(0, 120)}`), good: good.map(x => `${x.cat}: ${x.title.slice(0, 120)}`), latest: items[0]?.title?.slice(0, 140) || '' });
    if (bad.length) await E.tellOut(`Bad news: ${h.sym}`, `${h.book} holds ${h.sym}. Overnight headline: ${bad[0].cat}: "${bad[0].title.slice(0, 160)}". Nothing sold automatically.`);
    if (good.length) await E.tellOut(`Good news: ${h.sym}`, `${h.book} holds ${h.sym}. Overnight headline: ${good[0].cat}: "${good[0].title.slice(0, 160)}". Its sell target stays as set.`); }
  status.morning = { at: new Date().toISOString(), stocks: rep };
  return rep;
}
