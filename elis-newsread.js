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
  ['upgrade', /\bupgrades? .{0,60}\bto (buy|strong buy|outperform|overweight|market perform|neutral|equal[- ]weight)\b|raises? (its )?(price )?target|initiates? .{0,20}(buy|outperform|overweight)/i],
  ['deal / contract', /\b(contract|agreement|partnership|award(ed)?|acquire[sd]?|merger)\b/i],
  ['approval', /\b(fda|ema) (approv|clear)|approval of/i],
];
// law-firm 'class action filed / investors who lost' press releases are ad spam, often about another company; never count them (2026-12-17:
// a Guggenheim class-action ad blocked INTC)
const SPAM = /bragar eagel|rosen law|pomerantz|levi & korsinsky|bronstein|faruqi|glancy|kessler topaz|robbins geller|schall law|gross law|kirby mcinerney|portnoy|howard g\. smith|investors who (lost|purchased)|lead plaintiff deadline|class action (lawsuit )?(has been )?filed against|announces .{0,30}investigation (on behalf|of)|deadline alert|shareholder alert|investor alert/i;
export function classify(title = '') {
  if (SPAM.test(title)) return { kind: 'other', cat: 'law-firm ad' };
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
export const status = { checks: 0, blocked: [], morning: null, lastError: '', judged: [], judgeCost: 0, exits: [] };
// SELL ON BAD NEWS (Owner 2026-12-28: "everybody else sees it and sells, you just sit on it"). The news pass on held stocks flags a stock
// for sale when the AI reads its news as bad (>= 60%) with a bad headline in the last 3 days, or a hard-bad headline (share sale,
// reverse split, delisting notice, bankruptcy, fraud charges) names it in the last 3 days. Every model sells a flagged stock that day.
const EXITS = new Map();
export const exitWhy = sym => { const x = EXITS.get(sym); return x && Date.now() - x.at < 20 * 3600e3 ? x.why : null; };
// CLAUDE READS THE NEWS (Owner 2026-12-16: "fix all the ways we read the news... discern what is good and what is bad for an investment").
// Keyword lists only catch the words someone thought of; MSTR's 'CFO to step down', 'MSCI cutting it from its indexes', 'crashes as
// bitcoin tumbles' slipped past. Now Claude reads the last 14 days of headlines for a stock and judges, like an analyst would, whether
// they make the next 2-4 weeks better or worse for a buyer, including what the company depends on (bitcoin for a bitcoin treasury,
// gold for a miner, one big customer, a drug trial). 'bad' blocks the buy in every model; good/bad on held stocks go to Jarvis.
// Keyword lists stay as the fallback if Claude can't be reached. Judgments are cached 6 hours per stock.
const JCACHE = new Map();
// a 'bad' AI verdict sticks for 7 days, so a stock judged bad yesterday stays blocked even if the AI can't be reached today (2026-12-17)
import fs from 'node:fs'; import path from 'node:path';
const STICKY_FILE = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || 'data', 'news-sticky.json');
const STICKY = new Map((() => { try { return Object.entries(JSON.parse(fs.readFileSync(STICKY_FILE, 'utf8'))); } catch { return []; } })());
// seed: AI read MSTR as bad (0.85) on 2026-12-16 before the OpenRouter limit was hit
if (!STICKY.has('MSTR')) STICKY.set('MSTR', { at: Date.parse('2026-12-16T15:16:00Z'), v: { verdict: 'bad', confidence: 0.85, reason: 'bitcoin below its cost basis and under $50k, MSCI index removal, quantum encryption fears' } });
// stocks the AI read as bad in the last 7 days; Model 1 removes them from its ranking (Owner 2026-12-18)
export const badNow = sym => { const st = STICKY.get(sym); return !!(st && Date.now() - st.at < 7 * 86400e3); };
const saveSticky = () => { try { fs.mkdirSync(path.dirname(STICKY_FILE), { recursive: true }); fs.writeFileSync(STICKY_FILE, JSON.stringify(Object.fromEntries(STICKY))); } catch {} };
let sdkQuery = null;
async function claudeJudge(sym, items) {
  if (process.env.ELIS_NEWS_CLAUDE === '0') return null;
  const key = sym + '|' + items.slice(0, 25).map(h => h.t).join(',');
  const c = JCACHE.get(sym); if (c && c.key === key && Date.now() - c.at < 6 * 3600e3) return c.v;
  if (!(process.env.BRAIN_API_KEY || process.env.OPENROUTER_API_KEY)) sdkQuery ||= (await import('@anthropic-ai/claude-agent-sdk')).query;
  const lines = items.slice(0, 25).map(h => `${new Date(h.t).toISOString().slice(0, 10)} | ${h.src} | ${h.title}${h.tone ? ` | feed tone: ${h.tone}` : ''}`).join('\n') || '(no headlines in the last 14 days)';
  const prompt = `Stock: ${sym}. Today: ${new Date().toISOString().slice(0, 10)}.\nHeadlines from the last 14 days (newest first):\n${lines}\n\n` +
    `A trader is deciding whether to buy ${sym} today and hold it for up to 4 weeks, or is already holding it. Read the headlines as an experienced analyst would. ` +
    `Judge the news for the stock over the next 2-4 weeks: "bad" if it points to more downside or real risk (for example dilution or share sales, ` +
    `leadership departures, index removal, crash or multi-year-low headlines, downgrades, guidance cuts, lawsuits or probes, failed trials, lost customers, ` +
    `or the thing the company depends on falling, such as bitcoin for a bitcoin treasury company or gold for a gold miner); "good" if it points to upside ` +
    `(new contracts, beats and raises, approvals, upgrades, buybacks, the underlying asset rising); "neutral" if it is routine, stale or mixed. ` +
    `Answer with ONLY a JSON object: {"verdict":"bad|neutral|good","confidence":0.0-1.0,"reason":"one short plain sentence"}.`;
  let txt = '', cost = 0;
  // Server route: OpenRouter (the key Jarvis talks with; the Claude Code key on the server is invalid). Claude first, Jarvis's talk model as backup.
  const orKey = process.env.BRAIN_API_KEY || process.env.OPENROUTER_API_KEY || '';
  if (orKey) {
    const base = (process.env.BRAIN_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/$/, ''), errs = [];
    for (const model of [process.env.ELIS_NEWS_OR_MODEL || 'anthropic/claude-sonnet-4.5', 'anthropic/claude-sonnet-4', process.env.TALK_MODEL || 'google/gemini-3.8-flash']) {
      const r = await fetch(base + '/chat/completions', { method: 'POST', signal: AbortSignal.timeout(45000), headers: { Authorization: 'Bearer ' + orKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 300, temperature: 0, messages: [{ role: 'system', content: 'You are a careful equity analyst. You reply with one JSON object and nothing else.' }, { role: 'user', content: prompt }] }) });
      const jj = await r.json().catch(() => ({}));
      if (r.ok && jj.choices?.[0]?.message?.content) { txt = jj.choices[0].message.content; cost = +jj.usage?.cost || 0; status.judgeModel = model; break; }
      errs.push(`${model}: ${r.status} ${(jj.error?.message || '').slice(0, 80)}`);
    }
    if (!txt) throw new Error('openrouter ' + errs.join(' | '));
  } else for await (const m of sdkQuery({ prompt, options: { model: process.env.ELIS_NEWS_MODEL || 'sonnet', systemPrompt: 'You are a careful equity analyst. You reply with one JSON object and nothing else.', tools: [], allowedTools: [], permissionMode: 'dontAsk', maxTurns: 1, thinking: { type: 'disabled' }, maxBudgetUsd: 0.25 } })) {
    if (m.type === 'result') { txt = m.result || ''; cost = m.total_cost_usd || 0; }
  }
  const j = JSON.parse((txt.match(/\{[\s\S]*\}/) || ['null'])[0]);
  if (!j || !['bad', 'neutral', 'good'].includes(j.verdict)) throw new Error('judge: no verdict');
  const v = { verdict: j.verdict, confidence: +j.confidence || 0, reason: String(j.reason || '').slice(0, 240), headlines: items.length };
  status.judgeCost = Math.round((status.judgeCost + cost) * 10000) / 10000;
  status.judged = [...status.judged, { at: new Date().toISOString(), sym, ...v }].slice(-40);
  JCACHE.set(sym, { key, at: Date.now(), v }); if (v.verdict === 'bad') { STICKY.set(sym, { at: Date.now(), v }); saveSticky(); } return v;
}
// keyword backup only counts a 'wide' headline (crash, downgrade, probe...) if it names the company or ticker; general market pieces
// ('AI Stocks Have Plunged') tagged to a stock are not about it (2026-12-17: blocked INTC twice)
const NAMES = new Map();
async function names(sym) {
  if (!NAMES.has(sym)) { const a = await E.api(E.BASE, `/v2/assets/${sym}`).catch(() => null);
    const w = String(a?.name || '').replace(/\b(inc|corp(oration)?|co|ltd|plc|holdings?|group|class [a-z]|common stock|ordinary shares|the)\b\.?/gi, ' ').split(/[^A-Za-z0-9&'-]+/).filter(x => x.length >= 3);
    NAMES.set(sym, [sym, ...w.slice(0, 2)]); }
  return NAMES.get(sym);
}
const aboutIt = (title, nm) => nm.some(n => new RegExp(`\\b${n.replace(/[^A-Za-z0-9]/g, '.')}\\b`, 'i').test(title));
export async function judge(sym) {
  const { items: raw } = await read(sym, Date.now() - 14 * 86400e3);
  const nm = await names(sym); const items = raw.map(h => (h.kind === 'bad' || h.kind === 'good') && !aboutIt(h.title, nm) ? { ...h, kind: 'other', cat: 'not about it' } : h);
  try { const v = await claudeJudge(sym, items); if (v) return { ...v, items, by: status.judgeModel || 'claude' }; } catch (e) { status.lastError = 'claude judge ' + sym + ': ' + e.message; }
  const st = STICKY.get(sym); if (st && Date.now() - st.at < 7 * 86400e3) return { ...st.v, reason: st.v.reason + ' (AI verdict from ' + new Date(st.at).toISOString().slice(0, 10) + ')', items, by: 'AI earlier' };
  const recent = items.filter(h => h.t > Date.now() - 14 * 86400e3), b = recent.find(h => h.kind === 'bad'), g = recent.find(h => h.kind === 'good');
  return b ? { verdict: 'bad', confidence: 0.7, reason: `${b.cat}: "${b.title.slice(0, 120)}"`, items, by: 'keywords' }
    : g ? { verdict: 'good', confidence: 0.6, reason: `${g.cat}: "${g.title.slice(0, 120)}"`, items, by: 'keywords' } : { verdict: 'neutral', confidence: 0.5, reason: 'no clear news', items, by: 'keywords' };
}
// pre-buy gate (all models): Claude's read of the last 14 days; 'bad' blocks. Fallback: keyword lists (wide for Model 1).
export async function gate(sym, days = 7, wide = false) {
  try { status.checks++;
    const j = await judge(sym);
    if (j.by === 'keywords' && j.verdict === 'bad' && !wide) { const b = j.items.find(h => h.kind === 'bad' && !h.wide && h.t > Date.now() - 14 * 86400e3); if (!b) return { ok: true, verdict: 'neutral', by: 'keywords' }; }
    if (j.verdict === 'bad' && j.confidence >= 0.55) { const why = `${j.by === 'keywords' ? 'keywords' : 'AI read (' + j.by + ')'} ${j.items.length} headlines: bad (${Math.round(j.confidence * 100)}%) - ${j.reason}`;
      status.blocked = [...status.blocked, { at: new Date().toISOString(), sym, why }].slice(-30); return { ok: false, why, verdict: 'bad' }; }
    return { ok: true, verdict: j.verdict, reason: j.reason, by: j.by };
  } catch (e) { status.lastError = e.message; return { ok: true, read: 0, error: e.message }; }
}
// morning read of held stocks: holdings = [{ sym, book }]
export async function morning(holdings) {
  const rep = [];
  for (const h of holdings) { const j = await judge(h.sym).catch(e => ({ verdict: 'neutral', reason: 'error ' + e.message, items: [], by: 'error' }));
    const since = Date.now() - 18 * 3600e3, fresh = (j.items || []).filter(x => x.t > since);
    rep.push({ sym: h.sym, book: h.book, verdict: j.verdict, confidence: j.confidence, reason: j.reason, by: j.by, headlines: (j.items || []).length, overnight: fresh.length, latest: fresh[0]?.title?.slice(0, 140) || (j.items || [])[0]?.title?.slice(0, 140) || '' });
    const recentBad = (j.items || []).filter(x => x.kind === 'bad' && x.t > Date.now() - 3 * 86400e3), hard = recentBad.find(x => !x.wide);
    if (!h.hold && ((j.verdict === 'bad' && (j.confidence || 0) >= 0.6 && recentBad.length && j.by !== 'keywords') || hard)) {
      const why = hard ? `${hard.cat}: "${hard.title.slice(0, 120)}"` : j.reason;
      EXITS.set(h.sym, { at: Date.now(), why }); status.exits = [...status.exits, { at: new Date().toISOString(), sym: h.sym, book: h.book, why }].slice(-30);
      await E.tellOut(`Selling ${h.sym} on bad news`, `${h.book} is selling ${h.sym} today. ${why}`); continue; }
    if (j.verdict === 'bad' && fresh.length) await E.tellOut(`Bad news: ${h.sym}`, `${h.book} holds ${h.sym}. ${j.reason} Latest: "${fresh[0].title.slice(0, 140)}". Nothing sold automatically.`);
    if (j.verdict === 'good' && fresh.length) await E.tellOut(`Good news: ${h.sym}`, `${h.book} holds ${h.sym}. ${j.reason} Latest: "${fresh[0].title.slice(0, 140)}".`); }
  status.morning = { at: new Date().toISOString(), stocks: rep };
  return rep;
}
