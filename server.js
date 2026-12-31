// Jarvis HUD server
// Brain: Claude Agent SDK (Claude Code under the hood) + MCP connections
// Voice: Fish Audio or ElevenLabs TTS (falls back to the browser voice if no key)
// Front-end: sci-fi HUD served from /public, talks over WebSocket

import 'dotenv/config';
import express from 'express';
import { WebSocketServer } from 'ws';
import http from 'node:http';
import crypto from 'node:crypto';
import { incidentsAhead, sayLine as roadSay, hasFeed as hasRoadFeed, bearing } from './roadwatch.js';
import * as dp from './driveplan.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, tool, createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { createSelfRepair } from './self.js';
import { HUD_TOOLS, FAILURE_TOOLS, MEMORY_TOOLS, MODE_TOOLS, CRYPTO_TOOLS, PHONE_TOOLS, CALENDAR_TOOLS, MUSIC_TOOLS, MAINT_TOOLS, DEV_TOOLS, TRADE_TOOLS, CHART_TOOLS, SIGNAL_TOOLS, NEWS_TOOLS, OUTLOOK_TOOLS, MARKETDATA_TOOLS, SOCIAL_TOOLS, MEDIA_TOOLS, LIGHT_TOOLS, ELIS_TOOLS } from './tools.js';
import * as news from './news.js';
import * as social from './social.js';
import * as media from './media.js';
import * as batch from './batch.js';
import * as cal from './calendar.js';
import * as spo from './spotify.js';
import * as crypto_ from './crypto.js';
import * as kr from './krakenlive.js';
import * as trade from './trade.js';
import * as elis from './elis.js';
import * as elisWave from './elis-wave.js';
import * as elisLearn from './elis-learn.js';
import * as elisJumps from './elis-jumps.js';
import * as elisOos from './elis-oos.js';
import * as elisBlind from './elis-blind.js';
import * as elisHunt from './elis-hunt.js';
import * as elisWalk from './elis-walk.js';
import * as elisFree from './elis-free.js';
import * as elisMl from './elis-ml.js';
import * as elisIpo from './elis-ipo.js';
import * as elisDaily from './elis-daily.js';
import * as elisDb from './elis-databento.js';
import * as elisSim from './elis-sim.js';
import * as elisNews from './elis-news.js';
import * as elisDailyBars from './elis-dailybars.js';
import * as elisSwing20 from './elis-swing20.js';
import * as elisOptions from './elis-options.js';
import * as elisRocket from './elis-rocket.js';
import * as elisRocket8 from './elis-rocket8.js';
import * as elisSupport from './elis-support.js';
import * as elisModel2 from './elis-model2.js';
import * as elisNewsRead from './elis-newsread.js';
import * as elisSocial from './elis-social.js';
import * as elisWhy from './elis-why.js';
import * as md from './marketdata.js';
import * as lf from './livefeed.js';
import * as alerts from './alerts.js';
import * as chart from './chart.js';
import { outlook } from './outlook.js';
import * as sig from './signals.js';
import * as ps5 from './ps5.js';
import * as lightsMod from './lights.js';
import * as companionsMod from './companions.js';
import { analyzePhoto, locateSubject, parseDataUrl, MAX_IMAGE_BYTES } from './vision.js';
import { localClock, parseTime, dueSlots } from './schedule.js';
import { talk, brainConfig, chatSystemPrompt, keyStatus, setKeyNote } from './brain.js';
import { runBench, renderText } from './bench/run.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Keep every request's fixed part byte-identical so the API's prompt cache hits (repeats billed at ~10%),
// and skip Claude Code extras Jarvis never uses. (Inherited by the Claude Code process the SDK starts.)
for (const [k, v] of Object.entries({
  CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: '1',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  // Talk-mode prompts are too short for Haiku's cache minimum, so caching only adds a 25% write surcharge there
  DISABLE_PROMPT_CACHING_HAIKU: '1'
})) process.env[k] ??= v;
const PORT = Number(process.env.PORT || 7777);
const HOST = process.env.HOST || '0.0.0.0';
// Railway wipes the app folder on every deploy. If a Railway Volume is attached, keep data there so it survives.
const DATA_DIR = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(__dirname, 'data');
const CONFIG_DIR = path.join(__dirname, 'config');
const STATS_FILE = path.join(DATA_DIR, 'stats.json');
const WORKSPACE = process.env.JARVIS_WORKSPACE || path.join(__dirname, 'workspace');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(WORKSPACE, { recursive: true });

// ---------- log ring buffer (Jarvis can read this to diagnose itself) ----------
const LOG = [];
const logs = {
  push(kind, msg) { LOG.push(`${new Date().toISOString().slice(11, 19)} [${kind}] ${String(msg).slice(0, 2000)}`); if (LOG.length > 500) LOG.shift(); },
  tail(n) { return LOG.slice(-n).join('\n'); }
};
for (const k of ['log', 'warn', 'error']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => { logs.push(k, a.map(x => x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x)).join(' ')); orig(...a); };
}
process.on('uncaughtException', e => console.error('uncaught', e));
process.on('unhandledRejection', e => console.error('unhandled rejection', e));

// ---------- persisted dashboard state ----------
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATS_FILE, 'utf8')); }
  catch { return { stats: {}, panels: {}, sessionId: null }; }
}
const state = loadState();
let freshBoot = !state.backupStamp;   // data/ was wiped: wait for the phone's backup before stamping anything newer
state.stats ||= {}; state.panels = {};   // no pop-ups on screen at boot
// Atomic: a full disk (ENOSPC) must never truncate stats.json and wipe Jarvis's memory. Write a temp file, then rename over the real one.
function writeStateFile() {
  const tmp = STATS_FILE + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(state, null, 2)); fs.renameSync(tmp, STATS_FILE); }
  catch (e) { try { fs.unlinkSync(tmp); } catch {} if (/ENOSPC/.test(String(e.message))) { try { freeDisk('state save hit a full disk'); } catch {} } throw e; }
}
const saveState = () => { try { writeStateFile(); } catch (e) { console.warn('state save failed: ' + e.message); } pushBackup(); };
// ---------- phone backup: the phone keeps a copy of Jarvis's memory, so a redeploy that wipes data/ loses nothing ----------
const BACKUP_KEYS = ['mute', 'speakers', 'spotifyRefresh', 'places', 'reminders', 'seededReminders', 'calendarColors', 'watchlist', 'lastPlace', 'talkModel', 'workDay', 'meal', 'invest', 'shopAsk', 'placeSeeds', 'seededMoves', 'arrived', 'followups', 'outboxToken', 'reviewLink', 'followupTemplate', 'vehicles', 'seededTruck', 'tradeLog', 'memory', 'at', 'atSince', 'atInit', 'leftAt', 'lastCheck', 'notLeft', 'heading', 'alertCfg', 'cgLast', 'coinIds', 'silent', 'silentAt', 'quiet', 'finHold', 'family', 'sigWatch', 'wlHide', 'wlHideSeeded', 'trail', 'vAsked', 'nightSeeded', 'copilot', 'recs', 'cEntry', 'gaming', 'maintLast', 'devLast', 'social', 'pres', 'presLog', 'sigPlaces', 'sigIgnore', 'roadAlerts', 'lights', 'companions'];
const backupOf = () => Object.fromEntries(BACKUP_KEYS.filter(k => state[k] !== undefined).map(k => [k, state[k]]));
let lastBackup = null;
function pushBackup() {
  let j; try { if (!clients) return; j = JSON.stringify(backupOf()); } catch { return; }
  if (lastBackup === null) { lastBackup = j; return; }      // first call after boot just records the starting point
  if (j === lastBackup) return;
  if (freshBoot) { lastBackup = j; return; }   // never stamp or broadcast an empty memory over the phone's copy
  lastBackup = j; state.backupStamp = Date.now();
  try { writeStateFile(); } catch {}
  broadcast({ type: 'backup', data: { ...backupOf(), stamp: state.backupStamp } });
}

// ---------- websocket fan-out (all screens see the same HUD) ----------
const clients = new Set();
// Same spoken line twice in a row (two code paths answering one request) is delivered once.
let recentAsk = { k: '', t: 0 };
const seenRid = new Map();   // ask ids already handled (a resend after a dropped link carries the same id)
const recentSay = new Map();   // normalized text -> {t, raw}
const normSay = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// A spoken line is delivered once: exact repeats within 20 s are dropped, and for 90 s: a line wholly inside a recent one is dropped; a longer line that
// repeats a recent one (a greeting with the same sentence folded in) loses the repeated sentence and keeps the rest.
function dedupeSay(text) {
  const k = normSay(text), now = Date.now();
  for (const [x, o] of recentSay) if (now - o.t > 90000) recentSay.delete(x);
  if (!k) return text;
  for (const [x, o] of recentSay) {
    if (x === k && now - o.t < (/\?\s*$/.test(o.raw) ? 180000 : 20000)) return null;   // a question he just asked is never asked again within 3 min   // exact repeat only counts as a double delivery within 20 s (he may really ask twice)
    if (x.length >= 40 && x !== k && x.includes(k)) return null;
    if (k.length > x.length && x.length >= 40 && o.raw && text.includes(o.raw)) { text = text.replace(o.raw, ' ').replace(/\s+/g, ' ').trim(); if (normSay(text).length < 3) return null; }
  }
  recentSay.set(normSay(text), { t: now, raw: text }); return text;
}
function broadcast(msg) {
  if (msg.type === 'say' && typeof msg.text === 'string' && !msg.fresh) { const d = dedupeSay(msg.text); if (d === null) { console.log('duplicate line dropped: ' + msg.text.slice(0, 60)); return; } msg = { ...msg, text: d }; }
  if (muteActive()) { if (msg.type === 'say') { if (!msg.text) return; console.log('mute mode: kept quiet: ' + String(msg.text).slice(0, 80)); msg = { type: 'log', role: 'jarvis', text: msg.text }; } else if (MUTE_DROP.has(msg.type)) return; }   // mute mode: no voice, caption or panels; replies only land in the log
  if (silentActive() && msg.type === 'say' && msg.speak) msg = { ...msg, speak: false };   // silent / text-only mode: text on the HUD, never voice
  if (msg.type === 'say' && typeof msg.text === 'string' && /\bowner\b/i.test(msg.text)) msg = { ...msg, text: msg.text.replace(/\bowner\b/gi, 'sir') };   // backstop: he is always "sir" out loud
  const s = JSON.stringify(msg);
  if (msg.type === 'say' && msg.text && Date.now() < tgReplyUntil) tgSend(msg.text).catch(() => {}); // answering a Telegram reply: echo Jarvis's answer back there
  for (const c of clients) if (c.readyState === 1) c.send(s);
}

// ---------- the HUD's own tools (specs in tools.js; the brain uses these to drive the screen) ----------
const txt = t => ({ content: [{ type: 'text', text: t }] });
const handlers = {
  update_stats: async ({ stats = [] }) => {
    const now = new Date().toISOString();
    for (const s of stats) state.stats[s.id] = { ...s, updatedAt: now };
    saveState();
    broadcast({ type: 'stats', stats: state.stats });
    return `HUD updated: ${stats.map(s => s.label).join(', ')}`;
  },
  get_hud: async () => JSON.stringify({ stats: state.stats, panels: state.panels }, null, 2),
  remove_stats: async ({ ids = [] }) => {
    if (ids.includes('*')) state.stats = {};
    else for (const id of ids) delete state.stats[id];
    saveState();
    broadcast({ type: 'stats', stats: state.stats });
    return 'Removed.';
  },
  show_panel: async ({ id, title, body }) => {
    holdPanel(id, { title, body });
    return `NOT on screen yet: "${title}" is held until the user approves. Give your spoken answer, then end by asking "Would you like to see it on screen, sir?" Do not call show_panel again; it appears only if he says yes.`;
  },
  hide_panel: async ({ id }) => {
    if (id === '*') state.panels = {}; else delete state.panels[id];
    saveState();
    broadcast({ type: 'panels', panels: state.panels });
    return 'Hidden.';
  }
};
const sdkTools = specs => specs.map(s => tool(s.name, s.description, s.shape, async a => txt(await handlers[s.name](a))));
const dashboard = createSdkMcpServer({ alwaysLoad: true, name: 'dashboard', version: '1.0.0', tools: sdkTools(HUD_TOOLS) });

// ---------- failed commands (remembered across restarts so Jarvis can revisit them) ----------
state.failures ||= [];

// ---------- spending guard: hard daily cap, per-request caps, running total ----------
const DAILY_BUDGET = Number(process.env.DAILY_BUDGET_USD || 2);        // whole day, all requests
const CHAT_BUDGET = Number(process.env.CHAT_BUDGET_USD || 0.05);       // one normal question
const WORK_BUDGET = Number(process.env.WORK_BUDGET_USD || 0.75);       // one self-repair job
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: process.env.TZ || 'America/New_York' });
// Monthly caps: all AI spend (talk + workshop + tests), and self-repair on its own
const MONTHLY_BUDGET = Number(process.env.MONTHLY_BUDGET_USD || 10);
const WORK_MONTHLY_BUDGET = Number(process.env.WORK_MONTHLY_BUDGET_USD || 5);
const thisMonth = () => today().slice(0, 7);
function spendToday() { if (state.spend?.date !== today()) state.spend = { date: today(), usd: 0, requests: 0 }; return state.spend; }
function spendMonth() {
  if (state.month?.month !== thisMonth()) state.month = { month: thisMonth(), usd: 0, work: 0, talk: 0, tests: 0, requests: 0 };
  return state.month;
}
function addSpend(usd, kind = 'talk') {
  const s = spendToday(), m = spendMonth(), v = Number(usd) || 0;
  s.usd += v; s.requests += 1;
  m.usd += v; m.requests += 1; m[kind] = (m[kind] || 0) + v;
  saveState();
  return s;
}
// Why a request can't run right now (or null if it can)
function overBudget(mode) {
  const m = spendMonth();
  if (m.usd >= MONTHLY_BUDGET) return `I've reached this month's AI spending limit of ${MONTHLY_BUDGET.toFixed(2)} dollars, sir. Raise MONTHLY_BUDGET_USD in Railway if you want me to carry on.`;
  if (mode === 'work' && m.work >= WORK_MONTHLY_BUDGET) return `Self-repair has used this month's ${WORK_MONTHLY_BUDGET.toFixed(2)} dollar allowance, sir. Raise WORK_MONTHLY_BUDGET_USD in Railway, or I can carry on next month.`;
  if (spendToday().usd >= DAILY_BUDGET) return `I've reached today's spending limit of ${DAILY_BUDGET.toFixed(2)} dollars, sir. I'll be back tomorrow, or raise DAILY_BUDGET_USD in Railway.`;
  return null;
}

// Short rolling memory for talk mode (instead of an endless, ever-growing session)
state.history ||= [];
function remember(role, text) {
  state.history.push({ role, text: String(text).slice(0, 600), at: Date.now() });
  state.history = state.history.slice(-12);
  saveState();
}
const FAILURE_TTL = 24 * 60 * 60_000; // forget unresolved failed commands after a day (never announced; only on request)
function pruneFailures() {
  const cutoff = Date.now() - FAILURE_TTL;
  const kept = state.failures.filter(f => Date.parse(f.at) > cutoff);
  if (kept.length !== state.failures.length) { state.failures = kept; saveState(); }
}
function recordFailure(command, reason) {
  pruneFailures();
  const f = { id: crypto.randomUUID().slice(0, 8), command: String(command).slice(0, 500), reason: String(reason).slice(0, 300), at: new Date().toISOString() };
  state.failures.push(f);
  if (state.failures.length > 50) state.failures.shift();
  saveState();
  return f;
}
Object.assign(handlers, {
  note_failure: async ({ command, reason }) => `Remembered as failure ${recordFailure(command, reason).id}.`,
  list_failures: async () => (pruneFailures(), state.failures.length ? state.failures.map(f => `${f.id} · ${f.at.slice(0, 16).replace('T', ' ')} · "${f.command}" · ${f.reason}`).join('\n') : 'No failed commands on record.'),
  resolve_failure: async ({ id }) => {
    state.failures = id === '*' ? [] : state.failures.filter(f => f.id !== id);
    saveState();
    return 'Resolved.';
  }
});
// ---------- long-term memory: durable facts that carry across separate conversations (in BACKUP_KEYS, so redeploys keep them) ----------
state.memory ||= [];
const MEMORY_MAX = 200;
const normFact = t => String(t).toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
Object.assign(handlers, {
  remember_fact: async ({ fact, topic }) => {
    const f = String(fact || '').trim().slice(0, 300); if (!f) return 'Nothing to remember.';
    const dup = state.memory.find(m => normFact(m.fact) === normFact(f));
    if (dup) { dup.at = new Date().toISOString(); saveState(); return `Already remembered (${dup.id}).`; }
    const m = { id: crypto.randomUUID().slice(0, 6), fact: f, topic: topic ? String(topic).slice(0, 30) : undefined, at: new Date().toISOString() };
    state.memory.push(m);
    if (state.memory.length > MEMORY_MAX) state.memory.shift();
    saveState();
    return `Remembered (${m.id}).`;
  },
  list_memory: async ({ search } = {}) => {
    const q = search ? normFact(search) : '';
    const rows = state.memory.filter(m => !q || normFact(m.fact + ' ' + (m.topic || '')).includes(q));
    return rows.length ? rows.map(m => `${m.id} · ${m.at.slice(0, 10)} · ${m.fact}`).join('\n') : 'Nothing in long-term memory.';
  },
  forget_fact: async ({ id }) => {
    state.memory = id === '*' ? [] : state.memory.filter(m => m.id !== id);
    saveState();
    return 'Forgotten.';
  }
});
const memoryServer = createSdkMcpServer({ alwaysLoad: true, name: 'memory', version: '1.0.0', tools: sdkTools(MEMORY_TOOLS) });
const memoryContext = () => state.memory.length
  ? `\nLong-term memory (facts from earlier conversations; trust them, use them naturally, don't recite unprompted): ${state.memory.slice(-60).map(m => `[${m.id}] ${m.fact}`).join(' | ')}`
  : '';
const failuresServer = createSdkMcpServer({ alwaysLoad: true, name: 'failures', version: '1.0.0', tools: sdkTools(FAILURE_TOOLS) });

function setPanel(id, panel) {
  if (panel) return holdPanel(id, panel);
  delete state.panels[id]; delete heldPanels[id];
  saveState();
  broadcast({ type: 'panels', panels: state.panels });
}

// ---------- self-repair (Jarvis edits, tests and redeploys its own code) ----------
let turnCounter = 0;
let turn = { id: 0, text: '', origin: '' };
const selfRepair = createSelfRepair({ tool, z, appDir: __dirname, workspace: WORKSPACE, getTurn: () => turn, broadcast, setPanel, logs });
const selfServer = createSdkMcpServer({ alwaysLoad: true, name: 'self', version: '1.0.0', tools: selfRepair.tools });

// ---------- external MCP connections from config/mcp.json ----------
function loadMcp() {
  const file = path.join(CONFIG_DIR, 'mcp.json');
  if (!fs.existsSync(file)) return {};
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const servers = raw.mcpServers || {};
  const out = {};
  for (const [name, cfg] of Object.entries(servers)) {
    if (cfg.enabled === false) continue;
    const { enabled, note, ...rest } = cfg;
    // expand ${ENV_VAR} in strings so keys stay in .env
    out[name] = JSON.parse(JSON.stringify(rest).replace(/\$\{(\w+)\}/g, (_, k) => process.env[k] ?? ''));
  }
  return out;
}

function readText(file, fallback = '') {
  try { return fs.readFileSync(path.join(CONFIG_DIR, file), 'utf8'); } catch { return fallback; }
}

// ---------- model routing: fast + cheap for talk, stronger only for self-repair ----------
const CHAT_MODEL = process.env.JARVIS_MODEL || 'haiku';
const WORK_MODEL = process.env.JARVIS_CODE_MODEL || 'sonnet';
const WORK_WORDS = /\b(fix|repair|debug|redo|rewrite|deploy|roll(ed)?\b.*\bback|rollback|revert|undo|yourself|reactor|hud|telemetry|wake ?word|your (own )?(code|screen|voice|mic|microphone|settings?|personality|briefing|display|look|colou?rs?|font|layout|greeting))\b/i;
const SURE_WORK = /\b(roll ?back|revert|undo (that|your last|the last) (change|update)|deploy (it|that|the change)|(fix|repair|debug) (yourself|your (own )?(code|screen|mic|microphone|voice|display))|change your (own )?code)\b/i;
let escalate = false;
handlers.use_workshop = async () => { escalate = true; return 'Switching to workshop mode. End your turn now without replying.'; };
const modeServer = createSdkMcpServer({ alwaysLoad: true, name: 'mode', version: '1.0.0', tools: sdkTools(MODE_TOOLS) });
function pickMode(text, origin) {
  if (process.env.JARVIS_ALWAYS_WORK === '1') return 'work';
  if (selfRepair.active()) return 'work';          // mid-change, or "yes, deploy"
  // On OpenRouter the talk model decides (use_workshop); only unmistakable self-repair phrases skip straight to the workshop.
  if (origin === 'user' && (BRAIN === 'openrouter' ? SURE_WORK.test(text) : WORK_WORDS.test(text))) return 'work';
  return 'chat';
}

// ---------- the brain ----------
let busy = false;
let current = null; // running Query, for interrupt
const queue = [];

let busySince = 0, draining = false;
// ---------- do-not-interrupt window ----------
// While the user is speaking, or Jarvis is thinking / running tools / speaking his reply, every unprompted alert (phone push, arrival/departure line, reminder,
// follow-up, market/crypto/stop alert) is held and delivered once both have finished (short settle delay, one at a time). HELP and forced pushes pass through.
const uiState = { s: 'idle', at: 0, voiceAt: 0 };
const talkWindow = () => (Date.now() - uiState.voiceAt < Number(process.env.VOICE_HOLD_SEC || 7) * 1000) || (['listening', 'speaking'].includes(uiState.s) && Date.now() - uiState.at < 90e3) || (busy && busySince && Date.now() - busySince < 4 * 60e3);
const heldOut = []; let heldFlushing = false, windowEndedAt = 0;
function deferTalk(fn, label) {
  if (!talkWindow()) return false;
  if (heldOut.length < 25) heldOut.push({ fn, label: String(label || '').slice(0, 60), at: Date.now() });
  console.log(`do-not-interrupt: held "${label}"`);
  return true;
}
if (!process.env.JARVIS_SMOKE) setInterval(async () => {
  if (talkWindow()) { windowEndedAt = 0; return; }
  if (!heldOut.length || heldFlushing) return;
  if (!windowEndedAt) { windowEndedAt = Date.now(); return; }
  if (Date.now() - windowEndedAt < Number(process.env.HOLD_SETTLE_SEC || 4) * 1000) return;
  heldFlushing = true;
  try {
    while (heldOut.length && !talkWindow()) {
      const it = heldOut.shift();
      if (Date.now() - it.at > 2 * 3600e3) continue;
      try { await it.fn(); } catch (e) { console.warn('held item failed: ' + e.message); }
      await new Promise(r => setTimeout(r, 6000));
    }
  } finally { heldFlushing = false; windowEndedAt = 0; }
}, 1500);

function ask(text, opts = {}) {
  return new Promise(resolve => {
    queue.push({ text, opts, resolve });
    // A turn stuck for 4 minutes (a hung request) must not make Jarvis deaf for good: abandon it and start over with what is waiting.
    if (busy && busySince && Date.now() - busySince > 4 * 60e3) { console.error(`turn stuck for ${Math.round((Date.now() - busySince) / 1000)} s, abandoning it`); try { current?.interrupt?.(); } catch {} busy = false; draining = false; }
    if (!busy && !draining) drain();
  });
}
// Every turn is guarded: if run() throws anywhere (prompt building, a tool, a bad state value) the queue must keep going and he must be told,
// otherwise `busy` stays true and every later message waits forever (Jarvis "not listening" to voice AND text until a redeploy).
async function drain() {
  draining = true;
  try {
    while (queue.length) {
      const { text, opts, resolve } = queue.shift();
      busySince = Date.now();
      let out = '';
      try { out = await run(text, opts); }
      catch (e) {
        console.error('turn crashed:', e);
        busy = false; current = null; broadcast({ type: 'state', state: 'idle' });
        if (/ENOSPC/.test(String(e?.message || e))) { try { freeDisk('ENOSPC while thinking'); } catch {} out = 'The server disk filled up, sir. I am clearing old uploads now; ask me again in a moment.'; }
        else out = `Something broke while I was thinking, sir: ${String(e?.message || e).slice(0, 140)}. I am still here; try again.`;
        if (opts.origin === undefined || opts.origin === 'user') { broadcast({ type: 'say', text: out, speak: opts.spoken !== false }); try { recordFailure(text, String(e?.message || e)); } catch {} }
      }
      busySince = 0; resolve(out);
    }
  } finally { draining = false; busy = false; busySince = 0; }
}

async function run(text, { spoken = true, origin = 'user', label, forceMode } = {}) {
  busy = true;
  const mode = forceMode || pickMode(text, origin);
  if (!forceMode) {
    turn = { id: ++turnCounter, text, origin };
    broadcast({ type: 'log', role: origin, text: label || text });
  }
  const blocked = overBudget(mode);
  if (blocked) {
    busy = false;
    broadcast({ type: 'say', text: blocked, speak: spoken, fresh: true });
    return blocked;
  }
  broadcast({ type: 'state', state: 'thinking' });
  if (mode === 'work') broadcast({ type: 'activity', text: 'Workshop mode' });
  const talkLocal = mode === 'chat' && BRAIN === 'openrouter';
  console.log(`turn ${turn.id}: ${mode} mode (${mode === 'work' ? WORK_MODEL : talkLocal ? talkModel() : CHAT_MODEL})`);
  escalate = false;
  const now = new Date();
  // Always the user's own time zone (his phone's, else TZ, else Eastern): the server itself runs on UTC.
  const ownerTz = state.location?.tz || process.env.TZ || 'America/New_York';
  const clock = `\n\n# Right now\nLocal time: ${now.toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: ownerTz })} (${ownerTz}).`;
  const hud = `\nOn the HUD: ${Object.values(state.stats).map(s => `${s.label}=${s.value}${s.delta ? ` (${s.delta})` : ''}`).join('; ') || 'nothing yet'}.`;
  pruneFailures();
  const failed = state.failures.length
    ? `\nUnresolved failed commands (resolve_failure once done): ${state.failures.slice(-10).map(f => `[${f.id}] "${f.command}" (${f.reason})`).join('; ')}.`
    : '';

  const external = loadMcp();
  const mcpServers = mode === 'work'
    ? { dashboard, self: selfServer, failures: failuresServer, memory: memoryServer, ...external }
    : { dashboard, failures: failuresServer, memory: memoryServer, mode: modeServer, ...external };
  const persona = readText('persona.md');
  const allowed = [
    'mcp__dashboard', 'mcp__failures', 'mcp__memory',
    ...Object.keys(external).map(n => `mcp__${n}`),
    'WebSearch', 'WebFetch',
    ...(mode === 'work'
      ? ['mcp__self', 'TodoWrite',
         // file access stays inside Jarvis's workspace; code edits only inside ./self
         'Read(./**)', 'Glob(./**)', 'Grep(./**)',
         'Edit(./self/**)', 'Write(./self/**)', 'MultiEdit(./self/**)',
         ...(process.env.JARVIS_ALLOW_SHELL === '1' ? ['Bash'] : [])]
      : ['mcp__mode'])
  ];
  // Talk mode: short, lean prompt = fast and cheap. Workshop mode: full engineering prompt.
  const recent = state.history.filter(h => Date.now() - h.at < 6 * 3600_000).slice(-8)
    .map(h => `${h.role === 'user' ? 'User' : 'You'}: ${h.text}`).join('\n');
  // Fixed part (identical every request → the API bills repeats at a 90% discount) vs. changing part (sent with the question)
  const live = (clock + hud + failed + memoryContext() + headingContext() + presContext() + (recent && mode === 'chat' ? `\n\n# Recent conversation (for context)\n${recent}` : '')).trim();
  const promptWithContext = `<context>\n${live}\n</context>\n\n${text}`;
  const chatPrompt = chatSystemPrompt(persona);

  // Talk mode on OpenRouter (any model): our own tool loop, no Claude involved.
  if (talkLocal) return runTalk({ text, promptWithContext, chatPrompt, spoken, origin, label });

  let finalText = '';
  try {
    current = query({
      prompt: promptWithContext,
      options: {
        cwd: WORKSPACE,
        model: mode === 'work' ? WORK_MODEL : CHAT_MODEL,
        systemPrompt: mode === 'work' ? { type: 'preset', preset: 'claude_code', append: persona + '\n\nEach message starts with a <context> block (time, HUD, failed requests) supplied by the app, not typed by the user.' } : chatPrompt,
        ...(mode === 'chat' ? { thinking: { type: 'disabled' } } : {}),
        mcpServers,
        allowedTools: allowed,
        disallowedTools: ['Read(//proc/**)', 'Read(//sys/**)', 'Read(//etc/**)', 'Read(~/**)', 'Read(//root/**)'],
        permissionMode: 'dontAsk', // voice assistant can't click "approve": anything not listed above is denied
        // Talk: fresh every time (recent lines are in the prompt). Workshop: one session per self-change job only.
        resume: mode === 'work' && selfRepair.active() && state.workSessionId ? state.workSessionId : undefined,
        maxBudgetUsd: mode === 'work' ? WORK_BUDGET : CHAT_BUDGET,
        // Only send the built-in tools each mode actually uses (every tool description costs money on every request)
        tools: mode === 'work'
          ? ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'TodoWrite', 'WebSearch', 'WebFetch', ...(process.env.JARVIS_ALLOW_SHELL === '1' ? ['Bash'] : [])]
          : ['WebSearch', 'WebFetch'],
        ...(mode === 'work' ? { effort: 'medium' } : {}),
        maxTurns: mode === 'work' ? Number(process.env.JARVIS_MAX_TURNS || 60) : 12
      }
    });

    for await (const m of current) {
      if (m.type === 'system' && m.subtype === 'init') {
        const conn = (m.mcp_servers || []).map(s => ({ name: s.name, status: s.status }));
        broadcast({ type: 'connections', connections: conn });
      }
      if (m.type === 'assistant' && !m.parent_tool_use_id) {
        for (const b of m.message?.content || []) {
          if (b.type === 'tool_use') console.log(`  tool: ${b.name}`);
          if (b.type === 'tool_use' && !['ToolSearch', 'TodoWrite'].includes(b.name)) {
            broadcast({ type: 'activity', text: prettyTool(b.name, b.input) });
          }
        }
      }
      if (m.type === 'result') {
        if (mode === 'work' && m.session_id) { state.workSessionId = m.session_id; saveState(); }
        const s2 = addSpend(m.total_cost_usd, mode === 'work' ? 'work' : 'talk');
        const u = m.usage || {};
        console.log(`  cost: $${(m.total_cost_usd || 0).toFixed(4)} (${mode}) · in ${u.input_tokens || 0} + cached ${u.cache_read_input_tokens || 0} + cache-write ${u.cache_creation_input_tokens || 0} · today $${s2.usd.toFixed(2)} of $${DAILY_BUDGET}`);
        broadcast({ type: 'spend', turn: m.total_cost_usd || 0, today: s2.usd, limit: DAILY_BUDGET });

        if (m.subtype === 'success') finalText = m.result || '';
        else if (m.subtype === 'error_max_budget_usd') finalText = mode === 'work'
          ? 'That job hit its cost limit before I finished, sir. Say "continue" if you want me to keep going.'
          : 'That one got too expensive for a quick answer, sir. Try asking it more simply.';
        else { finalText = 'I ran into a problem finishing that, sir. Check the log.'; if (origin === 'user') recordFailure(text, m.subtype); }
        broadcast({ type: 'meta', cost: m.total_cost_usd, ms: m.duration_ms });
      }
    }
  } catch (err) {
    console.error(err);
    finalText = /auth|api key|login/i.test(String(err))
      ? 'I cannot reach my brain, sir. The Anthropic key or Claude login needs attention.'
      : `Something went wrong: ${String(err.message || err).slice(0, 160)}`;
    if (origin === 'user') recordFailure(text, String(err.message || err));
    // a bad resume id shouldn't brick the assistant
    if (/session|resume/i.test(String(err))) { state.sessionId = null; saveState(); }
  } finally {
    current = null;
    busy = false;
  }

  // Talk mode handed this request to workshop mode: run the same request again there.
  if (escalate && mode === 'chat') return run(text, { spoken, origin, label, forceMode: 'work' });
  if (origin === 'user') { remember('user', text); remember('jarvis', finalText); }

  // Plain-English versions of common failures
  if (/credit balance is too low/i.test(finalText)) finalText = mode === 'work' && BRAIN === 'openrouter'
    ? 'That needed my workshop, sir, the part that changes my own code. It runs on Anthropic, and that account is out of credit. Everyday questions still work.'
    : 'I am out of Anthropic credit, sir. Top it up at console dot anthropic dot com, billing.';

  broadcast({ type: 'say', text: finalText, speak: spoken });
  return finalText;
}

// ---------- talk brain on OpenRouter ----------
// BRAIN=openrouter (default once OPENROUTER_API_KEY is set) or BRAIN=claude (the old Haiku path).
// Workshop mode (self-repair) always stays on Claude.
const BRAIN = (process.env.BRAIN || (process.env.OPENROUTER_API_KEY || process.env.BRAIN_API_KEY ? 'openrouter' : 'claude')).toLowerCase();
const TALK = brainConfig(); setKeyNote(TALK);
state.watchlist ||= [];
state.watchlist = [...new Set(state.watchlist.map(i => (i === 'night' || i === 'midnight') ? 'midnight-3' : i))];   // NIGHT = Midnight on Cardano = CoinGecko id "midnight-3" ("night" has no data, "midnight" is a Polygon meme coin)
if (!state.watchlist.includes('midnight-3') && !state.nightSeeded) { state.watchlist.push('midnight-3'); state.nightSeeded = true; }   // NIGHT is a coin, not a stock
Object.assign(handlers, {
  crypto_scan: async ({ top } = {}) => {
    try {
      const r = await crypto_.scan({ top, watch: state.watchlist });
      return `${JSON.stringify(r)}\n\n${crypto_.PLAYBOOK}\n\n${news.AUTO_NEWS}`;
    } catch (e) { return `Could not get market data: ${e.message}. Tell the user plainly and call note_failure.`; }
  },
  crypto_trending: async () => {
    try { return JSON.stringify(await crypto_.trending()); }
    catch (e) { return `Could not get trending coins: ${e.message}.`; }
  },
  crypto_watch: async ({ action, ids = [] }) => {
    let clean = ids.map(i => String(i).toLowerCase().trim()).filter(i => /^[a-z0-9-]{1,60}$/.test(i));
    if (action === 'add') {   // symbols like NIGHT are not CoinGecko ids: look each one up so the watch row gets real data
      const found = [], missed = [];
      for (const q of clean) { try { const r = await crypto_.resolveId(q); if (r) found.push(r.id); else missed.push(q); } catch (e) { missed.push(q); if (/rate limiting/i.test(e.message)) return e.message; } }
      clean = found; if (missed.length && !found.length) return `CoinGecko has no coin matching ${missed.join(', ')}.`;
    }
    if (action === 'add') state.watchlist = [...state.watchlist.filter(x => !clean.includes(x)), ...clean].slice(-25);   // newest adds always kept (slice(0,25) silently dropped them on a full list)
    if (action === 'remove') state.watchlist = state.watchlist.filter(i => !clean.includes(i));
    if (action === 'remove') for (const i of clean) delete state.cEntry[i];
    if (action === 'add') { try { for (const c of await crypto_.byIds(clean)) cryptoDefaults(c.id, c.symbol, c.price); } catch (e) { console.warn('crypto entry', e.message); } }   // entry defaults to today's price, stop computed from it
    saveState(); cgPx.at = 0; broadcast(watchlistMsg(true));
    return `Watchlist: ${state.watchlist.join(', ') || 'empty'}.`;
  }
});

Object.assign(handlers, {
  ticker_news: async ({ symbol, kind }) => {
    const p = news.plan(symbol, kind);
    return p ? JSON.stringify(p) : 'Which ticker or coin?';
  }
});

Object.assign(handlers, {
  chart_read: async ({ symbol, timeframe }) => {
    try { return JSON.stringify({ ...(await chart.read({ symbol, timeframe })), newsStep: news.AUTO_NEWS }); }
    catch (e) { return `Could not read the chart: ${e.message} Tell the user plainly.`; }
  }
});

Object.assign(handlers, {
  market_outlook: async ({ symbol }) => {
    try { return JSON.stringify(await outlook({ symbol })); }
    catch (e) { return `Could not build the outlook: ${e.message} Tell the user plainly.`; }
  }
});

// Trading (Alpaca). Guardrails: propose -> Owner confirms in a LATER user turn; per-order and per-day caps; PAPER unless ALPACA_LIVE=1.
state.tradeLog ||= [];
let pendingTrade = null;
// Buy offers staged by alerts: a BUY-WATCH or dip alert leaves a $50 offer ready, so "buy it" is one step from the confirm.
// An offer never trades by itself: it only tells Jarvis what he can propose; the user must still say confirm.
let armedBuys = []; const ARM_MS = 60 * 60e3, ARM_DOLLARS = Math.min(50, Number(process.env.TRADE_MAX_ORDER || 50));
function armBuy(symbol, title, price) {
  const sym = trade.normSymbol(symbol); if (!sym) return;
  armedBuys = armedBuys.filter(a => a.symbol !== sym && Date.now() - a.at < ARM_MS);
  armedBuys.push({ symbol: sym, title, price, dollars: ARM_DOLLARS, at: Date.now() }); armedBuys = armedBuys.slice(-5);
}
const isCrypto_ = s => /\/USD$/.test(s);
const tradeFail = e => `Trading problem: ${e.message} Tell the user plainly.`;
const spentToday = () => { const d = new Date().toDateString(); return state.tradeLog.filter(t => new Date(t.at).toDateString() === d && t.side === 'buy').reduce((a, t) => a + t.dollars, 0); };
Object.assign(handlers, {
  trade_status: async () => {
    try { return JSON.stringify({ account: await trade.account(), positions: await trade.positions(), openOrders: await trade.orders(), spentTodayOnBuys: spentToday(), limits: { perOrder: trade.MAX_ORDER, perDay: trade.MAX_DAY } }); }
    catch (e) { return tradeFail(e); }
  },
  trade_quote: async ({ symbol }) => { try { return JSON.stringify(await trade.quote(symbol)); } catch (e) { return tradeFail(e); } },
  trade_propose: async ({ symbol, side, dollars, shares, wholeShares }) => {
    if (!turn || turn.origin !== 'user') return 'Refused: trades can only be proposed when the user asks, never from a scheduled or system task.';
    const s = trade.normSymbol(symbol); if (!s) return 'Unrecognised symbol.';
    const byShares = shares != null || wholeShares;
    if (!byShares && dollars == null) return 'Give either dollars, a share count (shares), or wholeShares=true.';
    try {
      const q = await trade.quote(s);
      const nm = await trade.assetName(s);
      const spelled = s.replace('/USD', '').split('').join('-');
      const left = Math.max(0, trade.MAX_DAY - spentToday());
      let qty = null;
      if (byShares) {
        if (!(q.price > 0)) return 'Could not get a price for that symbol, so I cannot size a share order.';
        const cap = side === 'buy' ? Math.min(trade.MAX_ORDER, left) : trade.MAX_ORDER;
        if (shares != null) {
          qty = isCrypto_(s) ? Math.round(shares * 1e6) / 1e6 : Math.floor(shares + 1e-9);
          if (!(qty > 0)) return 'Share orders must be at least one whole share.';
        } else {
          qty = Math.floor(cap / q.price + 1e-9);
          if (qty < 1) return `Refused: one share of ${s} is about $${q.price}, over the $${cap} I can use on this order, so not even one whole share fits. Tell the user.`;
        }
        dollars = Math.round(qty * q.price * 100) / 100;
      } else dollars = Math.round(dollars * 100) / 100;
      if (dollars > trade.MAX_ORDER) return `Refused: about $${dollars} is over the $${trade.MAX_ORDER} per-order limit. Tell the user; the limit is TRADE_MAX_ORDER.`;
      if (side === 'buy' && spentToday() + dollars > trade.MAX_DAY) return `Refused: would pass the $${trade.MAX_DAY} daily buy limit ($${spentToday()} used).`;
      pendingTrade = { symbol: s, side, dollars, qty, price: q.price, turnId: turn.id, at: Date.now() };
      const what = qty ? `${side} ${qty} whole share${qty === 1 ? '' : 's'} of ${s}` : `${side} $${dollars} of ${s}`;
      return `PENDING (not placed): ${what}${nm ? ' (' + nm + ')' : ''} at about $${q.price}${qty ? ', roughly $' + dollars + ' in total' : ''}. Read it back with the company name and the ticker spelled out letter by letter (${spelled}) so he can catch a misheard ticker, then ask him to say confirm.`;
    } catch (e) { return tradeFail(e); }
  },
  trade_confirm: async () => {
    if (!pendingTrade) return 'Nothing pending.';
    if (!turn || turn.origin !== 'user' || turn.id <= pendingTrade.turnId) return 'Refused: he has not confirmed yet. Ask him to say confirm.';
    if (Date.now() - pendingTrade.at > 120000) { pendingTrade = null; return 'That proposal expired (2 minutes). Propose again.'; }
    const t = pendingTrade; pendingTrade = null;
    try {
      const o = await trade.place(t);
      state.tradeLog.push({ ...t, orderId: o.id, status: o.status, mode: trade.mode(), at: new Date().toISOString() }); state.tradeLog = state.tradeLog.slice(-200); saveState();
      return t.qty ? `Placed: ${t.side} ${t.qty} share${t.qty === 1 ? '' : 's'} of ${t.symbol}, status ${o.status}.` : `Placed: ${t.side} $${t.dollars} ${t.symbol}, status ${o.status}.`;
    } catch (e) { return tradeFail(e); }
  },
  armed_buys: async () => {
    const now = Date.now(); armedBuys = armedBuys.filter(a => now - a.at < ARM_MS);
    if (!armedBuys.length) return 'No buy offers are ready. No recent alert has one.';
    const left = Math.max(0, trade.MAX_DAY - spentToday());
    return JSON.stringify({ offers: armedBuys.map(a => ({ symbol: a.symbol, alert: a.title, alertPrice: a.price, minutesAgo: Math.round((now - a.at) / 60000), dollars: Math.min(a.dollars, trade.MAX_ORDER, left) })), dailyBuyLeft: left, guide: 'He is answering a buy alert. Take the newest offer unless he named a symbol; call trade_propose with the offer dollars (he can ask for another multiple of 50 up to the per-order limit), then read it back and wait for confirm in his NEXT message. If dailyBuyLeft is 0 say the daily limit is used.' });
  },
  trade_cancel: async ({ all } = {}) => {
    pendingTrade = null; pendingStop = null;
    try { return all ? await trade.cancelAll() : 'Pending trade cancelled.'; } catch (e) { return tradeFail(e); }
  }
});
// Resting broker stop orders. Same guardrail as trades: propose -> Owner says confirm in a LATER user turn -> execute. Sell side, whole shares.
let pendingStop = null;
const stopDesc = o => o.type === 'trailing_stop' ? `trailing stop ${o.trailPercent ? o.trailPercent + '%' : '$' + o.trailPrice} trail${o.stopPrice ? ', now at ' + fmtP(o.stopPrice) : ''}` : `${o.type === 'stop_limit' ? 'stop-limit' : 'fixed stop'} at ${fmtP(o.stopPrice)}`;
const spellSym = s => s.replace('/USD', '').split('').join('-');
const stopFail = (cmd, e) => { const why = trade.stopError(e); recordFailure(cmd, 'broker rejected: ' + why.slice(0, 200)); return `The broker rejected it: ${why} Tell the user this reason plainly. It is logged as a failed command.`; };
const stopCannot = (cmd, why) => { recordFailure(cmd, why.slice(0, 200)); return `CANNOT: ${why} Tell the user this plainly. It is logged as a failed command.`; };
Object.assign(handlers, {
  stop_list: async () => {
    try {
      const [st, pos] = await Promise.all([trade.stopOrders(), trade.positions()]);
      const covered = new Set(st.map(o => o.symbol));
      return JSON.stringify({ restingStops: st.map(o => ({ symbol: o.symbol, spelled: spellSym(o.symbol), shares: o.qty, type: o.type, stopPrice: o.stopPrice ?? null, trailPercent: o.trailPercent ?? null, trailPrice: o.trailPrice ?? null, highWaterMark: o.hwm ?? null, summary: stopDesc(o) })), heldWithoutBrokerStop: pos.filter(p => !covered.has(p.symbol) && !isDustVal(p.value)).map(p => p.symbol), guide: 'These are real orders resting at the broker, separate from the alert levels. If none, say there are no resting stops.' });
    } catch (e) { return `Could not read the stop orders: ${trade.stopError(e)} Tell the user plainly.`; }
  },
  stop_propose: async ({ action, symbol, kind, stopPrice, trailPercent, trailPrice }) => {
    if (!turn || turn.origin !== 'user') return 'Refused: stop orders can only be changed when the user asks, never from a scheduled or system task.';
    const s = trade.normSymbol(symbol); if (!s) return 'Unrecognised symbol. Ask him to spell it.';
    const cmd = `${action} stop on ${s}${stopPrice ? ' at ' + stopPrice : ''}${trailPercent ? ' trail ' + trailPercent + '%' : ''}${trailPrice ? ' trail $' + trailPrice : ''}`;
    try {
      const existing = (await trade.stopOrders()).filter(o => o.symbol === s);
      if (action === 'set') {
        if (existing.length) return `There is already a resting ${stopDesc(existing[0])} on ${s}. Offer to amend it instead (stop_propose action amend), or cancel it first.`;
        kind ||= (trailPercent || trailPrice) ? 'trailing' : 'stop';
        if (kind === 'trailing' && !(trailPercent || trailPrice)) return 'A trailing stop needs a trail percent or a trail amount in dollars. Ask him which.';
        if (kind === 'trailing' && trailPercent && trailPrice) return 'Give either a trail percent or a trail amount, not both. Ask him which.';
        if (kind === 'stop' && !stopPrice) return 'A fixed stop needs a stop price. Ask him for the level.';
        if (trailPercent && trailPercent >= 50) return 'A trail of 50% or more looks like a mistake. Ask him to repeat the percent.';
        const c = await trade.stopCheck(s);
        if (!c.ok) return stopCannot(cmd, c.reason);
        if (kind === 'trailing' && c.crypto) return stopCannot(cmd, `${s} is crypto, and the broker does not offer trailing stops on crypto. A fixed stop-limit order is possible instead.`);
        const q = await trade.quote(s); const px = q.price;
        if (kind === 'stop' && px && stopPrice >= px) return `Refused: a sell stop at ${stopPrice} must sit under the current price ${fmtP(px)}. Ask him to confirm the level.`;
        if (kind === 'trailing' && trailPrice && px && trailPrice >= px) return `Refused: a $${trailPrice} trail is not under the current price ${fmtP(px)}. Ask him to repeat the amount.`;
        const nm = await trade.assetName(s);
        pendingStop = { action, symbol: s, qty: c.qty, kind, stopPrice, trailPercent, trailPrice, turnId: turn.id, at: Date.now() };
        const what = kind === 'trailing' ? `trailing stop, trail ${trailPercent ? trailPercent + ' percent' : '$' + trailPrice}` : `${c.crypto ? 'stop-limit' : 'fixed stop'} at ${stopPrice}`;
        return `PENDING (not placed): ${what} on ${c.qty} ${c.crypto ? '' : 'share' + (c.qty === 1 ? '' : 's') + ' '}of ${s}${nm ? ' (' + nm + ')' : ''}, good till cancelled; price now about ${fmtP(px)}.${c.note ? ' Note: ' + c.note : ''} Read it back with the ticker spelled letter by letter (${spellSym(s)}), the quantity, the stop type and the stop level or trail percent, then ask him to say confirm.`;
      }
      if (!existing.length) return `There is no resting stop order on ${s}. Say so plainly${action === 'amend' ? '; offer to set one' : ''}.`;
      if (existing.length > 1) return `There are ${existing.length} stop orders on ${s}: ${existing.map(stopDesc).join('; ')}. Ask which one.`;
      const o = existing[0];
      if (action === 'cancel') {
        pendingStop = { action, symbol: s, orderId: o.id, desc: stopDesc(o), qty: o.qty, turnId: turn.id, at: Date.now() };
        return `PENDING (not cancelled): cancel the ${stopDesc(o)} on ${o.qty} shares of ${s}. After that, nothing rests at the broker for ${s}. Read it back with the ticker spelled out (${spellSym(s)}), then ask him to say confirm.`;
      }
      // amend
      if (o.type === 'trailing_stop') {
        if (!(trailPercent || trailPrice)) return `The stop on ${s} is a trailing stop (${stopDesc(o)}). To change it give a new trail percent or amount; to make it a fixed stop it has to be cancelled and set again.`;
      } else {
        if (!stopPrice) return `The stop on ${s} is a fixed stop (${stopDesc(o)}). Give the new stop price; to make it trailing it has to be cancelled and set again.`;
        const px = (await trade.quote(s)).price; if (px && stopPrice >= px) return `Refused: a sell stop at ${stopPrice} must sit under the current price ${fmtP(px)}. Ask him to confirm the level.`;
      }
      pendingStop = { action, symbol: s, orderId: o.id, desc: stopDesc(o), qty: o.qty, stopPrice, trailPercent, trailPrice, limit: o.type === 'stop_limit', turnId: turn.id, at: Date.now() };
      return `PENDING (not changed): amend the ${stopDesc(o)} on ${o.qty} shares of ${s} to ${trailPercent ? 'trail ' + trailPercent + ' percent' : trailPrice ? 'trail $' + trailPrice : 'stop at ' + stopPrice}. Read it back with the ticker spelled out (${spellSym(s)}), the quantity, the stop type and the new level, then ask him to say confirm.`;
    } catch (e) { return stopFail(cmd, e); }
  },
  stop_confirm: async () => {
    if (!pendingStop) return 'No stop change is pending.';
    if (!turn || turn.origin !== 'user' || turn.id <= pendingStop.turnId) return 'Refused: he has not confirmed yet. Ask him to say confirm.';
    if (Date.now() - pendingStop.at > 120000) { pendingStop = null; return 'That proposal expired (2 minutes). Propose again.'; }
    const t = pendingStop; pendingStop = null;
    const cmd = `${t.action} stop on ${t.symbol}`;
    try {
      let msg;
      if (t.action === 'set') { const o = await trade.placeStop(t); msg = `Placed: ${t.kind === 'trailing' ? 'trailing stop' : 'stop'} on ${t.qty} ${t.symbol}, order status ${o.status}.`; }
      else if (t.action === 'amend') { const o = await trade.amendStop(t.orderId, { ...t, limitPrice: t.limit && t.stopPrice ? +(t.stopPrice * 0.99).toPrecision(6) : undefined }); msg = `Amended: stop on ${t.symbol}, order status ${o.status}.`; }
      else { await trade.cancelOrder(t.orderId); msg = `Cancelled: the stop on ${t.symbol}. Nothing rests at the broker for it now.`; }
      state.tradeLog.push({ ...t, kind: 'stop-' + t.action, at: new Date().toISOString() }); state.tradeLog = state.tradeLog.slice(-200); saveState();
      watchTick().catch(() => {});
      return msg;
    } catch (e) { return stopFail(cmd, e); }
  }
});
// Free market-data feeds (Finnhub, Twelve Data, Financial Modeling Prep). Analysis only.
state.coinIds ||= {}; for (const [k, v] of Object.entries(state.coinIds)) crypto_.learnCoin(k, v);
// A ticker the stock feeds do not know: look it up as a coin on CoinGecko (exact symbol match), remember it, and return its quote.
async function coinFallback(symbol) {
  const q = String(symbol || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase(); coinFallback.err = null; if (!q) return null;
  for (let i = 0; i < 2; i++) {
    try {
      const known = crypto_.coinIdFor(q);   // already learned (or built in, e.g. NIGHT): use it; resolveId returns the id as its symbol for these
      const r = known ? { id: known, name: q, symbol: q } : await crypto_.resolveId(q);
      if (!r || String(r.symbol || '').toUpperCase() !== q) { coinFallback.err = 'notfound'; return null; }
      crypto_.learnCoin(q, r.id); state.coinIds[q] = r.id; saveState();
      let c = null; try { c = (await crypto_.byIds([r.id]))[0]; } catch {}   // price is optional: the watch list gets it from Kraken/CoinGecko later
      return { symbol: q, name: r.name || q, ...(c || {}), id: r.id, kind: 'crypto', source: 'CoinGecko' };
    } catch (e) { coinFallback.err = e.message; if (i) return null; await new Promise(res => setTimeout(res, 2000)); }
  }
  return null;
}
const mdFail = e => `Market data problem: ${e.message}. Tell the user plainly; if a key is missing say which one.`;
Object.assign(handlers, {
  stock_quote: async ({ symbol }) => { const cid = crypto_.coinIdFor(symbol); if (cid) { try { const c = (await crypto_.byIds([cid]))[0]; return c ? JSON.stringify({ ...c, kind: 'crypto', source: 'CoinGecko' }) : 'CoinGecko has no quote for ' + symbol + ' right now.'; } catch (e) { return `Could not get ${symbol} from CoinGecko: ${e.message}`; } } try { return JSON.stringify(await md.quote(symbol)); } catch (e) { const c = await coinFallback(symbol); return c ? JSON.stringify(c) : mdFail(e); } },
  stock_fundamentals: async ({ symbol }) => { try { return JSON.stringify(await md.fundamentals(symbol)); } catch (e) { return mdFail(e); } },
  stock_news: async ({ symbol }) => { try { return JSON.stringify(await md.news(symbol)); } catch (e) { return mdFail(e); } },
  stock_earnings: async ({ symbol }) => { try { return JSON.stringify(await md.earnings(symbol)); } catch (e) { return mdFail(e); } },
  data_feeds: async () => JSON.stringify(md.status())
});
// Calendar: what each colour means is saved in state.calendarColors ({ "6": "install job", "default": "personal" }).
state.calendarColors ||= {};
try { if (!Object.keys(state.calendarColors).length && process.env.CALENDAR_COLOR_MEANINGS) state.calendarColors = JSON.parse(process.env.CALENDAR_COLOR_MEANINGS); } catch {}
const calFail = e => `Calendar problem: ${e.message} Tell the user plainly and call note_failure.`;
Object.assign(handlers, {
  calendar_events: async a => {
    try {
      const r = await cal.list(a, state.calendarColors);
      console.log(`calendar_events asked ${JSON.stringify(a)} -> ${r.from}..${r.to}, ${r.count} events`);
      const by = {};
      for (const e of r.events) { const k = e.meaning || `${e.color} (no meaning saved yet)`; by[k] = (by[k] || 0) + 1; }
      return JSON.stringify({ ...r, countsByMeaning: by });
    } catch (e) { return calFail(e); }
  },
  calendar_colors: async ({ action, colorId, meaning }) => {
    try {
      if (action === 'set') {
        const id = colorId && /^(default|none)$/i.test(colorId) ? 'default' : cal.parseColor(colorId);
        if (!id || !meaning) return 'Need a valid colour (name or 1 to 11, or default) and a meaning.';
        state.calendarColors[id] = String(meaning).slice(0, 60); saveState();
        return `Saved: ${cal.colorName(id === 'default' ? '' : id)} means "${state.calendarColors[id]}".`;
      }
      if (action === 'survey') return JSON.stringify({ colours: await cal.colorSurvey(60, state.calendarColors), saved: state.calendarColors, palette: cal.COLORS });
      return JSON.stringify({ saved: Object.fromEntries(Object.entries(state.calendarColors).map(([k, m]) => [`${cal.colorName(k === 'default' ? '' : k)} (${k})`, m])) });
    } catch (e) { return calFail(e); }
  },
  calendar_add: async a => { try { return JSON.stringify(await cal.add(a)); } catch (e) { return calFail(e); } },
  calendar_update: async a => { try { return JSON.stringify(await cal.update(a)); } catch (e) { return calFail(e); } }
});
const TALK_TOOLS = [...HUD_TOOLS, ...FAILURE_TOOLS, ...MEMORY_TOOLS, ...MODE_TOOLS, ...CRYPTO_TOOLS, ...PHONE_TOOLS, ...CALENDAR_TOOLS, ...MUSIC_TOOLS, ...MAINT_TOOLS, ...DEV_TOOLS, ...TRADE_TOOLS, ...CHART_TOOLS, ...SIGNAL_TOOLS, ...NEWS_TOOLS, ...OUTLOOK_TOOLS, ...MARKETDATA_TOOLS, ...SOCIAL_TOOLS, ...MEDIA_TOOLS, ...LIGHT_TOOLS, ...ELIS_TOOLS, ...companionsMod.COMPANION_TOOLS];
// A model picked on the /bench page overrides TALK_MODEL until the next redeploy wipes data/
const talkModel = () => state.talkModel || TALK.model;

let lastSocialReq = '';
async function runTalk({ text, promptWithContext, chatPrompt, spoken, origin, label }) {
  if (/^Social post:/i.test(text)) lastSocialReq = text; // kept on the draft so Try again can re-run it
  const ac = new AbortController();
  current = { interrupt: async () => ac.abort() };
  let r;
  try {
    r = await talk({
      cfg: { ...TALK, model: talkModel() },
      system: chatPrompt,
      prompt: promptWithContext,
      tools: TALK_TOOLS,
      budgetUsd: CHAT_BUDGET,
      maxRounds: /^Social (post|revise):/i.test(text) ? 14 : 6, // the social flow is describe, edit, draft: more steps than a normal question
      signal: ac.signal,
      onTool: (name, args) => { console.log(`  tool: ${name}`); if (!name.startsWith('openrouter')) broadcast({ type: 'activity', text: prettyTool(name, args) }); },
      run: async (name, args) => {
        if (name === 'use_workshop') { await handlers.use_workshop(); return { text: 'Switching to workshop mode.', stop: true }; }
        if (!handlers[name]) return `Unknown tool ${name}.`;
        const out = await handlers[name](args);
        if (/^(media|social)_/.test(name)) console.log(`  tool result ${name}: ${String(out && out.text || out).replace(/\s+/g, ' ').slice(0, 220)}`);
        return out;
      }
    });
  } finally {
    current = null;
    busy = false;
  }
  const s2 = addSpend(r.cost, 'talk');
  console.log(`  cost: $${r.cost.toFixed(5)} (talk · ${r.model}) · in ${r.usage.in} (cached ${r.usage.cached}) + out ${r.usage.out} · ${r.ms} ms · ${r.rounds} round(s) · today $${s2.usd.toFixed(3)} of $${DAILY_BUDGET} · month $${spendMonth().usd.toFixed(2)} of $${MONTHLY_BUDGET}`);
  broadcast({ type: 'spend', turn: r.cost, today: s2.usd, limit: DAILY_BUDGET });
  broadcast({ type: 'meta', cost: r.cost, ms: r.ms });

  if (escalate) return run(text, { spoken, origin, label, forceMode: 'work' });
  let finalText = r.text || (r.error ? 'I ran into a problem finishing that, sir. Check the log.' : 'I did not get an answer back from my brain on that one, sir. Please ask me again.');
  if (r.error && r.error !== 'aborted') { console.warn(`  talk error: ${r.error}`); if (origin === 'user') recordFailure(text, r.error); }
  if (origin === 'user') { remember('user', text); remember('jarvis', finalText); }
  broadcast({ type: 'say', text: finalText, speak: spoken, fresh: origin === 'user' || r.error || !r.text });   // an answer to his own command is never dropped as a repeat
  return finalText;
}

function prettyTool(name, input) {
  const n = name.replace(/^mcp__/, '').replace(/__/g, ' › ');
  if (name === 'WebSearch') return `Searching the web: ${input?.query ?? ''}`;
  if (name === 'use_workshop') return 'Workshop mode';
  if (name === 'WebFetch') return `Reading ${input?.url ?? 'a page'}`;
  if (name.startsWith('mcp__dashboard')) return `Updating HUD`;
  return `Using ${n}`;
}

// ---------- greetings & briefings ----------
// Opening the app or saying "wake up" costs nothing: a local greeting, no AI call.
// The AI briefing (config/briefing.md) runs only on request ("brief me") or on the optional schedule.
// Weather via Open-Meteo (free, no key). Default location Harrington, DE; override with WEATHER_LAT / WEATHER_LON.
const WX_KINDS = c => c === 0 ? 'clear' : c <= 3 ? 'cloudy' : c <= 48 ? 'foggy' : c <= 57 ? 'drizzling' : c <= 67 ? 'raining' : c <= 77 ? 'snowing' : c <= 82 ? 'raining' : c <= 86 ? 'snowing' : 'stormy';
const WX_NOW = { clear: 'clear', cloudy: 'cloudy', foggy: 'foggy', drizzling: 'drizzling', raining: 'raining', snowing: 'snowing', stormy: 'stormy' };
const US_TZ = /^(America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Juneau|Adak|Indiana|Kentucky|Menominee|North_Dakota)|Pacific\/Honolulu)/;
// Position: the phone's last reported location (sent when the app opens), else WEATHER_LAT/LON, else Harrington DE.
const wxPlace = () => state.location?.lat != null
  ? { lat: state.location.lat, lon: state.location.lon, live: true }
  : { lat: process.env.WEATHER_LAT || '38.92', lon: process.env.WEATHER_LON || '-75.57', live: false };
async function wxFetch(days = 1) {
  const { lat, lon } = wxPlace();
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=${Math.max(1, Math.min(7, days))}&timezone=auto`, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('weather ' + r.status);
  const j = await r.json();
  const f = US_TZ.test(j.timezone || '');
  if (f) { // ask again in Fahrenheit/mph for US timezones
    const r2 = await fetch(r.url + '&temperature_unit=fahrenheit&wind_speed_unit=mph', { signal: AbortSignal.timeout(6000) }).catch(() => null);
    if (r2?.ok) { const j2 = await r2.json(); j2.timezone = j.timezone; j2.__f = true; return j2; }
  }
  j.__f = false; return j;
}
async function currentWeather() {
  const j = await wxFetch(1);
  if (j.timezone && state.location) state.location.tz = j.timezone;
  return { kind: WX_KINDS(j.current.weather_code), temp: Math.round(j.current.temperature_2m), unit: j.__f ? 'degrees' : 'degrees Celsius' };
}
// ---------- places & random contextual reminders ----------
// Places are named by voice ("this is the Camden house") and stored with the phone's position. Reminders sit in a bucket, each tied
// to optional triggers (place, time of day, weekdays). They are checked on app open and now and then while the app is open,
// with a dice roll and a cooldown, so they never feel scheduled.
state.places ||= []; state.reminders ||= [];
const km = (a, b) => { const R = 6371, r = x => x * Math.PI / 180, dl = r(b.lat - a.lat), dn = r(b.lon - a.lon);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const nowCtx = () => {
  const tz = state.location?.tz || process.env.TZ || 'America/New_York';
  const d = new Date();
  const h = Number(d.toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }));
  const wd = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: tz });
  return { tod: h < 5 ? 'night' : h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night', weekend: wd === 'Sat' || wd === 'Sun', h, wd, tz,
    day: d.toLocaleDateString('en-CA', { timeZone: tz }) };
};
const currentPlace = () => {
  const L = state.location; if (!L || Date.now() - Date.parse(L.at) > 6 * 3600e3) return null;
  let best = null;
  for (const p of state.places) { const d = km(L, p) * 1000; if (d <= (p.radius || 150) && (!best || d < best.d)) best = { ...p, d }; }
  return best;
};
const placeKey = n => String(n || '').toLowerCase().trim().replace(/^the\s+/, '').replace(/[^a-z0-9]/g, ''); // "the shop" = "shop"
function pickReminder(roll = Math.random) {
  const pl = currentPlace(), c = nowCtx(), now = Date.now();
  const ok = state.reminders.filter(r => r.on !== false
    && placeOk(r, pl)
    && (!r.time || r.time === c.tod)
    && (!r.days || (r.days === 'weekends') === c.weekend)
    && (!r.lastShown || now - r.lastShown > (r.cooldownHours ?? 20) * 3600e3));
  // contextual ones (tied to a place or time) get rolled by their own chance; one at most per check
  for (const r of ok.sort(() => roll() - .5)) if (roll() * 100 < (r.chance ?? 40)) {
    r.lastShown = now;
    state.pendingQ = r.kind === 'question' ? { id: r.id, at: now } : null;
    saveState(); return r;
  }
  return null;
}
// trigger "at" (default): only while inside the place's perimeter. "away": only while NOT there (fresh location needed).
function placeOk(r, pl) {
  if (r.kind === 'bring' || ['arrive', 'leave', 'heading'].includes(r.trigger)) return false; // those fire on arrive/leave/heading events, not at random
  if (!r.place) return true;
  const here = pl && placeKey(pl.name) === placeKey(r.place);
  if (r.trigger !== 'away') return !!here;
  const L = state.location, known = state.places.some(p => placeKey(p.name) === placeKey(r.place));
  return known && !here && L && Date.now() - Date.parse(L.at) < 30 * 60e3;
}
// Pop-up panels never appear on their own. They are held until Jarvis asks "want to see it?" and the user says yes (anything else = no).
const heldPanels = {};
function holdPanel(id, panel) { heldPanels[id] = { id, ...panel, heldAt: Date.now() }; }
const PANEL_YES = /^(yes|yeah|yea|yep|yup|ya|sure|ok|okay|please|go ahead|show( it| me| them)?|do it|put it up|pull it up|let s see|let me see|why not|absolutely|of course|definitely|sounds good|affirmative)\b/;
async function panelAnswer(text) {
  const held = Object.values(heldPanels).filter(h => Date.now() - h.heldAt < 10 * 60e3);
  if (!held.length) { for (const k in heldPanels) delete heldPanels[k]; return false; }
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  for (const k in heldPanels) delete heldPanels[k];   // default is no: whatever he says next, the held panel is dropped
  if (t.split(' ').length > 6 || !PANEL_YES.test(t)) return false;
  for (const h of held) state.panels[h.id] = { id: h.id, title: h.title, body: h.body, updatedAt: new Date().toISOString() };
  saveState(); broadcast({ type: 'panels', panels: state.panels });
  const reply = 'Putting it on screen, sir.';
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
// "I'm at / just got to / arrived at <saved place>": an arrival. Clears the open departure question, applies the same effects as a GPS
// arrival (bring items cleared, arrive items) and never says safe travels. Statements of heading/leaving are not matched.
const ARRIVE_RE = /\b(?:i'?m|im|i am|we'?re|we are|i have|i'?ve|ive|just|now)?\s*(?:now |just |finally )?(?:arrived(?: at| in)?|got to|made it to|pulled (?:in|into|up (?:at|to))|here at|over at|back at|(?:am |are )?(?:at|in))\s+(?:the\s+)?(.+?)(?:\s+now|\s+again)?$/;
async function arrivalStatement(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '').replace(/^(?:no|nope|nah|yeah|yes|well|actually|um|uh|okay|ok)\s+/, '');
  if (t.split(' ').length > 12 || /\b(?:leaving|headed|heading|going|on my way|about to)\b/.test(t) || /\?$/.test(String(text).trim())) return false;
  const m = t.match(ARRIVE_RE); if (!m) return false;
  const pl = findPlace(m[1].replace(/^(?:the )?/, '')); if (!pl) return false;
  state.pendingQ = null; state.heading = null; state.trip = null; state.corrected = Date.now(); if (state.lastCheck) state.lastCheck.answered = true; if (state.departed) state.departed.answered = true;
  const line = await varyLine('arrive', navArrive(pl) || `Noted, sir. You are at ${pl.name}.`); saveState();
  broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', line); broadcast({ type: 'say', text: line, speak: true });
  return true;
}
// A bucket question with its own yes/no replies is answered here (short answers only, within 10 minutes).
const NOT_LEFT_RE = /\b(?:(?:(?:i|we)\s+(?:didnt|did not|havent|have not|arent|am not|not)|im not|were not)\s+(?:just\s+)?(?:leav\w*|left|go|going|depart\w*)|(?:not|never)\s+(?:just\s+)?left|(?:didnt|did not)\s+(?:just\s+)?leave|(?:still|already)\s+(?:here|there)|(?:wasnt|was not)\s+(?:leaving|a departure)|false\s+(?:alarm|trigger)|stop\s+asking)\b/;
// "I did not just leave": acknowledge ONCE, record the correction, close every open departure question and never ask where he is again for this trip.
function notLeftAnswer(q, text) {
  const t = String(text || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(hey )?jarvis /, ''); // apostrophes dropped: "didnt"
  if (t.split(' ').length > 14 || /\?$/.test(String(text).trim()) || !NOT_LEFT_RE.test(t)) return false;
  const nm = q.from || state.departed?.place || state.lastCheck?.from || '', k = placeKey(nm);
  if (k) (state.notLeft ||= {})[k] = Date.now();
  tripAnswered(); state.pendingQ = null; state.heading = state.heading || null;
  if (state.departed) state.departed.answered = true; if (state.lastCheck) state.lastCheck.answered = true;
  dlog('not-left', { place: nm, text: String(text).slice(0, 80) });
  const line = 'Understood, sir. Noted, I will not ask again for this trip.';
  saveState(); broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', line); broadcast({ type: 'say', text: line, speak: true });
  return true;
}
async function bucketAnswer(text) {
  const q = state.pendingQ; if (!q || Date.now() - q.at > 10 * 60e3) return false;
  if (['dest', 'checklist', 'depart', 'stay', 'stay_music'].includes(q.type)) state.leaveAnsweredAt = Date.now(); // answering a leaving question never starts music for 10 min without an explicit music word
  if (['dest', 'checklist', 'depart'].includes(q.type) && notLeftAnswer(q, text)) return true;
  if (['dest', 'checklist', 'depart'].includes(q.type) && await arrivalStatement(q, text)) return true; // "no, I'm at the Camden house now" is an ARRIVAL, never a departure answer
  if (q.type === 'where') return whereAnswer(q, text);
  if (q.type === 'dest') return destAnswer(q, text);
  if (q.type === 'checklist') return checklistAnswer(q, text);
  if (q.type === 'depart') return departAnswer(q, text);
  if (q.type === 'vscan') return vscanAnswer(q, text);
  if (q.type === 'vscan_explain') return vscanExplainAnswer(q, text);
  if (q.type === 'stay' || q.type === 'stay_music') return stayAnswer(q, text);
  if (q.type === 'meal') return mealAnswer(q, text);
  if (q.type === 'invest') return investAnswer(q, text);
  if (q.type === 'copilot') return copilotAnswer(q, text);
  if (q.type === 'driveplan') return drivePlanAnswer(q, text);
  const r = state.reminders.find(x => x.id === q.id);
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (!r || t.split(' ').length > 6) { state.pendingQ = null; saveState(); return false; }
  const yes = SHOP_NO.test(t) ? false : SHOP_YES.test(t) ? true : null;
  if (yes === null) return false;
  state.pendingQ = null; saveState();
  const reply = (yes ? r.yes : r.no) || (yes ? 'Very good, sir.' : 'Understood, sir.');
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
// Arrival remark only when the place changed since the last check, so it is news and not a habit.
function placeNote() {
  const pl = currentPlace(), key = pl ? placeKey(pl.name) : '';
  if (key === (state.lastPlace || '') || (state.cand && state.at !== key)) return ''; // unchanged, or an unconfirmed edge reading
  state.lastPlace = key; saveState();
  if (!pl) return '';
  const c = nowCtx();
  if (state.at === key) return ''; // the movement engine already greeted this arrival
  if (pl.kind === 'home') return '';
  if (placeKey(pl.name) === 'shop') { state.workDay = { day: c.day, on: true }; if (state.shopAsk) state.shopAsk.pending = false; saveState(); }
  return ` I see you're at ${pl.name} ${c.tod === 'night' ? 'tonight' : 'this ' + c.tod}, sir.`;
}
function contextNote() { const arrive = placeNote(); const q = shopQuestion(); if (q) return arrive + ' ' + q; const r = pickReminder(); return arrive + (r ? ' ' + r.text : ''); }
handlers.place_save = async ({ name, radius_m, home }) => {
  const L = state.location; if (!L || Date.now() - Date.parse(L.at) > 15 * 60e3) return 'I do not have a fresh location from the phone. Tell the user to allow location for the app, then try again.';
  const key = placeKey(name);
  state.places = state.places.filter(p => placeKey(p.name) !== key);
  const radius = radius_m || (key === 'shop' ? SHOP_RADIUS : 150);
  state.places.push({ name, lat: L.lat, lon: L.lon, radius, kind: home || /^home$/i.test(name) ? 'home' : key === 'shop' ? 'work' : 'place' });
  state.lastPlace = key; saveState();
  return `Saved "${name}" at his current position (within ${radius} m).`;
};
// ---------- whereabouts: where he is, since when, where he came from ----------
// state.pres = { place ('' = on the move / somewhere unsaved), since, from (last place), via: gps | bt | said, lat, lon }.
// GPS saved places drive it (onMove); a Bluetooth connect to a device he has taught (or that is a speaker with an area) sets it too;
// an unknown device while GPS has no saved place triggers ONE question, and the answer is remembered (state.sigPlaces) so it is never asked again.
state.sigPlaces ||= {}; state.sigIgnore ||= [];
const fmtClock = t => new Date(t).toLocaleTimeString('en-US', { timeZone: nowCtx().tz, hour: 'numeric', minute: '2-digit' });
const spanText = ms => { const m = Math.round(ms / 60e3); return m < 2 ? 'just now' : m < 90 ? `${m} min` : `${Math.round(m / 6) / 10} h`; };
function setPres(place, via) {
  const p = state.pres, name = String(place || '').trim(), now = Date.now(), L = state.location && Date.now() - Date.parse(state.location.at) < 15 * 60e3 ? state.location : null;
  if (p && placeKey(p.place) === placeKey(name)) { if (name && via !== 'gps' && p.via !== via) { p.via = via; saveState(); } return false; }
  if (p && p.place) { (state.presLog ||= []).push({ place: p.place, from: p.from || '', since: p.since, until: now, via: p.via }); state.presLog = state.presLog.slice(-40); }
  state.pres = { place: name, since: now, from: (p && (p.place || p.from)) || '', via, lat: L?.lat, lon: L?.lon };
  saveState(); return true;
}
// An inferred or told place that is not a saved place ends once he has moved away from where it was set.
function presDrift() {
  const p = state.pres, L = state.location; if (!p || !p.place || !L || p.lat == null) return;
  if (state.places.some(x => placeKey(x.name) === placeKey(p.place))) return;
  if (km(L, p) * 1000 > 350) setPres('', 'gps');
}
function presLine() {
  if (!state.pres && state.at) { const pl = state.places.find(x => placeKey(x.name) === state.at); if (pl) state.pres = { place: pl.name, since: state.atSince || Date.now(), from: '', via: 'gps' }; }
  const p = state.pres; if (!p) return '';
  const how = { gps: 'GPS', bt: 'a Bluetooth clue', said: 'what he told me' }[p.via] || p.via;
  if (!p.place) return `He is not at a saved place${p.from ? `; he left ${p.from} at ${fmtClock(p.since)} (${spanText(Date.now() - p.since)} ago)` : ''}.`;
  return `He is at ${p.place} since ${fmtClock(p.since)} (${spanText(Date.now() - p.since)}), known from ${how}${p.from ? `, came from ${p.from}` : ''}.`;
}
const presContext = () => { const l = presLine(); return l ? `\n\n# Where he is\n${l} If this is unknown or looks wrong, ask once; when he tells you, call presence_set.` : ''; };
const SIG_DAY_MS = 6 * 3600e3;
const guessPlaceFromDevice = dev => {
  const n = norm(dev), kk = placeKey(dev);
  const sp = state.speakers.find(x => [x.name, x.alias].some(v => norm(v) && (norm(v) === n || n.includes(norm(v)))));
  if (sp?.area) return sp.area;
  const hit = state.places.find(p => placeKey(p.name).length > 2 && kk.includes(placeKey(p.name)));
  if (hit) return hit.name;
  return /\bgym\b/i.test(dev) ? 'the gym' : '';
};
async function onSignal(b) {
  const name = String(b.name || '').trim().slice(0, 60), st = b.state === 'disconnected' ? 'disconnected' : 'connected', k = norm(name);
  if (!name) return { ok: false, why: 'no name' };
  (state.sigLog ||= []).push({ t: Date.now(), kind: 'bt', name, st }); state.sigLog = state.sigLog.slice(-40);
  if (st === 'disconnected') { saveState(); return { ok: true }; }
  if ((state.vehicles || []).some(v => norm(v.dongle) === k)) { saveState(); return { ok: true, ignored: 'obd' }; }
  const known = state.sigPlaces[k];
  if (known) { const changed = setPres(known.place, 'bt'); return { ok: true, place: known.place, changed }; }
  const area = state.speakers.find(x => norm(x.name) === k && x.area)?.area;
  if (area) { const changed = setPres(area, 'bt'); return { ok: true, place: area, changed }; }
  saveState();
  if (state.sigIgnore.includes(k)) return { ok: true, ignored: 'user' };
  // GPS already says he is at a saved place, he is travelling, it is quiet hours, or another question is open: no question.
  if (currentPlace() || tripOn() || navLive() || quietNow() || (state.pendingQ && Date.now() - state.pendingQ.at < 10 * 60e3)) return { ok: true, asked: false };
  const asked = (state.sigAsked ||= {}); if (Date.now() - (asked[k] || 0) < SIG_DAY_MS) return { ok: true, asked: false };
  asked[k] = Date.now();
  const guess = guessPlaceFromDevice(name);
  state.pendingQ = { type: 'where', dev: name, key: k, guess, at: Date.now() }; saveState();
  deliver(guess ? `Your phone just connected to ${name}. Are you at ${guess}?` : `Your phone just connected to ${name}. Where are you?`, 'Jarvis', true);
  return { ok: true, asked: true, guess };
}
const cleanPlaceName = t => t.replace(/^(?:hey )?jarvis /, '').replace(/^(?:yes |yeah |no |nope )?(?:i m |im |i am |we re |we are )?(?:at|in|inside|over at)? ?(?:the )?/, '').trim();
const titleCase = s => s.replace(/\b[a-z]/g, c => c.toUpperCase());
async function whereAnswer(q, text) {
  const t = norm(text), say = reply => { broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true }); return true; };
  if (Date.now() - q.at > 10 * 60e3 || t.split(' ').length > 10) { state.pendingQ = null; saveState(); return false; }
  if (/^(ignore( it| that)?|skip( it)?|never ?mind|that s nothing|it s nothing|not a place|doesn t matter|don t ask( me)? (about )?(that|it)( again)?|stop asking)$/.test(t)) {
    if (!state.sigIgnore.includes(q.key)) state.sigIgnore.push(q.key); state.pendingQ = null; saveState(); return say(`Very good, sir. I will not ask about ${q.dev} again.`);
  }
  let place = '';
  if (/^(yes|yeah|yep|yup|ya|correct|right|that s right|affirmative|sure|exactly|indeed)\b/.test(t) && q.guess) place = q.guess;
  else if (/^(no|nope|nah)$/.test(t)) { state.pendingQ = { ...q, guess: '', at: Date.now() }; saveState(); return say('Where are you then, sir?'); }
  else place = cleanPlaceName(t);
  if (!place || place.split(' ').length > 5) { state.pendingQ = null; saveState(); return false; }   // unrelated request: let it through
  const saved = findPlace(place), name = saved ? saved.name : titleCase(place.replace(/^the /, ''));
  state.sigPlaces[q.key] = { place: name, at: Date.now() }; state.pendingQ = null;
  setPres(name, 'said');
  let extra = '';
  if (!saved && state.location && Date.now() - Date.parse(state.location.at) < 10 * 60e3) { try { await handlers.place_save({ name, radius_m: 100 }); extra = ` I have saved ${name} on the map too.`; } catch {} }
  saveState();
  return say(`${name}, noted. ${q.dev} means ${name} from now on, so I will not ask again.${extra}`);
}
handlers.presence_get = async () => { const log = (state.presLog || []).slice(-6).map(x => `${x.place} ${fmtClock(x.since)}-${fmtClock(x.until)}`).join('; '); return (presLine() || 'I have no idea where he is yet.') + (log ? ` Recent stops: ${log}.` : '') + ((state.sigLog || []).length ? ` Last Bluetooth clues: ${(state.sigLog || []).slice(-4).map(x => `${x.name} ${x.st} ${fmtClock(x.t)}`).join('; ')}.` : ''); };
handlers.presence_set = async ({ place, device, ignore_device } = {}) => {
  if (ignore_device) { const k = norm(ignore_device); if (!state.sigIgnore.includes(k)) state.sigIgnore.push(k); saveState(); return `I will not ask about ${ignore_device} again.`; }
  const p = String(place || '').trim(); if (!p) return 'Which place?';
  const saved = findPlace(p), name = saved ? saved.name : titleCase(p.replace(/^the /i, ''));
  setPres(name, 'said');
  if (device) state.sigPlaces[norm(device)] = { place: name, at: Date.now() };
  let extra = '';
  if (!saved && state.location && Date.now() - Date.parse(state.location.at) < 10 * 60e3) { try { await handlers.place_save({ name, radius_m: 100 }); extra = ' Saved it on the map.'; } catch {} }
  saveState();
  return `Noted: he is at ${name}.${device ? ` ${device} now means ${name}.` : ''}${extra}`;
};
handlers.place_list = async () => state.places.length ? state.places.map(p => `${p.name}${p.kind === 'home' ? ' (home)' : ''}`).join(', ') + (currentPlace() ? `. He is at ${currentPlace().name} now (last phone position ${Math.round((Date.now() - Date.parse(state.location.at)) / 60000)} min ago).` : '. He is not at any saved place now.') : 'No places saved yet.';
handlers.reminder_add = async a => {
  const id = Math.random().toString(36).slice(2, 7);
  state.reminders.push(cleanItem({ ...a, id }));
  saveState(); return `Added reminder ${id}. It will come up at random when it fits (chance ${a.chance ?? 40}% per check).`;
};
// One bucket item: reminder | mention | question (a question may carry its own yes/no replies).
function cleanItem(a) {
  const pick = (v, ok) => ok.includes(v) ? v : undefined, str = v => String(v ?? '').trim().slice(0, 300) || undefined;
  const num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && v !== '' && v != null ? Math.min(hi, Math.max(lo, n)) : d; };
  const kind = pick(a.kind, ['reminder', 'mention', 'question', 'bring']) || 'reminder';
  return { id: str(a.id) || Math.random().toString(36).slice(2, 7), kind, text: str(a.text), place: str(a.place),
    trigger: a.place && kind !== 'bring' ? pick(a.trigger, ['at', 'away', 'arrive', 'leave', 'heading']) || 'at' : undefined,
    once: kind === 'bring' || a.once === true || a.once === 'true' ? true : undefined,
    time: pick(a.time, ['morning', 'afternoon', 'evening', 'night']), days: pick(a.days, ['weekdays', 'weekends']),
    chance: num(a.chance, 40, 1, 100), cooldownHours: num(a.cooldown_hours ?? a.cooldownHours, 20, 1, 24 * 30),
    yes: kind === 'question' ? str(a.yes) : undefined, no: kind === 'question' ? str(a.no) : undefined,
    on: a.on === false ? false : undefined, lastShown: a.lastShown };
}
handlers.reminder_list = async () => state.reminders.length ? state.reminders.map(r => `${r.id} [${r.kind || 'reminder'}]: "${r.text}"${r.place ? (r.trigger === 'away' ? ' away from ' : ' @') + r.place : ''}${r.time ? ' ' + r.time : ''}${r.days ? ' ' + r.days : ''} ${r.chance}%`).join('\n') : 'The reminder bucket is empty.';
handlers.reminder_remove = async ({ id }) => { const n = state.reminders.length; state.reminders = state.reminders.filter(r => r.id !== id); saveState(); return n === state.reminders.length ? 'No reminder with that id.' : 'Removed.'; };
if (!state.seededReminders) { // starter bucket; the user can edit by voice
  state.reminders.push({ id: 'dogs', text: "Do you have the dogs with you? Don't forget to check that they have food.", place: 'home', time: 'morning', chance: 45, cooldownHours: 22 });
  state.seededReminders = true;
}
// While the app is open, now and then, a reminder can come up on its own (only when Jarvis is idle).
if (!process.env.JARVIS_SMOKE) setInterval(() => {
  if (busy || talkWindow() || !clients.size || quietBlocks() || Math.random() > .35) return;
  const text = shopQuestion() || pickReminder()?.text; if (text) { remember('jarvis', text); broadcast({ type: 'say', text, speak: true }); }
}, 25 * 60_000);

// ---------- the shop: perimeter + "headed to the shop?" check-in ----------
// The shop is a saved place with a wider perimeter (SHOP_RADIUS_M, default 250 m). On shop days (SHOP_DAYS), in the
// morning window (SHOP_ASK_FROM..SHOP_ASK_TO hours), when he is not at the shop yet, Jarvis now and then asks if he is
// headed in. Yes: today's jobs from the calendar + a shop reminder from the bucket. No: not in work mode today, no more
// asking. Asked at most once a day. Arriving inside the perimeter also counts as a yes.
const SHOP_RADIUS = Number(process.env.SHOP_RADIUS_M || 250);
const SHOP_DAYS = String(process.env.SHOP_DAYS || 'Mon,Tue,Wed,Thu,Fri,Sat').split(/[\s,]+/).map(d => d.slice(0, 3).toLowerCase());
const SHOP_FROM = Number(process.env.SHOP_ASK_FROM ?? 7), SHOP_TO = Number(process.env.SHOP_ASK_TO ?? 13);
const SHOP_CHANCE = Number(process.env.SHOP_ASK_CHANCE ?? 50);
const shopPlace = () => state.places.find(p => placeKey(p.name) === 'shop');
const SHOP_QS = ['Are you headed to the shop today, sir?', 'Will we be going to the shop today, sir?', 'Is it a shop day today, sir?'];
function shopQuestion(roll = Math.random) {
  const c = nowCtx(), pl = currentPlace();
  if (!shopPlace() || !SHOP_DAYS.includes(c.wd.toLowerCase())) return null;
  if (state.workDay?.day === c.day || state.shopAsk?.day === c.day) return null; // already know, or already asked today
  if (pl && placeKey(pl.name) === 'shop') return null;
  if (c.h < SHOP_FROM || c.h >= SHOP_TO || roll() * 100 >= SHOP_CHANCE) return null;
  state.shopAsk = { day: c.day, at: Date.now(), pending: true }; saveState();
  return SHOP_QS[Math.floor(roll() * SHOP_QS.length) % SHOP_QS.length];
}
async function shopDay(going) {
  const c = nowCtx();
  state.workDay = { day: c.day, on: !!going };
  if (state.shopAsk) state.shopAsk.pending = false;
  saveState();
  if (!going) return 'No worries, sir. Not in work mode today. Understood.';
  let line = 'Very good, sir.';
  if (cal.configured()) {
    try {
      const r = await cal.list({}, state.calendarColors);
      const timed = r.events.filter(e => !e.allDay);
      const jobs = timed.some(e => /job/i.test(e.meaning || '')) ? timed.filter(e => /job/i.test(e.meaning || '')) : timed;
      const next = jobs.find(e => Date.parse(e.start) > Date.now());
      const at = e => new Date(e.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: c.tz });
      if (!jobs.length) line += ' Nothing on the calendar for today.';
      else line += ` You have ${jobs.length} ${jobs.length === 1 ? 'appointment' : 'appointments'} today` + (next ? `; next up, ${next.title} at ${at(next)}.` : ', all of them behind you now.');
    } catch (e) { console.warn('shop day calendar:', e.message); }
  }
  const now = Date.now();
  const rs = state.reminders.filter(r => r.on !== false && placeKey(r.place) === 'shop' && (!r.lastShown || now - r.lastShown > (r.cooldownHours ?? 20) * 3600e3));
  const r = rs[Math.floor(Math.random() * rs.length)];
  if (r) { r.lastShown = now; saveState(); line += ' ' + r.text; }
  return line;
}
// A short yes/no right after the question is answered here, free and instant. Anything longer goes to the brain,
// which has the question in its history and calls shop_day itself.
const SHOP_YES = /^(yes|yeah|yea|yep|yup|ya|sure|correct|affirmative|of course|absolutely|definitely|indeed|i am|i m headed|headed|heading|on my way|omw|going in|i will|we are|we will|it is)\b/;
const SHOP_NO = /^(no|nope|nah|negative|not today|i m not|im not|not going|nope not|staying home|day off|taking the day|we re not|it s not|it is not|i won t|i will not|won t be)\b/;
// Silent / text-only mode: toggled by voice, free and instant (no AI call), remembered in state (phone-backed up).
const SILENT_ON = /\b(stop listening|mute everything|mute it all|go deaf|deaf mode|stop hearing( me)?|don ?t listen|(mute|turn off|shut off|stop) (the |my |your )?mic(rophone)?|mic(rophone)? (off|mute|muted)|death mode|go silent text only|text only|text-only|no mic,? no talk(ing)?|no talk(ing)? no mic|no more (talking|voice)|mute (your )?voice|(i )?need a minute|(give|gimme) me a (minute|moment|sec(ond)?)|need a minute (please|here)?)\b/;
const SILENT_OFF = /\b(silent (mode )?(is )?off|death mode (is )?off|(turn|switch|take) (it |the |your )?(silent|death) mode off|(end|stop|cancel|disable|exit|leave) (the |your )?(silent|death) ?(mode)?|(turn|switch|take) off (the |your )?(silent|death) mode|you can (talk|speak) again|start (talking|speaking)|talk to me again|voice (back )?on|unmute (your )?voice|end silent mode|silent mode off|(turn|switch) (the |your )?voice on|speak again|talk again|unmute|un mute|voice back|start listening|listen again|(turn|switch) on (the |your )?mic(rophone)?|mic(rophone)? (back )?on)\b/;
// Silent mode ends by itself after SILENT_MAX_HOURS (default 8) so it can never get stuck on.
function silentActive() {
  if (!state.silent) return false;
  const max = Number(process.env.SILENT_MAX_HOURS || 8) * 3600e3;
  if (state.silentAt && Date.now() - state.silentAt > max) { state.silent = false; state.silentAt = 0; saveState(); setTimeout(() => broadcast({ type: 'silent', on: false }), 0); return false; }
  return true;
}
// Silent mode also shuts the mic and the wake word on every HUD (client: muteMic); `until` lets the phone end it by itself after the cap even if offline.
const silentUntil = () => state.silent && state.silentAt ? state.silentAt + Number(process.env.SILENT_MAX_HOURS || 8) * 3600e3 : 0;
function setSilent(on) { state.silent = !!on; state.silentAt = on ? Date.now() : 0; saveState(); broadcast({ type: 'silent', on: !!on, until: silentUntil() }); }
setInterval(() => silentActive(), 60e3);   // the 8-hour cap ends silent mode (and re-opens the mic) on time, not only when something next checks it
const SILENT_ON_REPLY = 'Silent mode on. Microphone and wake word are off, replies in text only, phone alerts muted. Type "silent mode off" or tap the TEXT ONLY chip to turn me back on. It ends by itself after 8 hours.';
function silentAnswer(text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (t.split(' ').length > 10) return false;
  const off = SILENT_OFF.test(t), on = !off && SILENT_ON.test(t);
  if (!on && !off) return false;
  setSilent(on);
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  const reply = on ? SILENT_ON_REPLY : 'Silent mode off. Voice and phone alerts are back on, sir.';
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: !on });
  return true;
}
// Mute mode ("go silent", "silent mode", "mute", "I'm going into a store"): Jarvis goes completely quiet until the Owner says
// "silent off", "I'm back", "unmute" or "come back". No voice, no caption or panels on the HUD, no phone alerts of any kind
// (market, trade, crypto, reminders, comings and goings). Only a HELP / "Get Dad" emergency still gets through. No time cap.
// The mic stays on so the off phrase can be spoken; every other message is logged, never answered. Presence and heading keep
// recording on their own; a reminder or note he dictates goes to the brain with its reply swallowed. Separate from finance hold
// (investment notes only) and from text-only silent mode (state.silent). State is phone-backed up (BACKUP_KEYS 'mute').
const MUTE_ON = /\b(go(ing)? silent|go mute|be silent|silent mode|mute mode|mute (yourself|jarvis)|(going|heading|walking|stepping) (in ?to|in) (a |the )?(store|meeting|church|appointment))\b|^(ok |okay |please |jarvis |hey )*mute( please| now| for now)?$/;
const MUTE_OFF = /\b(silent( mode)? (is )?off|mute( mode)? (is )?off|(turn|switch|take) (it |the )?(silent|mute)( mode)? off|(end|stop|exit|leave|cancel) (the )?(silent|mute)( mode)?|unmute|un mute|i m back|i am back|come back|you can (talk|speak) again)\b/;
const MUTE_RECORD = /\b(remind|reminder|remember|make a note|note (that|this|to)|write (that|this) down|add .{1,40} to (my |the )?list|heading to|headed to|on my way|i m leaving|i am leaving)\b/;
const MUTE_DROP = new Set(['panels', 'open_url', 'listen', 'social_preview', 'vscan_explain', 'checklist']);
const muteActive = () => { if (state.mute?.on && Date.now() - (state.mute.at || 0) > 8 * 3600e3) { console.log('mute mode: auto-ended after 8 h'); setMute(false); } return !!state.mute?.on; };   // 8 h safety: a forgotten mute must never leave Jarvis deaf for days
function setMute(on) {
  state.mute = on ? { on: true, at: Date.now(), heard: 0 } : { on: false }; saveState();
  broadcast({ type: 'mute', on: !!on });
  if (!on) broadcast({ type: 'panels', panels: state.panels });   // panels changed while muted: show them again
}
function muteAnswer(text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (muteActive()) {
    if (t.split(' ').length <= 12 && MUTE_OFF.test(t)) {
      const n = state.mute.heard || 0; setMute(false);
      broadcast({ type: 'log', role: 'user', text }); remember('user', text);
      const r = `I'm back, sir.${n ? ` I logged ${n} message${n === 1 ? '' : 's'} while silent.` : ''}`;
      remember('jarvis', r); broadcast({ type: 'say', text: r, speak: true });
      return true;
    }
    state.mute.heard = (state.mute.heard || 0) + 1; saveState();
    if (MUTE_RECORD.test(t)) { ask(`[MUTE MODE: the Owner has Jarvis silenced. Only record what he asks (reminder, note, heading) with your tools. Take no other action; the reply will not be shown or spoken.] ${text}`, { label: text }).catch(() => {}); }
    else { broadcast({ type: 'log', role: 'user', text }); remember('user', text); console.log(`mute mode: logged, not answered: ${String(text).slice(0, 80)}`); }
    return true;
  }
  if (t.split(' ').length > 16 || MUTE_OFF.test(t) || /\btext ?only\b/.test(t) || /\bmute (the |my |your )?(mic|microphone|voice|alerts?|notifications?|listening)\b/.test(t) || !MUTE_ON.test(t)) return false;
  setMute(true);
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  const r = 'Silent. Say "I\'m back" or "silent off" to bring me back.';
  remember('jarvis', r); broadcast({ type: 'log', role: 'jarvis', text: r });
  return true;
}
handlers.mute_mode = async ({ action } = {}) => {
  if (action === 'off') { if (muteActive()) setMute(false); return 'Mute mode off. Tell the user you are back.'; }
  if (action === 'status') return muteActive() ? `Mute mode on since ${new Date(state.mute.at).toLocaleString('en-US', { timeZone: 'America/New_York' })}.` : 'Mute mode off.';
  setMute(true); return 'Mute mode is on: you are now completely silent until he says "I\'m back" or "silent off". Do not reply.';
};
// Quiet ("not now") mode: no unprompted output (phone pushes, spoken remarks, nudges, co-pilot, briefs) while on. Direct replies to the user still work.
// Critical alerts (stop hit, kill switch) still go through unless he asked for absolute silence. Optional duration; auto-resumes; capped at QUIET_MAX_HOURS (24) so it can never stick.
const QUIET_ON = /^(?:(?:ok|okay|please|jarvis|hey) )*(not (?:right )?now|quiet|quiet mode|go quiet|be quiet|hold off|hold off for now|do not disturb|dont disturb|don t disturb|don t disturb me|dnd|mute|mute (?:yourself|alerts|notifications|the alerts)|silence|not now please)(?: (.+))?$/;
const QUIET_OFF = /\b(carry on|resume|you can (?:talk|speak) to me again|you can talk again|(?:not now|quiet|quiet mode|dnd|do not disturb|don t disturb) (?:is |mode )?off|end quiet|stop being quiet|back to normal|notify me again|alerts? back on)\b/;
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60 };
function quietMinutes(tail) {
  const t = String(tail || '').replace(/^(for|the next|about|another)\s+/, '');
  if (/^half an hour|^half hour/.test(t)) return 30;
  const m = t.match(/^(\d+(?:\.\d+)?|forty five|[a-z]+)(?: and a half)? (hours?|hrs?|minutes?|mins?)\b/); if (!m) return 0;
  const n = /^[\d.]/.test(m[1]) ? Number(m[1]) : m[1] === 'forty five' ? 45 : NUMW[m[1]]; if (!n) return 0;
  return Math.round(n * (/^h/.test(m[2]) ? 60 : 1) * (/and a half/.test(t) ? 1.5 : 1));
}
const quietCap = () => Number(process.env.QUIET_MAX_HOURS || 24) * 3600e3;
function quietActive() {
  const q = state.quiet; if (!q?.on) return false;
  const end = Math.min(q.until || Infinity, q.at + quietCap());
  if (Date.now() >= end) { state.quiet = { on: false }; saveState(); broadcast({ type: 'quiet', on: false }); const r = 'Quiet mode over. Back to normal, sir.'; remember('jarvis', r); if (clients.size) broadcast({ type: 'say', text: r, speak: true }); return false; }
  return true;
}
// Critical = the user's money or safety: always passes quiet mode unless absolute.
const CRITICAL_ALERT = /^(BROKER STOP TRIGGERED|ALERT LEVEL TOUCHED)|kill.?switch|Investment Watch is blind/i;
const quietBlocks = (critical = false) => quietActive() && (!critical || !!state.quiet.absolute);
function quietAnswer(text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (t.split(' ').length > 10) return false;
  const act = quietActive();
  let reply;
  if (QUIET_OFF.test(t)) {
    if (!act) return false;
    state.quiet = { on: false }; saveState(); broadcast({ type: 'quiet', on: false });
    reply = 'Quiet mode off. Back to normal, sir.';
  } else {
    const m = t.match(QUIET_ON); if (!m || /^mute (your )?(voice|mic|microphone)\b/.test(t) || /^silence (your )?voice/.test(t)) return false;
    const tail = m[2] || '', mins = quietMinutes(tail);
    if (tail && !mins && !/^(for )?(absolute|total|complete|full|please|everything|even|no exceptions|now|a while|the moment)/.test(tail)) return false;
    const absolute = /\b(absolute|total|complete|full) (silence|quiet)|\beverything\b|\beven (critical|urgent|emergenc)|no exceptions|\babsolute\b/.test(t);
    state.quiet = { on: true, at: Date.now(), until: mins ? Date.now() + mins * 60e3 : 0, absolute }; saveState(); broadcast({ type: 'quiet', on: true });
    reply = `Quiet mode on${mins ? ` for ${mins >= 60 && mins % 60 === 0 ? mins / 60 + (mins === 60 ? ' hour' : ' hours') : mins + ' minutes'}` : ''}${absolute ? ', absolute silence' : ', critical alerts only'}. Say "carry on" to end it.`;
  }
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
if (!process.env.JARVIS_SMOKE) setInterval(quietActive, 30_000);
// Finance hold ("hold all investment notes for today"): silences every stock / trade / crypto / stop phone alert and the crypto briefs for 24 h
// (FIN_HOLD_HOURS) or until he says "resume investment notes". Everything else (car, home, reminders) is untouched. Held alerts are counted, not queued;
// the broker's own resting stop orders keep working. State is phone-backed up (BACKUP_KEYS 'finHold').
const FIN_TITLE = /^(BUY-WATCH|SUDDEN DROP|DOWN ON THE DAY|MOVER|Sell warning|BROKER STOP|ALERT LEVEL|Investment Watch|Crypto\b|Stock\b|Stop\b|Trade\b|Premarket|Pre-market|Signal)/i;
const finTitle = (title, link) => FIN_TITLE.test(String(title || '')) || /\/chart\?/.test(String([].concat(link || [])[0] || ''));
function finHoldActive() {
  const h = state.finHold; if (!h?.on) return false;
  const end = h.until || (h.at + Number(process.env.FIN_HOLD_HOURS || 24) * 3600e3);
  if (Date.now() >= end) { endFinHold(true); return false; }
  return true;
}
function endFinHold(auto) {
  const n = state.finHold?.held || 0; state.finHold = { on: false }; saveState(); broadcast({ type: 'finhold', on: false });
  if (auto) { const r = `Investment notes are back on, sir.${n ? ` I held ${n} alert${n === 1 ? '' : 's'} meanwhile.` : ''}`; remember('jarvis', r); if (clients.size) broadcast({ type: 'say', text: r, speak: true }); else push('Investment notes back on', r.replace(/^Investment notes are back on, sir\. ?/, '') || 'Back on.', undefined, true).catch(() => {}); }
  return n;
}
function setFinHold(on, hours) {
  if (!on) return endFinHold(false);
  state.finHold = { on: true, at: Date.now(), until: hours ? Date.now() + hours * 3600e3 : 0, held: 0 }; saveState(); broadcast({ type: 'finhold', on: true });
}
const finHoldBlocks = (title, link) => { if (!finHoldActive() || !finTitle(title, link)) return false; state.finHold.held = (state.finHold.held || 0) + 1; saveState(); return true; };
const FIN_HOLD_ON = /\b(hold|pause|silence|mute|stop|no more|turn off|shut off|skip)\b.{0,30}\b(investment|investing|stock|stocks|trade|trades|trading|market|crypto|financial|finance)\b.{0,20}\b(notes?|alerts?|notifications?|pushes|updates?|briefs?|briefings?)\b|\bhold (all )?(the )?(investment|stock|trade|financial|crypto) (notes?|alerts?)\b/;
const FIN_HOLD_OFF = /\b(resume|restart|unhold|release|turn back on|back on|start|unmute|unpause|lift)\b.{0,30}\b(investment|investing|stock|stocks|trade|trades|trading|market|crypto|financial|finance)\b.{0,20}\b(notes?|alerts?|notifications?|pushes|updates?|briefs?|briefings?)\b|\b(investment|stock|trade|financial|crypto) (notes?|alerts?) (back )?on\b/;
function holdAnswer(text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (t.split(' ').length > 18) return false;
  const off = FIN_HOLD_OFF.test(t), on = !off && FIN_HOLD_ON.test(t);
  if (!on && !off) return false;
  let reply;
  if (off) { const was = finHoldActive(), n = was ? endFinHold(false) : 0; reply = was ? `Investment notes are back on, sir.${n ? ` I held ${n} alert${n === 1 ? '' : 's'} meanwhile.` : ''}` : 'Investment notes were not on hold, sir.'; }
  else {
    const m = t.match(/\bfor (the next )?(\d+|a|an|one|two|three|four|six|eight|twelve) (hours?|days?)\b/), n = m ? (/^\d/.test(m[2]) ? Number(m[2]) : NUMW[m[2]] || 1) * (/day/.test(m[3]) ? 24 : 1) : 0;
    const hrs = n ? Math.min(n, 72) : 0;
    setFinHold(true, hrs);
    reply = `Investment notes on hold for ${hrs ? hrs + (hrs === 1 ? ' hour' : ' hours') : 'the next ' + Number(process.env.FIN_HOLD_HOURS || 24) + ' hours'}, sir. No stock, trade, crypto or stop alerts. Resting broker stops still work. Say "resume investment notes" to end it.`;
  }
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
handlers.finance_hold = async ({ action, hours } = {}) => {
  if (action === 'off') { const n = finHoldActive() ? endFinHold(false) : 0; return `Investment notes are back on.${n ? ` ${n} alerts were held meanwhile.` : ''} Tell the user.`; }
  if (action === 'status') return finHoldActive() ? `On hold since ${new Date(state.finHold.at).toLocaleString('en-US', { timeZone: 'America/New_York' })}; ${state.finHold.held || 0} alerts held so far.` : 'Not on hold.';
  setFinHold(true, hours ? Math.min(Number(hours), 72) : 0);
  return `Investment notes on hold ${hours ? 'for ' + hours + ' hours' : 'for 24 hours'}: no stock, trade, crypto or stop phone alerts or crypto briefs until then or until the user says resume. Resting broker stop orders still execute. Confirm to the user.`;
};
async function shopAnswer(text) {
  const a = state.shopAsk;
  if (!a?.pending || Date.now() - a.at > 10 * 60e3) return false;
  const t = norm(text).replace(/^(hey )?jarvis /, '').replace(/\bi m\b/g, 'i m');
  if (t.split(' ').length > 6) { a.pending = false; saveState(); return false; }
  const going = SHOP_NO.test(t) ? false : SHOP_YES.test(t) ? true : null; // "no" first: "it is not"
  if (going === null) return false;
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  const reply = await shopDay(going);
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
handlers.shop_day = async ({ going }) => shopDay(going);

// ---------- work-morning coffee/breakfast + lunch prompts, pinned to the clock (not the random bucket) ----------
// On a work day (workDay.on today) a once-a-day check runs every minute: coffee/breakfast question from MEAL_ASK_FROM (10:00),
// still fired up to MEAL_CATCHUP_MIN late if the server was down. His answer sets state.meal.kind: 'both' (breakfast with coffee)
// -> lunch question at 14:00; 'coffee' (just coffee) or 'none' or unanswered -> lunch question at 12:00.
const MEAL_ASK_MIN = Number(process.env.MEAL_ASK_FROM_MIN ?? 600), MEAL_CATCHUP_MIN = Number(process.env.MEAL_CATCHUP_MIN ?? 45);
const LUNCH_EARLY_MIN = Number(process.env.LUNCH_EARLY_MIN ?? 720), LUNCH_LATE_MIN = Number(process.env.LUNCH_LATE_MIN ?? 840);
const minsNow = () => { const c = nowCtx(); return c.h * 60 + Number(new Date().toLocaleString('en-US', { minute: 'numeric', timeZone: c.tz })); };
function mealTick() {
  const c = nowCtx(), mins = minsNow();
  if (!(state.workDay?.day === c.day && state.workDay.on)) return;
  if (state.meal?.day !== c.day) state.meal = { day: c.day };
  const m = state.meal;
  const hp = hereNow(), atShop = !!hp && placeKey(hp.name) === 'shop';   // only once he has ARRIVED at the shop; never while still driving
  if (!m.asked && atShop && !isDriving() && mins >= MEAL_ASK_MIN && mins < MEAL_ASK_MIN + MEAL_CATCHUP_MIN) {
    m.asked = true; state.pendingQ = { type: 'meal', at: Date.now() }; saveState();
    deliver('Coffee this morning, sir? Are you having breakfast with it, just the coffee, or neither?', 'Jarvis');
    return;
  }
  const from = m.kind === 'both' ? LUNCH_LATE_MIN : LUNCH_EARLY_MIN;
  if (!m.lunchAsked && mins >= from && mins < from + 60) {
    m.lunchAsked = true; saveState();
    deliver(m.kind === 'both' ? 'Time to think about lunch, sir. Have you eaten, or shall I remind you later?' : 'Lunch time, sir. Have you eaten yet?', 'Jarvis');
  }
}
function mealSet(kind) {
  const c = nowCtx(); if (state.meal?.day !== c.day) state.meal = { day: c.day };
  state.meal.kind = kind; state.meal.asked = true; state.pendingQ = null; saveState();
  return kind === 'both' ? 'Very good, sir. I will ask about lunch around two.' : kind === 'coffee' ? 'Just coffee then, sir. I will ask about lunch around noon.' : 'Understood, sir. I will check on lunch around noon.';
}
async function mealAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (t.split(' ').length > 10) { state.pendingQ = null; saveState(); return false; }
  const kind = /\b(just|only)\b.*\bcoffee\b|\bcoffee (only|alone)\b|\b(no|without|skip(ping)?) (the )?breakfast\b/.test(t) ? 'coffee'
    : /\b(neither|nothing|none|no coffee|not today|skip both)\b|^(no|nope|nah)$/.test(t) ? 'none'
    : /\bbreakfast|\b(eating|having|got) (something|food|a)\b/.test(t) ? 'both' : null;
  if (!kind) return false;
  const reply = mealSet(kind);
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
handlers.meal_answer = async ({ kind }) => mealSet(['both', 'coffee', 'none'].includes(kind) ? kind : 'none');
// ---------- investment updates, two-step (Owner 2026-12-08) ----------
// Weekdays at INVEST_ASK_MIN (10:15 ET, after Elis's opening buys) Jarvis asks once: "Would you like an update on today's investments?"
// Yes -> a short summary (Elis buys today, trades closed today, trades near their target) and an end-of-day update at INVEST_EOD_MIN (16:15).
// No -> he is asked again when he leaves the shop in the afternoon (or at INVEST_REASK_MIN, 17:30, if no departure is seen). Per-trade phone
// pushes from Elis/Rocket are off while this is on (elis.js tellOut); ELIS_TWOSTEP=0 restores them.
const INVEST_ASK_MIN = Number(process.env.INVEST_ASK_MIN ?? 615), INVEST_EOD_MIN = Number(process.env.INVEST_EOD_MIN ?? 975), INVEST_REASK_MIN = Number(process.env.INVEST_REASK_MIN ?? 1050);
const money = n => (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US');
// Owner 2026-12-30: every Elis update is two parts. 1) Done and locked in: all closed trades to date, money spent, profit and loss.
// 2) Still open: what is held now, what it cost and what it is worth today (can change tomorrow).
function elisTwoParts() {
  const books = [];
  const st = elisSwing20.state(), bk = elisSwing20.book(st);
  books.push({ n: 'Model 1', closed: st.lots.filter(l => l.status === 'closed' && l.fill && l.exitPx).map(l => ({ c: l.fill * l.qty, v: l.exitPx * l.qty })), open: (bk.open || []).map(o => ({ c: o.fill * o.qty, v: (o.px || o.fill) * o.qty })) });
  for (const [n, m] of [['Perfect Storm', elisRocket], ['Model 2', elisModel2]]) {
    try { const t = (m.state().trades || []).filter(x => x.fill); books.push({ n, closed: t.filter(x => x.status === 'closed' && x.exitPx).map(x => ({ c: x.fill * x.qty, v: x.exitPx * x.qty })), open: t.filter(x => x.status !== 'closed').map(x => ({ c: x.fill * x.qty, v: (x.last || x.fill) * x.qty })) }); } catch {}
  }
  const sum = (a, k) => a.reduce((s, x) => s + x[k], 0), sg = x => (x >= 0 ? '+' : '-') + money(Math.abs(x));
  const C = books.flatMap(b => b.closed), O = books.flatMap(b => b.open), won = C.filter(x => x.v > x.c), lost = C.filter(x => x.v <= x.c);
  const cp = sum(C, 'v') - sum(C, 'c'), op = sum(O, 'v') - sum(O, 'c');
  const p1 = `Done and locked in: ${C.length} trades closed, ${won.length} won, ${lost.length} lost (${C.length ? Math.round(won.length / C.length * 100) : 0}% right). Spent ${money(sum(C, 'c'))}. Won ${sg(sum(won, 'v') - sum(won, 'c'))}, lost ${sg(sum(lost, 'v') - sum(lost, 'c'))}, net ${sg(cp)} secured. Locked-in total ${money(9000 + cp)} ($9,000 start plus locked-in profit).`;
  const p2 = `Still open: ${O.length} positions, cost ${money(sum(O, 'c'))}, worth ${money(sum(O, 'v'))} now, ${sg(op)} so far (not locked in, not counted in the total). ` + books.filter(b => b.open.length).map(b => `${b.n} ${b.open.length} open ${sg(sum(b.open, 'v') - sum(b.open, 'c'))}`).join(', ') + '.';
  return `${p1} ${p2}`;
}
function investSummary(eod = false) {
  const st = elisSwing20.state(), bk = elisSwing20.book(st), day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const bought = st.lots.filter(l => l.entryDay === day && l.fill), closed = st.lots.filter(l => l.closedDay === day);
  const parts = [];
  parts.push(bought.length ? `Elis bought ${bought.map(l => l.sym).join(', ')} today.` : 'Elis made no new buy today.');
  if (closed.length) parts.push(`Closed today: ${closed.map(l => `${l.sym} ${l.exitPx >= l.fill ? '+' : ''}${((l.exitPx / l.fill - 1) * 100).toFixed(1)}%`).join(', ')}.`);
  try { parts.push(elisTwoParts()); } catch (e) { parts.push(`Account ${money(bk.equity)}, ${bk.closed} closed so far, ${bk.right} right.`); }
  if (eod) {
    const done = st.lots.filter(l => l.status === 'closed' && l.fill && l.exitPx), avg = done.length ? done.reduce((a, l) => a + (l.exitPx / l.fill - 1), 0) / done.length * 100 : 0;
    parts.push(`Proof check: ${done.length} of 60 trades, ${done.length ? Math.round(bk.right / done.length * 100) : 0}% right (need 80%), average ${avg >= 0 ? '+' : ''}${avg.toFixed(1)}% a trade (need +1%).`);
  }
  return parts.join(' ');
}
function investTick() {
  const c = nowCtx(), mins = minsNow(), wd = new Date().toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
  if (['Sat', 'Sun'].includes(wd) || process.env.INVEST_ASK === '0') return;
  if (state.invest?.day !== c.day) state.invest = { day: c.day };
  const v = state.invest, pending = state.pendingQ && Date.now() - state.pendingQ.at < 10 * 60e3;
  if (!v.asked && mins >= INVEST_ASK_MIN && mins < INVEST_ASK_MIN + 90 && !pending) {
    v.asked = true; state.pendingQ = { type: 'invest', at: Date.now() }; saveState();
    return deliver("Would you like an update on today's investments, sir?", 'Jarvis', true);
  }
  if (v.eod && !v.eodSent && mins >= INVEST_EOD_MIN && mins < INVEST_EOD_MIN + 120) { v.eodSent = true; saveState(); return deliver(`End of day, sir. ${investSummary(true)}`, 'Elis'); }
  // No answer to the morning question counts as 'not now': he is asked again when he leaves work.
  if (v.asked && !v.eod && !v.declined && !v.reasked && !(state.pendingQ?.type === 'invest' && Date.now() - state.pendingQ.at < 10 * 60e3)) { v.declined = true; saveState(); }
  const leftShop = state.departed && placeKey(state.departed.place) === 'shop' && Date.now() - state.departed.at < 30 * 60e3;
  if (v.declined && !v.reasked && !pending && mins >= 780 && (leftShop || mins >= INVEST_REASK_MIN) && mins < 1260) {
    v.reasked = true; state.pendingQ = { type: 'invest', at: Date.now(), again: true }; saveState();
    return deliver("Heading out, sir. Would you like today's investment update now?", 'Jarvis', true);
  }
  // 2026-12-24 (Owner: "I have not gotten any updates"): if the second question also goes unanswered, the day's summary is sent anyway
  // as a written update and a phone notification. Only a spoken 'no' to the second question means no update.
  if (v.reasked && !v.eod && !v.saidNo && !v.autoSent && !(state.pendingQ?.type === 'invest' && Date.now() - state.pendingQ.at < 10 * 60e3) && mins < 1380) {
    v.autoSent = true; saveState(); let sum = ''; try { sum = investSummary(true); } catch (e) { sum = 'I could not read the books just now.'; }
    pushNtfy('Elis today', sum).catch(() => {}); return deliver(`Today's investments, sir. ${sum}`, 'Elis');
  }
}
function investAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (t.split(' ').length > 8) { state.pendingQ = null; saveState(); return false; }
  const yes = SHOP_NO.test(t) || /^(not now|later|maybe later)\b/.test(t) ? false : SHOP_YES.test(t) || /^(go ahead|tell me|let s hear|update me|please)\b/.test(t) ? true : null;
  if (yes === null) return false;
  state.pendingQ = null; const v = state.invest || (state.invest = { day: nowCtx().day });
  let reply;
  if (yes) { v.eod = true; let sum = ''; try { sum = investSummary(false); } catch (e) { sum = 'I could not read the books just now.'; } reply = `${sum} I will update you at the end of the day.`; }
  else { if (q.again) { v.saidNo = true; reply = 'Very good, sir. No update today.'; } else { v.declined = true; reply = 'Very good, sir. I will ask again when you leave work.'; } }
  saveState(); broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
if (!process.env.JARVIS_SMOKE) { setInterval(investTick, 60_000); setTimeout(investTick, 20_000); }
// Owner 2026-12-31: a silent phone update at 9:40 ET every weekday after Elis's morning trades, without being asked.
// What Elis bought and sold this morning, then the two-part summary (locked in vs still open). Priority 2 = no sound or buzz.
function elisMorningText() {
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), buys = [], sells = [];
  const st = elisSwing20.state();
  for (const l of st.lots) { if (l.entryDay === day && l.fill) buys.push(`Model 1 ${l.sym}`); if (l.closedDay === day && l.exitPx) sells.push(`Model 1 ${l.sym} ${l.exitPx >= l.fill ? '+' : '-'}${money(Math.abs((l.exitPx - l.fill) * l.qty))}`); }
  for (const [n, m] of [['Perfect Storm', elisRocket], ['Model 2', elisModel2]]) {
    try { for (const t of m.state().trades || []) { if (t.entryDay === day && t.fill) buys.push(`${n} ${t.sym}`); if (t.closedDay === day && t.exitPx) sells.push(`${n} ${t.sym} ${t.exitPx >= t.fill ? '+' : '-'}${money(Math.abs((t.exitPx - t.fill) * t.qty))}`); } } catch {}
  }
  return `This morning: ${buys.length ? 'bought ' + buys.join(', ') : 'no buys'}; ${sells.length ? 'sold ' + sells.join(', ') : 'no sells'}. ${elisTwoParts()}`;
}
function elisMorningTick() {
  const c = nowCtx(), mins = minsNow(), wd = new Date().toLocaleDateString('en-US', { weekday: 'short', timeZone: 'America/New_York' });
  if (['Sat', 'Sun'].includes(wd) || process.env.ELIS_MORNING === '0' || mins < 580 || mins > 660) return;
  if (state.elisMorning === c.day) return;
  let txt; try { txt = elisMorningText(); } catch (e) { return; }
  state.elisMorning = c.day; saveState();
  pushNtfy('Elis this morning', txt, null, null, null, '2', 1500).catch(() => {});
}
if (!process.env.JARVIS_SMOKE) setInterval(elisMorningTick, 60_000);
// 2026-12-31: daily bars for every stock Elis has traded (all books, since 2026-11-01), published after each deploy and nightly
// to elis/research/traded-bars.json, so Claude can check exits (money left on the table) without the Railway keys.
async function dumpTradedBars() {
  const syms = new Set();
  try { for (const l of elisSwing20.state().lots) syms.add(l.sym); } catch {}
  for (const m of [elisRocket, elisModel2]) { try { for (const t of m.state().trades || []) if (t.fill) syms.add(t.sym); } catch {} }
  const list = [...syms].filter(Boolean), out = {};
  for (let i = 0; i < list.length; i += 50) {
    let pt = '';
    do {
      const j = await elis.api(elis.DATA, `/v2/stocks/bars?symbols=${list.slice(i, i + 50).map(encodeURIComponent).join(',')}&timeframe=1Day&start=2026-11-01&adjustment=split&feed=sip&limit=10000${pt ? '&page_token=' + pt : ''}`);
      for (const [k, bs] of Object.entries(j?.bars || {})) (out[k] ||= []).push(...bs.map(b => [b.t.slice(0, 10), b.o, b.h, b.l, b.c]));
      pt = j?.next_page_token || '';
    } while (pt);
  }
  let r = '';
  for (let t = 0; t < 6; t++) { r = await elisLearn.publish('elis/research/traded-bars.json', JSON.stringify({ at: new Date().toISOString(), n: list.length, bars: out })); if (r === 'ok') break; await new Promise(z => setTimeout(z, 15000)); }
  console.log('traded bars publish:', r, list.length, Object.keys(out).length); return r;
}
if (!process.env.JARVIS_SMOKE) { setTimeout(() => dumpTradedBars().catch(e => elisLearn.publish('elis/research/traded-bars-error.txt', String(e.stack || e)).catch(() => {})), 30_000); setInterval(() => { if (minsNow() === 1215) dumpTradedBars().catch(() => {}); }, 60_000); }

if (!process.env.JARVIS_SMOKE) { setInterval(mealTick, 60_000); setTimeout(mealTick, 15_000); }

// ---------- comings and goings: arrive / leave events from any location update (app open, or the app's background reports) ----------
// Hysteresis: you are "at" a place inside its radius, and only "left" once you are 120 m past it, so GPS jitter at the edge
// does not make Jarvis greet you twice. Events turn into at most one short remark each, rate limited, quiet at night.
// Items (the Places box / voice): trigger arrive | leave | heading (said when he is headed there), once = fire then delete,
// kind bring = something to bring TO that place (said when he leaves anywhere else / says he's headed there; cleared on arrival).
const LEAVE_MARGIN = 120, QUIET_FROM = Number(process.env.QUIET_FROM ?? 22), QUIET_TO = Number(process.env.QUIET_TO ?? 6);
const CONFIRM_MS = Number(process.env.PLACE_CONFIRM_MIN || 1) * 60e3, REARM_MS = Number(process.env.ARRIVE_REARM_MIN || 30) * 60e3;
// A leave from a place must hold LEAVE_CONFIRM_MIN before it counts, and the same place is never announced as left twice within DEPART_DEDUPE_MIN (stop-and-go, GPS/geofence glitch).
const LEAVE_CONFIRM_MS = Number(process.env.LEAVE_CONFIRM_MIN || 3) * 60e3, DEPART_DEDUPE_MS = Number(process.env.DEPART_DEDUPE_MIN || 30) * 60e3;
function recentDeparture(name) { // was a departure from this place already announced / answered / denied inside the window?
  const k = placeKey(name || ''), now = Date.now(), w = DEPART_DEDUPE_MS;
  return !!k && ((state.leftAt?.[k] && now - state.leftAt[k] < w) || (state.notLeft?.[k] && now - state.notLeft[k] < w) || (state.lastCheck && placeKey(state.lastCheck.from || '') === k && now - state.lastCheck.at < w) || (state.departed && placeKey(state.departed.place || '') === k && now - state.departed.at < w));
}
const MAX_REMARKS_HOUR = Number(process.env.MAX_REMARKS_HOUR || 4);
function placeFor(L, prevKey) {
  let best = null;
  for (const p of state.places) {
    const d = km(L, p) * 1000, r = (p.radius || 150) + (placeKey(p.name) === prevKey ? LEAVE_MARGIN : 0);
    if (d <= r && (!best || d < best.d)) best = { ...p, d };
  }
  return best;
}
const quietNow = () => { const h = nowCtx().h; return QUIET_FROM > QUIET_TO ? h >= QUIET_FROM || h < QUIET_TO : h >= QUIET_FROM && h < QUIET_TO; };
function remarkAllowed() {
  const now = Date.now(); state.remarks = (state.remarks || []).filter(t => now - t < 3600e3);
  return !quietNow() && state.remarks.length < MAX_REMARKS_HOUR;
}
const listJoin = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const dueItem = (r, now) => r.on !== false && (!r.lastShown || r.once || now - r.lastShown > (r.cooldownHours ?? 20) * 3600e3) && (!r.time || r.time === nowCtx().tod)
  && (!r.days || (r.days === 'weekends') === nowCtx().weekend);
// Lines for an event at a place. Once-items always fire; the others roll their chance. Fired once-items are removed.
function eventLines(trigger, placeName, roll = Math.random, always = false) {
  const now = Date.now(), k = placeKey(placeName), out = [];
  const hits = state.reminders.filter(r => r.kind !== 'bring' && r.trigger === trigger && placeKey(r.place) === k && dueItem(r, now));
  for (const r of hits) if (always || r.once || roll() * 100 < (r.chance ?? 40)) { r.lastShown = now; out.push(r.text); if (r.kind === 'question') state.pendingQ = { id: r.id, at: now }; }
  state.reminders = state.reminders.filter(r => !(r.once && r.lastShown === now && hits.includes(r)));
  return out.slice(0, 2);
}
// Voice names are loose ("camden", "the camden house"): exact key first, then a unique partial match.
function findPlace(name) {
  const k = placeKey(name); if (!k) return null;
  return state.places.find(p => placeKey(p.name) === k) || state.places.find(p => placeKey(p.name).includes(k) || (k.length > 3 && k.includes(placeKey(p.name)))) || null;
}
const bringFor = name => state.reminders.filter(r => r.kind === 'bring' && placeKey(r.place) === placeKey(name) && r.on !== false);
function bringLine(name) { const b = bringFor(name); return b.length ? `Don't forget to bring ${listJoin(b.map(r => r.text))} to ${name}.` : ''; }
// Where is he probably going next? Kept simple on purpose: evenings from work go home; shop-day mornings from home go to the shop.
function guessNext(fromKey) {
  const c = nowCtx(), home = state.places.find(p => p.kind === 'home'), shop = shopPlace();
  if (fromKey === 'shop' && home && c.h >= 15) return home;
  if (home && fromKey === placeKey(home.name) && shop && SHOP_DAYS.includes(c.wd.toLowerCase()) && c.h >= SHOP_FROM && c.h < SHOP_TO
      && state.workDay?.day !== c.day && state.shopAsk?.day !== c.day) { state.shopAsk = { day: c.day, at: Date.now(), pending: false }; return shop; }
  return null;
}
// Departure log (last 60): every vehicle-start and leave decision, fired or skipped, with the reason. GET /api/depart-log.
function dlog(event, detail) {
  const e = { t: new Date().toISOString(), event, ...detail };
  (state.departLog ||= []).push(e); state.departLog = state.departLog.slice(-60); saveState();
  console.log('depart:', JSON.stringify(e));
}
let pendingSay = null;
// Speak it if the app is connected (joined to the greeting if one is about to happen), otherwise send it to his phone.
// ---------- dynamic wording for departure / arrival lines ----------
// The templates above carry the FACTS (where, bring list, reminders, vehicle readings). varyLine() has the talk model re-say them fresh each time,
// using the time of day, the place, the trip, saved memory and the last few exchanges. Any failure, a timeout, a spent budget or a reply that drops a
// fact (place, bring item, number, the question mark) falls back to the original text, so nothing is ever lost. VARY_LINES=off turns it off.
const VARY_RECENT = {};
const VARY_KINDS = {
  depart: 'He just started the vehicle or left a saved place. Ask where he is headed / confirm the departure, and pass on any bring list, reminder or vehicle check offer in the text.',
  checklist: 'He just left a saved place. Ask what he needs to bring (tools, food, gas, anything for the dogs, anything for Princess) so he can answer by voice.',
  reply: 'He answered a departure question. Acknowledge naturally and pass on every bring item, reminder and offer in the text.',
  leave: 'He is leaving a place. One or two short sentences with everything in the text.',
  arrive: 'He just arrived somewhere. One or two short sentences with everything in the text.'
};
async function varyLine(kind, base) {
  try {
    base = String(base || '').replace(/\s+/g, ' ').trim();
    if (!base || process.env.VARY_LINES === 'off' || !TALK.apiKey || BRAIN !== 'openrouter' || overBudget('talk')) return base;
    const c = nowCtx(), title = process.env.USER_TITLE || 'sir', low = base.toLowerCase();
    const here = state.places.find(p => placeKey(p.name) === state.at);
    const dest = state.nav?.on && state.nav.dest ? state.nav.dest : headingFresh()?.name || state.pendingQ?.dest || '';
    const must = [...state.places.map(p => p.name), ...state.reminders.filter(r => r.kind === 'bring').map(r => r.text)].filter(n => n && low.includes(n.toLowerCase()));
    const recent = (VARY_RECENT[kind] ||= []);
    const hist = (state.history || []).slice(-4).map(h => `${h.role === 'user' ? 'User' : 'Jarvis'}: ${h.text}`).join('\n');
    const mem = (state.memory || []).slice(-25).map(m => m.fact).join(' | ');
    const system = `You are Jarvis, the user's personal assistant, speaking aloud to him (call him "${title}" at most once, or not at all). Re-say the TEXT in fresh, natural, conversational words, as someone who knows him and remembers the context, not a form being read. ${VARY_KINDS[kind] || ''}\n` +
      `Rules: keep EVERY fact in the TEXT (place names, bring items worded as given, reminders, numbers, offers). If the TEXT asks a question, you must still ask it (end with a question mark). Add nothing that is not in the TEXT or the context; no new promises, no invented facts. ` +
      `Use the context only to colour the phrasing (time of day, where he is and is headed, his habits and preferences), lightly, never reciting it. Plain speech, no lists, no emoji, no quotes, at most ${Math.max(2, Math.ceil(base.split(/[.?!]\s/).length) + 1)} sentences. Reply with ONLY the spoken line.\n` +
      `Do not reuse the wording of these recent versions:\n${recent.map(r => '- ' + r).join('\n') || '(none)'}`;
    const prompt = `Context: ${c.wd} ${c.tod}, ${c.h}:00${here ? `; he is at ${here.name}` : ''}${dest ? `; headed to ${dest}` : ''}.${mem ? `\nWhat you remember about him: ${mem}` : ''}${hist ? `\nRecent conversation:\n${hist}` : ''}\n\nTEXT: ${base}`;
    const r = await talk({ cfg: { ...TALK, model: talkModel(), reasoning: 'none' }, system, prompt, tools: [], webSearch: false, maxRounds: 1, maxTokens: 260, budgetUsd: 0.01, signal: AbortSignal.timeout(Number(process.env.VARY_TIMEOUT_MS || 5000)) });
    addSpend(r.cost, 'talk');
    let out = String(r.text || '').replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim().replace(/^["“](.*)["”]$/, '$1');
    if (r.error || !out || out.length > base.length * 3 + 160) return base;
    const lo = out.toLowerCase();
    if (/[?]/.test(base) && !out.includes('?')) return base;
    if (must.some(n => !lo.includes(n.toLowerCase()))) return base;
    if ((base.match(/\d+(?:\.\d+)?/g) || []).some(n => !out.includes(n))) return base;
    recent.push(out); if (recent.length > 5) recent.shift();
    console.log(`vary ${kind}: "${base.slice(0, 70)}" -> "${out.slice(0, 90)}"`);
    return out;
  } catch (e) { console.warn('vary failed:', String(e.message || e).slice(0, 100)); return base; }
}
function deliver(text, title = 'Jarvis', question = false, vary = '') {
  if (vary) { const base = tripDedupe(String(text).replace(/\s+/g, ' ').trim()); return varyLine(vary, base).then(t => deliverNow(t, title, question, vary)); }
  return deliverNow(text, title, question, vary);
}
// Arrival and leaving lines are spoken aloud by the phone app's background service when the app screen is not connected: no notification.
// The service polls /api/say-next; if it does not pick the line up within 90 s (phone off, service dead) it falls back to the notification.
const sayQ = [];
const SPOKEN_VARY = new Set(['arrive', 'leave', 'road']);
async function sayClipFile(text) {
  if (!process.env.FISH_API_KEY) return '';
  const file = alertFile(text);
  if (!fs.existsSync(file)) { const out = await fishFetch(text.slice(0, 400)); if (!out.r) return ''; fs.writeFileSync(file, Buffer.from(await out.r.arrayBuffer())); }
  return file;
}
function queueSpoken(text, title, ask = false) {
  const it = { id: crypto.randomBytes(5).toString('hex'), text, title, at: Date.now(), taken: false, ask };
  sayQ.push(it); while (sayQ.length > 6) sayQ.shift();
  setTimeout(() => { const i = sayQ.indexOf(it); if (i < 0) return; sayQ.splice(i, 1); if (it.taken) return; console.log(`  spoken line not picked up, sending notification: ${text}`); holdLine(text, false); alertOut(title, text).catch(() => {}); }, 90000);
}
let lastQ = { k: '', at: 0 };
function deliverNow(text, title = 'Jarvis', question = false, vary = '') {
  if (muteActive()) { const t = String(text || '').replace(/\s+/g, ' ').trim(); if (t) { remember('jarvis', t); console.log(`mute mode: not said: ${t.slice(0, 80)}`); } return; }   // mute mode: recorded, never spoken or pushed
  if (deferTalk(() => deliverNow(text, title, question, vary), text)) return;
  text = tripDedupe(text.replace(/\s+/g, ' ').trim());
  if (question && text) { const k = text.toLowerCase(), now = Date.now(); if ((lastQ.k === k && now - lastQ.at < 10 * 60e3) || now - lastQ.at < 90e3) return; lastQ = { k, at: now }; }   // no back-to-back duplicate questions
  if (!text || quietBlocks(CRITICAL_ALERT.test(title) || CRITICAL_ALERT.test(text))) return;
  (state.remarks ||= []).push(Date.now()); saveState();
  remember('jarvis', text);
  if (clients.size) {
    pendingSay = { text, at: Date.now() };
    // A question (leaving / departure prompts) is spoken live and answered by voice: no notification while the app is connected.
    setTimeout(() => { if (pendingSay?.text === text) { pendingSay = null; broadcast({ type: 'say', text, speak: true }); } }, question ? 300 : busy ? 6000 : 2500);
  } else {
    // A QUESTION with the app closed is spoken aloud by the phone's background service, which then brings Jarvis to the front with the mic open to hear the answer
    // (no notification to tap). It is held first so that if the line is not picked up (phone off, service dead) or he opens the app, it is still asked.
    if (question && !silentActive()) { holdLine(text, true); queueSpoken(text, title, true); return; }
    if (!question && SPOKEN_VARY.has(vary) && !silentActive()) { queueSpoken(text, title); return; }
    // App not connected: a notification is the only way to reach him; the question is also held and spoken when he opens the app.
    // The question itself is NOT sent as a notification: the push only says to open Jarvis, who then asks it aloud.
    // Every line is also held and spoken aloud the moment the app opens, and sent as a Jarvis-voice audio clip (Telegram) so it is heard, not just read.
    holdLine(text, question);
    sendVoiceClip(title, text).catch(() => {});
    alertOut(title, text).catch(() => {});   // the push carries the real question; no vague "I have a question" ping
  }
}
// Jarvis actually saying the line: Fish JARVIS voice clip (cached by text) sent as a Telegram audio message. Needs FISH_API_KEY + Telegram; otherwise silent no-op.
async function sendVoiceClip(title, text) {
  if (silentActive() || muteActive()) return;   // silent / mute mode mutes phone alerts too
  if (!process.env.FISH_API_KEY || !process.env.TELEGRAM_BOT_TOKEN) return;
  const chat = await tgChatId(); if (!chat) return;
  const file = alertFile(text);
  if (!fs.existsSync(file)) { const out = await fishFetch(text.slice(0, 400)); if (!out.r) return; fs.writeFileSync(file, Buffer.from(await out.r.arrayBuffer())); }
  const f = new FormData(); f.append('chat_id', chat); f.append('title', String(title).slice(0, 60)); f.append('caption', text.slice(0, 900));
  f.append('audio', new Blob([fs.readFileSync(file)], { type: 'audio/mpeg' }), 'jarvis.mp3');
  await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendAudio`, { method: 'POST', body: f, signal: AbortSignal.timeout(20000) });
}
// A question alert (departure checklist, "leaving?") must be answerable: send it through Telegram, where the user can reply
// straight from the notification (see tgPoll), falling back to the normal push with a link that opens Jarvis.
async function alertOut(title, text) {
  const q = state.pendingQ;
  if (q && Date.now() - q.at < 15000) {
    // Pushover is the user's alert app (custom Jarvis sound): question alerts always go there. Telegram, when set, only adds a copy he can reply to.
    if (process.env.TELEGRAM_BOT_TOKEN && process.env.PUSHOVER_APP_TOKEN) pushTelegram(title, text).then(e => e && console.warn('telegram copy failed:', e)).catch(() => {});
    const err = await push(title, text, (publicBase() ? publicBase().replace(/\/+$/, '') + '/open' : undefined));
    console.log(`alert-out "${title}": ${err || 'sent'}`); return err;
  }
  const err = await push(title, text); console.log(`alert-out "${title}": ${err || 'sent'}`); return err;
}
// Lines sent while the app was closed are held on disk (state.held, survives redeploys) until he opens the app, then spoken.
// Questions keep for 45 min, other lines 20 min; up to 4 queued, oldest first. Oct 7 fix: the push said "I have a question"
// but resuming the app (tapping the notification) never sent the startup greeting, so the held question was never asked.
const HELD_Q_MS = 45 * 60e3, HELD_MS = 20 * 60e3;
function holdLine(text, question) {
  const now = Date.now();
  state.held = (state.held || []).filter(h => h.text !== text && now - h.at < (h.q ? HELD_Q_MS : HELD_MS));
  state.held.push({ text, at: now, q: !!question }); state.held = state.held.slice(-4); saveState();
}
function takeHeld() {
  const now = Date.now(), live0 = (state.held || []).filter(h => now - h.at < (h.q ? HELD_Q_MS : HELD_MS));
  if (!(state.held || []).length) return '';
  // A question the phone already SPOKE aloud (background service) is not said twice: just open the mic for his answer.
  const heard = live0.filter(h => h.q && h.spoken && now - h.spoken < 5 * 60e3), live = live0.filter(h => !heard.includes(h));
  if (heard.length) { if (state.pendingQ) state.pendingQ.at = now; setTimeout(() => broadcast({ type: 'listen' }), 900); }
  state.held = [];
  // The question is being asked NOW: restart its answer window so his reply counts as the answer.
  if (live.some(h => h.q) && state.pendingQ) state.pendingQ.at = now;
  saveState();
  return live.map(h => h.text).join(' ');
}
const takePendingSay = () => { const p = pendingSay; pendingSay = null; const live = p && Date.now() - p.at < (p.ttl || 10000) ? p.text : ''; const h = takeHeld(); return [live, h].filter(Boolean).map(t => ' ' + t).join(''); };
// App brought to the front (notification tap, resume, reconnect): speak whatever was held for him.
function speakHeld() { const t = takeHeld(); if (!t) return false; remember('jarvis', t); broadcast({ type: 'say', text: t, speak: true }); return true; }
let moveTimer = null;
function onMove() {
  const L = state.location; if (!L) return;
  const prevKey = state.at || '', pl = placeFor(L, prevKey), key = pl ? placeKey(pl.name) : '';
  const now = Date.now(), prev0 = state.places.find(p => placeKey(p.name) === prevKey);
  if (!state.atInit) { state.at = key; state.atSince = now; state.atInit = true; state.lastPlace = key; saveState(); return; } // fresh/wiped state: learn where he is, do not greet
  if (key === prevKey) { if (state.cand) { state.cand = null; saveState(); } return; } // back inside (or never left): jitter, forget the candidate
  // Debounce: a change of place only counts once the new reading has held for CONFIRM_MS (one stray fix at the edge never flips the state).
  if (state.cand?.key !== key) { state.cand = { key, since: now, n: 1 }; saveState(); }
  else state.cand.n++;
  // A stationary phone sends no new fix, so re-check shortly after the confirm window instead of waiting for the next report.
  // Arriving well inside the perimeter (or leaving well outside it) confirms at once.
  const deep = pl ? pl.d <= (pl.radius || 150) * .6 : !!prev0 && km(L, prev0) * 1000 > (prev0.radius || 150) + LEAVE_MARGIN + 150;
  const confirmMs = !pl && prev0 ? LEAVE_CONFIRM_MS : CONFIRM_MS; // leaving needs a sustained time away; a brief glitch is not a departure
  if (!deep && (now - state.cand.since < confirmMs || state.cand.n < 2)) { clearTimeout(moveTimer); moveTimer = setTimeout(onMove, confirmMs + 5000); return; }
  state.cand = null;
  const prev = state.places.find(p => placeKey(p.name) === prevKey);
  const dupeLeave = !!prev && recentDeparture(prev.name); // already announced (or denied) for this trip: update state, say nothing
  if (prev && !(state.leftAt?.[prevKey] && dupeLeave)) (state.leftAt ||= {})[prevKey] = now; // keep the FIRST leave time so the window is not extended by repeats
  const rearmed = !pl || !state.leftAt?.[key] || now - state.leftAt[key] >= REARM_MS; // same place re-entered soon after leaving: no new greeting
  state.at = key; state.atSince = Date.now(); state.lastPlace = key; saveState();
  setPres(pl ? pl.name : '', 'gps');
  const c = nowCtx(), parts = [];
  if (prev && dupeLeave) dlog('leave-suppressed', { place: prev.name, why: 'already announced/denied within window' });
  if (prev && !dupeLeave) { // left somewhere
    const dep = state.departed?.answered && placeKey(state.departed.place) === prevKey && now - state.departed.at < 45 * 60e3 ? state.departed : (tripOn() ? { answered: true } : null); // an ANSWERED departure question (this trip) counts as handled, whatever place it recorded
    if (!pl) armVscan(); // every departure from any saved place gets the vehicle-check offer after the where/bring answers
    dlog('leave', { place: prev.name, vehicleHandled: !!dep, arrivedAt: pl ? pl.name : null, quiet: quietNow(), clients: clients.size });
    if (!dep) parts.push(...eventLines('leave', prev.name, Math.random, true));
    const dest = pl || dep ? null : guessNext(prevKey);
    if (!pl && !dep) parts.push(askChecklist(prev.name, dest)); // every departure from a saved place: ask what to bring, right now
    if (dest) {
      if (placeKey(dest.name) === 'shop') state.workDay = { day: c.day, on: true }; // checklist replaces the "Headed to the shop?" question
    } else if (!pl && !dep) { // not a guessable trip: mention anything waiting to be brought somewhere
      const other = state.places.find(p => p.name !== prev.name && bringFor(p.name).length);
      if (other) parts.push(bringLine(other.name));
    }
    if (!pl && dest) { const b = bringLine(dest.name); if (b) parts.push(b); }
    if (!pl && !dep && !parts.length) parts.push(prev.kind === 'home' ? 'Leaving home, sir.' : `Leaving ${prev.name}, sir.`); // one short line on a departure, but not when this trip's departure question was already asked/answered (Oct 23: redundant re-fire)
  }
  if (pl && rearmed) { // arrived somewhere
    state.trip = null; state.heading = null;   // trip over: the next start asks again
    if (key === 'shop') { state.workDay = { day: c.day, on: true }; if (state.shopAsk) state.shopAsk.pending = false; }
    const brought = bringFor(pl.name);
    if (brought.length) { parts.push(`Hope you remembered ${listJoin(brought.map(r => r.text))}, sir.`); state.reminders = state.reminders.filter(r => !brought.includes(r)); }
    const lc = state.lastCheck;
    const firstToday = (state.arrived ||= {})[key] !== c.day; state.arrived[key] = c.day;
    parts.push(...eventLines('arrive', pl.name, Math.random, true));
    if (!parts.length) parts.push(pl.kind === 'home' ? 'Welcome home, sir.' : firstToday ? `Welcome to ${pl.name}, sir.` : `Arrived at ${pl.name}, sir.`); // always one short line on an arrival
  }
  saveState();
  const text = parts.filter(Boolean).join(' ');
  const leaving = !!prev && !pl && !dupeLeave, speak = !!text && (leaving || !quietNow() || parts.some(t => /bring|remembered|grab|before you go|you left/i.test(t))); // a departure is always announced, even in quiet hours
  if (prev) dlog('leave-announce', { place: prev.name, spoken: speak, text: text.slice(0, 120) });
  if (speak) deliver(text, leaving ? `Leaving ${prev.name}` : pl ? pl.name : 'Jarvis', leaving, leaving ? (state.pendingQ?.type === 'checklist' ? 'checklist' : 'leave') : 'arrive');
  if (speak && leaving && state.lastCheck && !state.lastCheck.answered) { state.lastCheck.pushed = true; saveState(); }   // it reached his phone: no repeat on arrival
}
// Departure checklist: asked aloud the moment he leaves a saved place; his answer becomes bring items for the destination.
const CHECK_ITEMS = 'Tools, food, gas, anything for the dogs, anything for Princess?';
function checklistQuestion(dest, arrive) {
  if (arrive) return `You left ${arrive} before I got your list, sir. Anything you need to bring back to ${arrive}? ${CHECK_ITEMS}`;
  const to = !dest ? '' : placeKey(dest.name) === 'shop' ? ' to the shop' : dest.kind === 'home' ? ' home' : ` to ${dest.name}`;
  return `Before you go, anything you need to remember to bring${to}, sir? ${CHECK_ITEMS}`;
}
function askChecklist(fromName, dest, arrive) {
  state.pendingQ = { type: 'checklist', from: fromName, dest: dest ? dest.name : '', arrive: !!arrive, at: Date.now() };
  state.lastCheck = { from: fromName, at: Date.now(), answered: false };
  return checklistQuestion(dest, arrive ? fromName : '');
}
const DEST_STMT = /^(?:(?:yeah|yes|yep|well|um|uh|okay|ok|so)\s+)*(?:i\s?m |im |we\s?re |we are |i am )?(?:going|headed|heading|off|driving|running|on my way)\s+(?:over |back |out )?(?:to|for|into)\s+(?:the )?([a-z0-9' &.-]{2,40})$|^(?:i\s?m |im )?(?:going|headed|heading) (home)$/;
const CHECK_NO = /^(no|nope|nah|nothing|none|not really|i'?m good|im good|all set|all good|got everything|got it all|i have everything|that'?s all)\b/;
const CHECK_CMD = /^(what|whats|what's|how|when|where|who|why|play|pause|stop|turn|call|text|open|set|show|tell|check|is|are|do|does|did|can|could|will)\b|\?$/;
const CHECK_FILL = /^(?:(?:yeah|yes|yep|um|uh|okay|ok|well|and|also|so)\s+)*(?:i\s+(?:need|want|have|got)\s+(?:to\s+)?)?(?:(?:bring|take|grab|get|pick up|add)\s+)?(?:the\s+)?/;
async function checklistAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  const say = async reply => { reply = await varyLine('reply', reply); broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true }); return true; };
  if (Date.now() - q.at > 3 * 60e3 || (CHECK_CMD.test(t) && !CHECK_NO.test(t))) return false; // stale or an unrelated request: let it through, keep nothing
  const done = () => { tripAnswered(); state.pendingQ = null; if (state.lastCheck) state.lastCheck.answered = true; saveState(); };
  if (CHECK_NO.test(t)) { done(); return say('Very good, sir. Safe travels.' + await vscanTail()); }
  if (/^(yes|yeah|yep|yup|i do|i did)$/.test(t)) { q.at = Date.now(); saveState(); return say('What is it, sir?'); }
  const stated = t.match(DEST_STMT);   // "headed to the shop" / "going home": a destination, never a bring item
  if (stated) {
    const sd = stated[1] || stated[2], p = findPlace(sd), items = q.items || [];
    for (const it of items) await handlers.bring_add({ place: p ? p.name : sd, item: it });
    setHeading(sd, q.from);
    const tail = p ? await tripTail(p) : '';
    return say([`Very good, sir. Headed ${p ? (p.kind === 'home' ? 'home' : 'to ' + p.name) : 'to ' + sd}.`, items.length ? `${listJoin(items)} noted.` : '', p ? bringLine(p.name) : '', ...(p ? eventLines('heading', p.name, Math.random, true) : []), tail].filter(Boolean).slice(0, 4).join(' ') + await vscanTail());
  }
  // Destination: the one guessed at departure, else a saved place named in the answer ("...for the camden house").
  let dest = q.dest ? findPlace(q.dest) : null, body = t;
  if (!dest) {
    const named = state.places.find(p => new RegExp(`\\b(?:to|for|at)\\s+(?:the\\s+)?${placeKey(p.name).replace(/[^a-z0-9 ]/g, '')}\\b`).test(t));
    if (named) { dest = named; body = t.replace(new RegExp(`\\s*\\b(?:to|for|at)\\s+(?:the\\s+)?${placeKey(named.name).replace(/[^a-z0-9 ]/g, '')}\\b`), ''); }
  }
  if (!dest && q.items?.length) { // items already taken down; this answer should be the destination
    const p = findPlace(t.replace(/^(?:i'?m )?(?:going |headed |heading )?(?:to |for )?(?:the )?/, ''));
    if (p) { for (const it of q.items) await handlers.bring_add({ place: p.name, item: it }); const all = q.items; done(); setHeading(p.name, q.from); return say(`Noted, sir. ${listJoin(all)} for ${p.name}.`); }
    if (!CHECK_CMD.test(t) && t.split(' ').length <= 5) { for (const it of q.items) await handlers.bring_add({ place: t, item: it }); const all = q.items; done(); setHeading(t, q.from); return say(`Noted, sir. ${listJoin(all)}, and you are headed to ${t}.`); }
  }
  const items = body.split(/\s*(?:,|;|\band\b|\bplus\b|\balso\b)\s*/).map(x => x.replace(CHECK_FILL, '').replace(/[.!]+$/, '').trim()).filter(x => x.length > 1);
  if (!items.length) return false;
  if (!dest) { q.items = [...(q.items || []), ...items]; q.at = Date.now(); saveState(); return say(`Got ${listJoin(items)}. Where are you headed, sir?`); }
  const all = [...(q.items || []), ...items];
  for (const it of all) await handlers.bring_add({ place: dest.name, item: it });
  tripAnswered(); state.pendingQ = null; if (state.lastCheck) state.lastCheck.answered = true; setHeading(dest.name, q.from);
  return say([`Noted, sir. ${listJoin(all)} for ${dest.name}.`, await tripTail(dest)].filter(Boolean).join(' ') + await vscanTail());
}
// Yes / no to "Headed home, sir?"
async function destAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  if (t.split(' ').length > 6) { state.pendingQ = null; saveState(); return false; }
  const yes = SHOP_NO.test(t) ? false : SHOP_YES.test(t) ? true : null;
  if (yes === null) return false;
  state.pendingQ = null; saveState();
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  let reply;
  if (placeKey(q.place) === 'shop') reply = await shopDay(yes);
  else if (!yes) reply = 'Very good, sir.';
  else { setHeading(q.place); reply = ['Very good, sir.', bringLine(q.place), ...eventLines('heading', q.place), await tripTail({ name: q.place })].filter(Boolean).join(' '); }
  if (yes && placeKey(q.place) === 'shop') setHeading(q.place);
  if (yes) reply += await vscanTail();
  remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true });
  return true;
}
// Vehicle start = he is about to leave (first departure trigger). Asked once per drive, answered here with no AI call.
const DEPART_YES = /^(yes|yeah|yep|yup|leaving|i'?m leaving|heading out|headed out|taking off|on my way|going)\b/, DEPART_NO = /^(no|nope|nah|not yet|staying|just (?:warming|starting|checking)|not leaving)\b/;
// Where is he parked? Same hysteresis as onMove (radius + LEAVE_MARGIN for the place he is known to be at), so a rounded fix just outside the perimeter still counts as "at the shop".
function hereNow() {
  const L = state.location; if (!L || Date.now() - Date.parse(L.at) > 6 * 3600e3) return null;
  const p = placeFor(L, state.at || ''); return p ? state.places.find(x => x.name === p.name) || p : null;
}
// ONE trip = one set of questions. From the first departure question until he arrives somewhere (max TRIP_MS), once he has answered ANY departure
// question (engine start, checklist, destination) no other departure question is asked, and a reminder sentence already spoken is not spoken again.
const TRIP_MS = 45 * 60e3;
const tripOn = () => { const t = state.trip; return !!t && !!t.answeredAt && Date.now() - t.answeredAt < TRIP_MS; };
function tripAnswered() { const t = state.trip && Date.now() - state.trip.at < TRIP_MS ? state.trip : (state.trip = { at: Date.now(), said: [] }); t.answeredAt = Date.now(); }
// The answer to "where are you headed?" is remembered for the whole trip (departure -> drive -> arrival): state.heading {name, place, at}.
// It closes the open departure questions (never re-asked), feeds the brain context and the spoken-line wording, and clears on arrival.
const headingFresh = () => { const h = state.heading; return h && Date.now() - h.at < TRIP_MS ? h : null; };
function setHeading(name, from) {
  const p = findPlace(name), label = p ? p.name : String(name || '').trim().slice(0, 60); if (!label) return null;
  state.heading = { name: label, place: p ? p.name : '', from: from || '', at: Date.now() };
  tripAnswered(); if (['depart', 'checklist', 'dest'].includes(state.pendingQ?.type)) state.pendingQ = null;
  if (state.departed) state.departed.answered = true; if (state.lastCheck) state.lastCheck.answered = true;
  saveState(); return state.heading;
}
const headingContext = () => { const h = headingFresh(); return h ? `\nHeading: he told you he is headed to ${h.name}${h.from ? ` from ${h.from}` : ''}. That question is ANSWERED; never ask where he is headed again this trip, and tailor what you say to ${h.name}.` : ''; };
// A destination-aware tail: ETA if Maps is live, the shop's day, else a short note per kind of place. Used by every departure reply.
async function tripTail(dest) {
  const p = dest && findPlace(dest.name || dest), key = p ? placeKey(p.name) : '', bits = [];
  if (navLive() && state.nav.eta) bits.push(`Maps has you there at ${state.nav.eta}.`);
  if (key === 'shop') { state.workDay = { day: nowCtx().day, on: true }; const l = await shopDay(true).catch(() => ''); if (l && l !== 'Very good, sir.') bits.push(l.replace(/^Very good, sir\.\s*/, '')); }
  else if (p?.kind === 'home') bits.push('I will have the house in order.');
  return bits.join(' ');
}
function tripDedupe(text) {
  const t = state.trip; if (!t || Date.now() - t.at > TRIP_MS) return text;
  const said = new Set(t.said || []);
  const keep = String(text).split(/(?<=[.?!])\s+/).filter(sn => {
    const k = sn.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
    if (k.length < 25 || !/bring|forget|remember|before you go|headed|leaving|grab|safe travels/.test(k)) return true;
    if (said.has(k)) return false; said.add(k); return true;
  });
  t.said = [...said].slice(-40); return keep.join(' ');
}
function vehicleDeparture(v) {
  if (tripOn() || headingFresh()) return '';   // already answered for this trip: never ask again
  { const h = hereNow(); if (h && recentDeparture(h.name) && state.notLeft?.[placeKey(h.name)]) return ''; } // he said he had not left: no second departure question
  if (state.corrected && Date.now() - state.corrected < 10 * 60e3) return '';   // he just told Jarvis where he is: do not ask again
  if (!hereNow() && state.lastDepartAt && Date.now() - state.lastDepartAt < TRIP_MS) return '';   // stop-and-go away from a saved place (store stop, restart) is the same trip, not a fresh departure
  state.lastDepartAt = Date.now();
  state.trip = { at: Date.now(), said: [], answeredAt: 0 };
  const here = hereNow(), opts = [];
  const nextGuess = here ? guessNext(placeKey(here.name)) : null;
  if (nextGuess) opts.push(nextGuess.name); // only a real guess is offered; never list every saved place
  state.pendingQ = { type: 'depart', from: here ? here.name : '', vehicle: v.name, at: Date.now() };
  state.departed = { place: here ? here.name : '', at: Date.now(), answered: false };
  saveState();
  const lead = here ? `Leaving ${placeKey(here.name) === 'shop' ? 'the shop' : here.kind === 'home' ? 'home' : here.name}, sir? Where are you headed?` : 'Where are you headed, sir?';
  return opts.length ? `${lead} ${listJoin(opts)}?` : lead;
}
// Third departure prompt: a one-line OFFER of the full vehicle check, chained after the "where to / bring list" answer. Yes = read vehicle_scan aloud; no = dropped for the trip.
const fuelWords = p => p == null ? '' : p >= 90 ? 'full' : p >= 68 ? 'about three quarters' : p >= 40 ? 'about half' : p >= 20 ? 'about a quarter' : `down to ${Math.round(p)} percent`;
// A vehicle reading is LIVE only if a vehicle_scan succeeded moments ago (v.lastOk). Anything else is a stored snapshot and must be said so, never quoted as current.
const LIVE_MS = 3 * 60e3, isLive = v => !!v.reachable && !!v.lastOk && Date.now() - v.lastOk < LIVE_MS;
const storedDate = v => v.last?.at ? new Date(v.last.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: process.env.TZ || undefined }) : '';
const unreachWhy = r => r.code === 'bt_off' || /bluetooth is off/i.test(r.why || '') ? 'phone Bluetooth is off' : /app is not open/i.test(r.why || '') ? "the Jarvis app isn't open on the phone" : /did not answer|no answer in time/i.test(r.why || '') ? "the phone didn't answer in time" : "the dongle isn't answering (out of range, or the truck is off)";
const storedNote = v => v.last ? ` I only have a stored reading from ${storedDate(v)}, which isn't current, so I won't quote it.` : '';
// Departure from ANY saved place (GPS leave, missed engine start) arms the offer too: armVscan(). Engine start arms it with fresh readings;
// a leave-armed offer re-reads the dongle first, and says plainly when the truck cannot be reached (Bluetooth off, out of range).
function armVscan() {
  const v = (state.vehicles || [])[0]; if (!v) return;
  const o = state.vscan, now = Date.now(), A = state.vAsked;
  if (o && now - o.at < 20 * 60e3 && !o.offered && o.leave) return; // already armed for this leave
  if (o && now - o.at < 20 * 60e3 && !o.offered && !o.leave) { o.leave = true; return; } // engine-start ask still pending: the leave just makes sure it is asked
  if (A && now - A.at < 4 * 60e3) return; // just asked: no nagging
  if (A && A.result === 'yes' && now - A.at < 30 * 60e3) return; // he already got the data this trip
  state.vscan = { vehicle: v.name, at: now, offered: false, leave: true };
}
// Offer wording rotates and uses the live readings. First ask (none in the last 3 h) introduces it; a repeat ask is a short follow-up.
const pick = a => a[Math.floor(Math.random() * a.length)];
function vOfferLine(v) {
  const d = v.last || {}, A = state.vAsked, again = !!A && Date.now() - A.at < 3 * 3600e3, n = (d.dtcs || []).length;
  if (again) return pick(["Still want that vehicle data, sir?", `The offer's still open on the ${v.name} data, sir.`, 'Want the vehicle data now that we are rolling, sir?', `Any interest in the ${v.name} readings, sir?`]);
  const bits = [];
  if (d.fuelPct != null) bits.push(`fuel is ${fuelWords(d.fuelPct)}`);
  if (d.volts) bits.push(`battery is at ${Number(d.volts).toFixed(1)} volts`);
  bits.push(d.mil ? 'the check engine light is on' : n ? 'there are trouble codes stored' : 'no trouble codes showing'); // never the codes themselves unless he asks
  const b = () => bits.splice(Math.floor(Math.random() * bits.length), 1)[0], x = b(), y = bits.length ? b() : '', up = t => t[0].toUpperCase() + t.slice(1);
  return pick([`Would you like the vehicle data, sir? ${up(x)}.`, `I'm connected to the ${v.name}, sir. Want the vehicle data?`, `Sir, the ${v.name} is talking to me: ${x}${y ? ' and ' + y : ''}. Shall I give you the full vehicle data?`, `Care for the vehicle data, sir? ${up(y || x)}.`, `Would you like a rundown on the ${v.name}, sir?`]);
}
function vOffered(v) { state.pendingQ = { type: 'vscan', vehicle: v.name, at: Date.now() }; const A = state.vAsked; state.vAsked = { at: Date.now(), vehicle: v.name, n: (A && Date.now() - A.at < 3 * 3600e3 ? A.n : 0) + 1, result: null }; saveState(); }
// Engine start: ask on its own, not gated by the departure sequence, anywhere. Only after a live scan succeeded (obdScan just did).
function engineStartOffer(v, delayMs) {
  setTimeout(async () => {
    try {
      const o = state.vscan; if (!o || o.offered || o.vehicle !== v.name) { dlog('start-offer-skip', { why: 'already offered or disarmed' }); return; }
      if (!isLive(v)) { const r = await Promise.race([obdScan(v, 'asked').catch(e => ({ ok: false, why: e.message })), new Promise(res => setTimeout(() => res({ ok: false, why: 'no answer in time' }), 12000))]); if (!r.ok) { dlog('start-offer-skip', { why: 'not live: ' + r.why }); return; } }
      if (!v.last?.rpm) { dlog('start-offer-skip', { why: 'engine not running' }); return; }
      o.offered = true; vOffered(v); lastQ = { k: '', at: 0 };
      dlog('start-offer', { vehicle: v.name, n: state.vAsked.n });
      deliverNow(vOfferLine(v), 'Jarvis', true, '');
    } catch (e) { console.warn('start offer', e.message); }
  }, delayMs);
}
async function vscanTail() { // returns the offer to append to a departure reply (and arms the yes/no), or ''
  const o = state.vscan; if (!o || o.offered || Date.now() - o.at > 20 * 60e3) return '';
  const v = vFind(o.vehicle); if (!v) return '';
  o.offered = true;
  if (!isLive(v)) {
    const r = await Promise.race([obdScan(v, 'asked').catch(e => ({ ok: false, why: e.message })), new Promise(res => setTimeout(() => res({ ok: false, why: 'no answer in time' }), 12000))]);
    if (!r.ok) { saveState(); return ` I couldn't connect to the ${v.name}, sir: ${unreachWhy(r)}.${storedNote(v)} Fix that and ask me to scan the ${v.name}.`; }
  }
  const line = vOfferLine(v); vOffered(v);
  return ' ' + line;
}
const VSCAN_YES = /^(yes|yeah|yep|yup|sure|please|go ahead|do it|read it|full check|full report|okay|ok|why not|let'?s hear it)\b/, VSCAN_NO = /^(no|nope|nah|skip|skip it|not now|no thanks|no thank you|i'?m good|im good|that'?s ok|thats ok|never mind|nevermind|don'?t)\b/;
function vSpoken(v) {
  const d = v.last, bits = [`Live reading from the ${v.name}. Battery ${d.volts ?? 'unknown'} volts`, `check engine light ${d.mil ? 'on' : 'off'}`];
  if (!(d.dtcs || []).length && !(d.pending || []).length) bits.push('no trouble codes'); // codes are never read out here: vscanReadout asks first
  if (d.readiness?.ready) bits.push((d.readiness.notReady || []).length ? `emissions monitors not ready: ${d.readiness.notReady.join(', ')}` : 'emissions monitors all ready');
  if (d.trims) bits.push(`fuel trims ${Object.entries(d.trims).map(([k, x]) => `${k} ${x} percent`).join(', ')}`);
  if (d.coolantC != null) bits.push(`coolant ${Math.round(d.coolantC * 1.8 + 32)} degrees Fahrenheit`);
  if (d.fuelPct != null) bits.push(`fuel ${Math.round(d.fuelPct)} percent`);
  return bits.join('. ') + '.';
}
// Codes are NEVER spoken unprompted: only that the light is on / codes exist, then ask. The codes are read only on his yes or an explicit ask.
function codesAsk(v, codes, who = 'your') {
  const n = codes.length, l = pick([`Sir, ${who} check engine light is on.`, `Sir, ${who} check engine light is showing.`]);
  return `${l} There ${n > 1 ? 'are several codes' : 'is a code'} — would you like to know ${n > 1 ? 'what they are' : 'what it is'}, or should we revisit this later?`;
}
function armCodesAsk(v, codes) { if (codes.length && !['depart', 'checklist', 'vscan'].includes(state.pendingQ?.type)) state.pendingQ = { type: 'vscan_explain', vehicle: v.name, codes, at: Date.now() }; }
async function vscanReadout(v) {
  const r = await obdScan(v, 'asked').catch(e => ({ ok: false, why: e.message }));
  let line;
  if (!r.ok) line = `I couldn't reach the ${v.name}, sir: ${unreachWhy(r)}.${storedNote(v)}`;
  else {
    line = vSpoken(v);
    const all = [...new Set([...(v.last.dtcs || []), ...(v.last.pending || [])])];
    if (all.length) { line += ' ' + codesAsk(v, all, `the ${v.name}'s`); state.pendingQ = { type: 'vscan_explain', vehicle: v.name, codes: all, at: Date.now() }; }
  }
  saveState(); remember('jarvis', line); broadcast({ type: 'say', text: line, speak: true });
}
async function vscanExplainAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  state.pendingQ = null; saveState();
  if (Date.now() - q.at > 5 * 60e3 || t.split(' ').length > 8) return false;
  broadcast({ type: 'log', role: 'user', text }); remember('user', text);
  if (VSCAN_NO.test(t) || /^(later|revisit|maybe later|not yet|later on|we can revisit)\b/.test(t)) { const l = 'Very good, sir. We will revisit it later.'; remember('jarvis', l); broadcast({ type: 'say', text: l, speak: true }); return true; }
  if (!VSCAN_YES.test(t) && !/^(tell me|what are (they|the codes)|what is it|read (them|the codes)|the codes)\b/.test(t)) return false;
  ask(`He said yes: state the code${q.codes.length > 1 ? 's' : ''} out loud and explain trouble code ${q.codes.join(', ')} on the ${q.vehicle} in plain words: likely causes, how urgent, cheapest check first.`).catch(() => {});
  return true;
}
async function vscanAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  const say = reply => { broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true }); return true; };
  if (Date.now() - q.at > 5 * 60e3 || t.split(' ').length > 8) { state.pendingQ = null; saveState(); return false; }
  if (VSCAN_NO.test(t)) { state.pendingQ = null; if (state.vAsked) state.vAsked.result = 'no'; saveState(); return say('Very good, sir.'); }
  if (VSCAN_YES.test(t)) {
    state.pendingQ = null; if (state.vAsked) state.vAsked.result = 'yes'; saveState();
    const v = vFind(q.vehicle); if (!v) return say('I lost track of the vehicle, sir. Ask me to scan it.');
    vscanReadout(v).catch(e => console.warn('vscan readout', e.message)); // fresh full read, spoken when it lands (the answer handler has a 15 s limit)
    return say(`Reading the ${v.name} now, sir.`);
  }
  state.pendingQ = null; saveState(); return false; // unrelated request: let it through, no repeat
}
async function departAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  const say = async reply => { reply = await varyLine('reply', tripDedupe(reply) || 'Very good, sir.'); broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true }); return true; };
  const finish = () => { tripAnswered(); state.pendingQ = null; if (state.departed) state.departed.answered = true; if (q.from) state.lastCheck = { from: q.from, at: Date.now(), answered: true }; saveState(); };
  if (Date.now() - q.at > 10 * 60e3 || t.split(' ').length > 10) { state.pendingQ = null; saveState(); return false; }
  if (DEPART_NO.test(t)) { state.pendingQ = null; state.departed = null; state.trip = null; saveState(); return say('Very good, sir.'); }
  let dest = state.places.find(p => p.name !== q.from && new RegExp(`\\b${placeKey(p.name).replace(/[^a-z0-9 ]/g, '')}\\b`).test(t)) || findPlace(t.replace(/^(?:i'?m )?(?:going |headed |heading |leaving )?(?:to |for )?(?:the )?/, ''));
  if (dest && q.from && dest.name === q.from) dest = null;
  if (!dest && DEPART_YES.test(t)) dest = q.from ? guessNext(placeKey(q.from)) : null;
  const named = !dest && !DEPART_YES.test(t) && t.match(/^(?:i'?m |im |we'?re )?(?:going|headed|heading|off|driving|running) (?:over )?(?:to|for|into) (?:the )?([a-z0-9' &.-]{2,40})$/); // an unsaved destination ("headed to Lowe's"): answer it here so the vehicle-check offer still follows
  if (named) { finish(); setHeading(named[1], q.from); const lv = q.from ? eventLines('leave', q.from, Math.random, true) : []; return say([`Very good, sir. Headed to ${named[1]}.`, ...lv].slice(0, 2).join(' ') + await vscanTail()); }
  if (!dest && !DEPART_YES.test(t) && !CHECK_CMD.test(t) && t.split(' ').length <= 4 && t.length > 2) { // a bare unsaved place ("Lowe's", "the Camden house"): that IS the answer, remember it
    finish(); setHeading(t, q.from); const lv = q.from ? eventLines('leave', q.from, Math.random, true) : [];
    return say([`Very good, sir. Headed to ${t}.`, ...lv].slice(0, 2).join(' ') + await vscanTail());
  }
  if (!dest) { // leaving, destination unknown: still give the leave reminders for here
    if (!DEPART_YES.test(t)) { state.pendingQ = null; saveState(); return false; } // unrelated request: let it through
    finish();
    const lv = q.from ? eventLines('leave', q.from, Math.random, true) : [];
    return say([...lv, 'Safe travels, sir.'].slice(0, 2).join(' ') + await vscanTail());
  }
  finish(); setHeading(dest.name, q.from);
  const parts = [...(q.from ? eventLines('leave', q.from, Math.random, true) : []), bringLine(dest.name), ...eventLines('heading', dest.name, Math.random, true)].filter(Boolean);
  const tail = await tripTail(dest);
  return say((parts.length ? parts.slice(0, 3) : [`Very good, sir. Headed ${dest.kind === 'home' ? 'home' : 'to ' + dest.name}.`]).concat(tail ? [tail] : []).join(' ') + await vscanTail());
}
handlers.heading_to = async ({ place }) => {
  const p = findPlace(place);
  if (!p) { setHeading(place, hereNow()?.name); return `Say this: Very good, sir. Headed to ${place}.`; }
  setHeading(p.name, hereNow()?.name);
  return ['Say this:', bringLine(p.name) || `Nothing on the list for ${p.name}.`, ...eventLines('heading', p.name, Math.random, true), await tripTail(p)].filter(Boolean).join(' ');
};
// ---------- Google Maps navigation awareness (read-only) ----------
// Tasker on the phone watches the Google Maps notification and POSTs its text to /api/nav?token=. We parse destination + ETA,
// treat a new trip to a saved place like "heading to" it (bring list + heading items), and clear on "arrived" or when updates stop.
const NAV_STALE_MS = Number(process.env.NAV_STALE_MIN || 10) * 60e3;
const NAV_ARRIVED = /\b(you have arrived|you['’]?ve arrived|arrived at|arrived)\b/i;
function parseNav(b) {
  const f = k => String(b[k] ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const parts = [f('title'), f('text'), f('sub'), f('big')].filter(Boolean), all = parts.join(' | ');
  const ev = f('event').toLowerCase();
  const arrived = ev === 'arrived' || NAV_ARRIVED.test(all);
  const end = ev === 'end' || ev === 'stop' || ev === 'ended';
  let dest = f('dest');
  if (!dest) for (const p of parts) { const m = p.match(/\b(?:to|toward|towards|destination:?)\s+(.{2,80}?)(?:\s*[|·•]\s*|$)/i); if (m && !/^(?:the )?(?:left|right|north|south|east|west)\b/i.test(m[1]) && !/\bturn\b/i.test(p.slice(0, m.index))) { dest = m[1].trim(); break; } }
  let eta = f('eta');
  if (!eta) { const m = all.match(/\b(?:ETA\s*:?\s*)?(\d{1,2}:\d{2}\s*(?:[AP]\.?M\.?)?)/i); if (m) eta = m[1].toUpperCase().replace(/\./g, ''); }
  let minutes = null; const h = all.match(/(\d+)\s*(?:h|hr|hrs|hour|hours)\b/i), mi = all.match(/(\d+)\s*(?:min|mins|minutes)\b/i);
  if (h || mi) minutes = (h ? +h[1] * 60 : 0) + (mi ? +mi[1] : 0);
  return { arrived, end, dest: dest.slice(0, 80), eta, minutes, raw: all.slice(0, 200) };
}
function navLive() { const n = state.nav; return !!(n?.on && Date.now() - n.updatedAt < NAV_STALE_MS); }
function navArrive(pl) { // same effects as a GPS arrival, so bring items clear and arrive triggers fire; GPS will find state.at already set
  const key = placeKey(pl.name); if (state.at === key) return '';
  const c = nowCtx(), parts = [], now = Date.now();
  state.at = key; state.atSince = now; state.lastPlace = key; state.cand = null; state.heading = null; state.trip = null; setPres(pl.name, 'gps');
  if (key === 'shop') { state.workDay = { day: c.day, on: true }; if (state.shopAsk) state.shopAsk.pending = false; }
  const brought = bringFor(pl.name);
  if (brought.length) { parts.push(`Hope you remembered ${listJoin(brought.map(r => r.text))}, sir.`); state.reminders = state.reminders.filter(r => !brought.includes(r)); }
  const firstToday = (state.arrived ||= {})[key] !== c.day; state.arrived[key] = c.day;
  parts.push(...eventLines('arrive', pl.name, Math.random, true));
  if (!parts.length) parts.push(pl.kind === 'home' ? 'Welcome home, sir.' : firstToday ? `Welcome to ${pl.name}, sir.` : `Arrived at ${pl.name}, sir.`);
  return parts.join(' ');
}
function navUpdate(body) {
  const p = parseNav(body || {}), now = Date.now(), prev = state.nav, wasOn = navLive();
  if (p.arrived || p.end) {
    const dest = p.dest || prev?.dest || '', pl = dest ? findPlace(dest) : null;
    state.nav = { on: false, dest: '', place: '', eta: '', minutes: null, updatedAt: now, endedAt: now, lastDest: dest, arrived: !!p.arrived };
    let line = '';
    if (p.arrived && wasOn && pl) line = navArrive(pl);
    saveState();
    if (line) deliver(line, pl.name, false, 'arrive');
    return { ok: true, navigating: false, arrived: !!p.arrived };
  }
  if (!p.dest && !p.eta && !p.minutes && !wasOn) return { ok: true, ignored: true }; // a Maps notification that is not turn-by-turn
  const dest = p.dest || (wasOn ? prev.dest : ''), pl = dest ? findPlace(dest) : null;
  const isNew = !wasOn || (dest && prev?.dest && placeKey(dest) !== placeKey(prev.dest));
  state.nav = { on: true, dest, place: pl ? pl.name : '', eta: p.eta || (wasOn ? prev.eta : ''), minutes: p.minutes ?? (wasOn ? prev.minutes : null), startedAt: isNew ? now : prev.startedAt, updatedAt: now };
  if (isNew && pl && !(state.navHeaded?.place === pl.name && now - state.navHeaded.at < 30 * 60e3)) {
    state.navHeaded = { place: pl.name, at: now }; setHeading(pl.name, currentPlace()?.name);
    const here = currentPlace(), parts = [];
    if (here && placeKey(here.name) !== placeKey(pl.name)) { parts.push(...eventLines('leave', here.name, Math.random, true)); state.departed = { place: here.name, at: now, answered: true }; }
    parts.push(bringLine(pl.name) || '', ...eventLines('heading', pl.name, Math.random, true));
    const text = parts.filter(Boolean).slice(0, 3).join(' ') || `Heading to ${pl.name}, sir.${state.nav.eta ? ' ETA ' + state.nav.eta + '.' : ''}`;
    saveState(); deliver(text, `Heading to ${pl.name}`, true, 'depart');
  } else saveState();
  return { ok: true, navigating: true, dest, place: state.nav.place || null, eta: state.nav.eta || null };
}
handlers.maps_nav_status = async () => {
  const n = state.nav;
  if (!n) return 'No Google Maps navigation has been reported. (Needs the Tasker watcher; set it up from /api/nav-setup.)';
  const age = Math.round((Date.now() - n.updatedAt) / 60000);
  if (!navLive()) return `Not navigating. ${n.arrived ? `Last trip ended with an arrival${n.lastDest ? ' at ' + n.lastDest : ''}` : n.lastDest ? `Last destination was ${n.lastDest}` : n.on ? `Last Maps update was ${age} min ago` : 'No active trip'} (updated ${age} min ago).`;
  return `Navigating: yes. Destination: ${n.dest || 'unknown'}${n.place ? ` (saved place ${n.place})` : ''}. ETA: ${n.eta || 'unknown'}${n.minutes != null ? `, about ${n.minutes} min left` : ''}. Last updated ${age} min ago.`;
};
if (!process.env.JARVIS_SMOKE) setInterval(() => { if (state.nav?.on && !navLive()) { state.nav = { ...state.nav, on: false, lastDest: state.nav.dest, dest: '', place: '' }; saveState(); } }, 60_000);
// ---------- Co-pilot: unprompted, rare suggestions while the user is driving ----------
// Driving = Google Maps trip live, or the truck engine seen running (OBD) recently. Today only a meal nudge: not eaten in this meal slot +
// a food fact in long-term memory (+ a nearby spot if GOOGLE_PLACES_KEY is set). Max COPILOT_MAX_DAY per day, once per topic per trip,
// a decline silences that meal for the day, never over a pending question or in quiet hours. Offer, not nag.
const COPILOT_MAX_DAY = Number(process.env.COPILOT_MAX_DAY || 2), COPILOT_SETTLE_MS = Number(process.env.COPILOT_SETTLE_MIN || 6) * 60e3;
const mealSlot = mins => mins >= 360 && mins < 660 ? 'breakfast' : mins >= 690 && mins < 870 ? 'lunch' : mins >= 1050 && mins < 1230 ? 'dinner' : '';
// ONE driving-context detector feeds the whole travel protocol (stage 2). Movement = phone GPS speed (Android sends m/s; else derived from
// consecutive fixes) and/or OBD speed, >= MOVE_MPH. Engine running alone (rpm) is NOT movement: that is stage 1 (the "leaving?" question).
// Stays "moving" for MOVE_HOLD_MIN after the last moving signal (red lights, stops), then the trip ends.
const MOVE_MPH = Number(process.env.MOVE_MPH || 5), MOVE_HOLD = Number(process.env.MOVE_HOLD_MIN || 5) * 60e3;
function driveSignal(src, mph) {
  const now = Date.now(), dr = state.drive ||= { moving: false };
  dr.mph = Math.round(mph); dr.src = src;
  if (!(mph >= MOVE_MPH)) return;
  dr.lastMoveAt = now;
  if (!dr.moving) { dr.moving = true; dr.since = now; driveStart(src, mph); }
}
function driveFix(lat, lon, speedMs) { // every phone position (background /api/loc or app websocket)
  const now = Date.now(), dr = state.drive ||= { moving: false }, pf = dr.fix;
  dr.fix = { lat, lon, t: now };
  if (pf && km(pf, { lat, lon }) >= 0.03) dr.brg = bearing(pf, { lat, lon }); // direction of travel for road alerts
  let mph = Number.isFinite(speedMs) && speedMs >= 0 ? speedMs * 2.237 : null;
  if (mph == null && pf && now - pf.t >= 15e3 && now - pf.t <= 10 * 60e3) mph = km(pf, { lat, lon }) * 0.621 / ((now - pf.t) / 3600e3);
  if (mph != null) driveSignal('gps', mph);
}
async function driveStart(src, mph) { // movement just began: stage 2 of the travel protocol (copilotTick picks the trip up within a minute)
  if (src === 'gps') await obdNudge().catch(() => {}); // phone is moving: read the dongle NOW (success = phone in range, engine start gets seen before the question below); out of range just fails quietly
  const now = Date.now(), d = state.departed;
  const asked = tripOn() || !!headingFresh() || (state.vehicles || []).some(v => v.lastDepart && now - v.lastDepart < 45 * 60e3) || (d && now - d.at < 45 * 60e3);
  const qFresh = !!state.pendingQ && now - (state.pendingQ.at || 0) < 3 * 60e3;   // answers are only accepted for 3 min; an older question must not block this one (Oct 4: a stale one silenced the 12:18 departure)
  if (state.pendingQ && !qFresh) state.pendingQ = null;
  dlog('drive-start', { src, mph: Math.round(mph), askedAtStart: !!asked, pendingQ: qFresh, nav: navLive(), at: state.at || null });
  if (!asked && !qFresh && !navLive()) { // engine-start question was missed (app asleep, dongle out of range): ask it now
    state.departed = null;
    const rv = (state.vehicles || []).find(x => x.last?.rpm && now - Date.parse(x.last.at || 0) < 10 * 60e3); // truck seen running just now: the vehicle-check offer can follow the answer
    if (rv) state.vscan = { vehicle: rv.name, at: now, offered: false }; else armVscan();
    deliver(vehicleDeparture({ name: rv ? rv.name : 'phone' }), 'Jarvis', true, 'depart');
  }
  saveState();
}
if (!process.env.JARVIS_SMOKE) setInterval(() => { const dr = state.drive; if (dr?.moving && Date.now() - (dr.lastMoveAt || 0) > MOVE_HOLD) { dr.moving = false; dr.endedAt = Date.now(); dlog('drive-end', { minutes: Math.round((dr.endedAt - dr.since) / 60e3) }); saveState(); } }, 30_000);
function isDriving() { return navLive() || !!state.drive?.moving; }
const MEAL_DEFAULTS = { lunch: { food: 'chicken sandwiches', chain: 'Chick-fil-A' } };
// Breakfast depends on the ROUTE, never on memory: home to shop = bacon, egg and cheese at McDonald's or Hardee's; Wawa breakfast burritos only on the
// Camden house to shop route. Chick-fil-A is lunch/dinner ONLY and is never offered for breakfast.
function breakfastPref() {
  const h = headingFresh(), camden = /camden/i.test(`${h?.from || ''} ${h?.name || ''} ${hereNow()?.name || ''}`);
  return camden ? { food: 'breakfast burritos', chain: 'Wawa', chains: ['Wawa'] } : { food: "a bacon, egg and cheese at McDonald's or Hardee's", chain: "McDonald's", chains: ["McDonald's", "Hardee's"] };
}   // the user's stated preferences; a memory fact naming that meal wins
function foodPref(slot) { // slot-specific memory fact, else the built-in default for that slot, else any liked-food fact; chain = a capitalised "at/from X"
  const SLOTS = ['breakfast', 'lunch', 'dinner'];
  const find = ok => {
    for (const m of [...state.memory].reverse()) {
      const f = m.fact, food = f.match(/\b(?:likes?|loves?|enjoys?|favou?rites?(?: \w+)? (?:is|are)|usually (?:gets|orders|eats)|always (?:gets|orders|eats))\s+(?:the\s+|a\s+|an\s+)?([a-z][a-z' -]{2,40}?)(?:\s+(?:from|at|for|when|on|in)\b|[.,;]|$)/i);
      if (!food || !/food|eat|meal|breakfast|lunch|dinner|burrito|sandwich|pizza|coffee|taco|burger|wawa|chick/i.test((m.topic || '') + ' ' + f)) continue;
      const named = SLOTS.filter(x => new RegExp('\\b' + x + '\\b', 'i').test(f));
      if (!ok(named)) continue;
      const chain = f.match(/\b(?:at|from)\s+([A-Z][\w'&-]+(?: [A-Z][\w'&-]+)?)/);
      return { food: food[1].trim(), chain: chain ? chain[1] : '' };
    }
    return null;
  };
  if (slot === 'breakfast') return breakfastPref();
  const any = find(n => !n.length || (slot && n.includes(slot)));
  return find(n => slot && n.includes(slot)) || MEAL_DEFAULTS[slot] || any || null;
}
async function nearbySpot(pref) { // optional: needs GOOGLE_PLACES_KEY; any failure just means no place is named
  const key = process.env.GOOGLE_PLACES_KEY, L = state.location;
  if (!key || !L || Date.now() - Date.parse(L.at) > 5 * 60e3) return null;
  for (const chain of pref.chains || [pref.chain || pref.food || pref.query]) {
  try {
    const r = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', signal: AbortSignal.timeout(6000),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.location,places.currentOpeningHours.openNow' },
      body: JSON.stringify({ textQuery: chain, maxResultCount: 3, locationBias: { circle: { center: { latitude: L.lat, longitude: L.lon }, radius: 3000 } } }) });
    if (!r.ok) continue;
    const p = ((await r.json()).places || []).find(x => x.currentOpeningHours?.openNow !== false && x.location);
    if (!p) continue;
    return { name: p.displayName?.text || chain, miles: km(L, { lat: p.location.latitude, lon: p.location.longitude }) * 0.621 };
  } catch { /* try the next chain */ }
  }
  return null;
}
async function copilotTick() {
  const now = Date.now(), c = nowCtx();
  const cp = state.copilot = (state.copilot?.day === c.day ? state.copilot : { day: c.day, sent: 0, declined: [], ate: [], topics: [] });
  if (!isDriving()) { if (cp.trip && !cp.tripEnd) cp.tripEnd = now; return; }
  if (!cp.trip || (cp.tripEnd && now - cp.tripEnd > 20 * 60e3)) { cp.trip = now; cp.topics = []; }   // a new drive
  cp.tripEnd = null;
  if (cp.sent >= COPILOT_MAX_DAY || now - cp.trip < COPILOT_SETTLE_MS || now - (cp.lastAt || 0) < 40 * 60e3) return;
  if (quietNow() || state.pendingQ || busy) return;
  const slot = mealSlot(minsNow());
  if (!slot || cp.topics.includes('meal') || cp.declined.includes('meal:' + slot) || cp.ate.includes(slot)) return;
  if (slot === 'breakfast' && state.meal?.day === c.day && state.meal.kind === 'both') return;
  const pref = foodPref(slot) || { food: '', chain: '', query: slot + ' food' };   // no stored preference: still offer, generic
  cp.topics.push('meal'); cp.lastAt = now; cp.sent++;   // claimed before the await so a slow lookup cannot double-fire
  const spot = await nearbySpot(pref);
  const when = `You haven't had ${slot} yet, sir.`;
  const tail = spot ? ` There's a ${spot.name} about ${spot.miles < 1.5 ? 'a mile' : Math.round(spot.miles) + ' miles'} out.${pref.food ? ` I know you like ${pref.food}; maybe stop by.` : ' Maybe stop by.'}` : (pref.food ? ` I know you like ${pref.food}; maybe stop for some.` : ' Say the word and I will find a spot.');
  state.pendingQ = { type: 'copilot', slot, at: now }; saveState();
  deliver(when + tail, 'Jarvis', true);
}
async function copilotAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  const say = r => { broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', r); broadcast({ type: 'say', text: r, speak: true }); return true; };
  state.pendingQ = null; const cp = state.copilot;
  if (!cp || t.split(' ').length > 8) { saveState(); return false; }
  if (/\b(already|just) (ate|eaten|had)|\bi (ate|had|ve eaten|have eaten)\b/.test(t)) { (cp.ate ||= []).push(q.slot); saveState(); return say('Noted, sir.'); }
  if (DEPART_NO.test(t) || SHOP_NO.test(t) || /^(not now|maybe later|i m good|im good|no thanks|no thank you|pass)\b/.test(t)) { (cp.declined ||= []).push('meal:' + q.slot); saveState(); return say('Very good, sir.'); }
  if (SHOP_YES.test(t) || /^(good idea|sounds good|will do|let s do it|okay|ok|sure)\b/.test(t)) { saveState(); return say('Enjoy, sir.'); }
  saveState(); return false;   // unrelated request: let it through
}
handlers.ate_now = async () => { const c = nowCtx(), s = mealSlot(minsNow()) || 'breakfast'; if (state.copilot?.day !== c.day) state.copilot = { day: c.day, sent: 0, declined: [], ate: [], topics: [] }; (state.copilot.ate ||= []).push(s); saveState(); return 'Recorded. Say "Noted, sir."'; };
if (!process.env.JARVIS_SMOKE) setInterval(() => copilotTick().catch(e => console.warn('copilot', e.message)), 60_000);
// Road alerts: while isDriving() and the GPS fix is fresh, poll incident feeds (roadwatch.js) every 60 s and speak accidents / closures / construction /
// hazards ahead in the direction of travel. Each incident once per trip, max one line per 45 s. Server-originated: no microphone input is involved.
const roadSeen = new Map(); let roadLast = 0, roadErr = 0;
async function roadTick() {
  const dr = state.drive, now = Date.now();
  if (!hasRoadFeed() || state.roadAlerts === false || !isDriving() || !dr?.fix || dr.brg == null || now - dr.fix.t > 2 * 60e3) return;
  if (quietNow() || now - roadLast < 45e3) return;
  for (const [k, t] of roadSeen) if (now - t > 3 * 3600e3) roadSeen.delete(k);
  try {
    const list = await incidentsAhead({ lat: dr.fix.lat, lon: dr.fix.lon }, dr.brg, Math.min(4, Math.max(1.5, (dr.mph || 30) / 60 * 3)));
    const i = list.find(x => !roadSeen.has(x.key)); if (!i) return;
    roadSeen.set(i.key, now); roadLast = now; roadErr = 0;
    const text = roadSay(i); dlog('road-alert', { text }); deliverNow(text, 'Jarvis', false, 'road');
  } catch (e) { if (roadErr++ % 10 === 0) console.warn('roadwatch', e.message); }
}
if (!process.env.JARVIS_SMOKE) setInterval(() => roadTick().catch(() => {}), 60_000);
handlers.road_alerts = async ({ on }) => { state.roadAlerts = !!on; saveState(); return !on ? 'Road alerts off.' : hasRoadFeed() ? 'Road alerts on. I will warn you while you drive.' : 'Road alerts on, but no traffic feed is connected yet (TOMTOM_KEY or HERE_API_KEY).'; };
// ---------- Road co-pilot / drive plan (2026-11-17) ----------
// Start (named place, or where he is) -> destination (named, or heading_to / Maps). driveplan.js lays out the OSRM route corridor and finds what
// is ON it and AHEAD (within DRIVEPLAN_CORRIDOR_MI of the line, never behind him). Food follows his rules (dpFood); stores = what he needs or is
// working on (args from the brain, else a cheap extraction from memory + recent talk + bring list); deals = one web-searched talk call.
// Spoken: 2-3 sentences. Full list (addresses, hours, prices) goes to the HUD only when he asks (held panel "drive_plan", or show:true).
// Offer: while driving to a known destination >= DRIVEPLAN_MIN_MI away, once per destination per 2 h: "Want me to check what's worth stopping for...?"
const DP_MIN_MI = Number(process.env.DRIVEPLAN_MIN_MI || 5);
let dpLast = null; const dpOffered = new Map(), dpGeo = new Map();
const homePlace = () => state.places.find(p => p.kind === 'home') || findPlace('home');
async function dpPoint(name, L) {
  const p = findPlace(name);
  if (p && Number.isFinite(p.lat)) return { name: p.name, key: placeKey(p.name), kind: p.kind || '', lat: p.lat, lon: p.lon };
  const bias = L || homePlace() || state.places.find(x => Number.isFinite(x.lat)); if (!bias) return null;
  const k = placeKey(name); let g = dpGeo.get(k);
  if (!g) { g = await geocodeDest(name, bias); if (g) dpGeo.set(k, g); }
  return g ? { name: String(name).trim(), key: k, kind: '', ...g } : null;
}
// His food rules, applied strictly: Chick-fil-A lunch/dinner only, never breakfast; no Chick-fil-A or Wawa on the home -> shop commute;
// breakfast is never eaten on the road: only on a trip TO the shop, as a pick-up for after he gets there (~10:00): McDonald's/Hardee's bacon,
// egg and cheese from home, Wawa breakfast burritos only from the Camden house. Any other trip in breakfast hours: no food stop.
function dpFood(from, to, slot) {
  const hk = placeKey(homePlace()?.name || 'home');
  const fromHome = !!from && (from.kind === 'home' || from.key === hk), toShop = !!to && (to.key === 'shop' || to.key === placeKey(shopPlace()?.name || 'shop')), fromCamden = /camden/i.test(from?.name || '');
  const commute = fromHome && toShop, c = nowCtx();
  if (!slot) return { chains: [] };
  if (state.copilot?.day === c.day && (state.copilot.ate || []).includes(slot)) return { chains: [], note: `You've had ${slot}.` };
  if (slot === 'breakfast') {
    if (!toShop) return { chains: [], note: 'No breakfast stop on the road.' };
    return fromCamden ? { chains: ['Wawa'], food: 'Wawa breakfast burritos', later: true } : { chains: ["McDonald's", "Hardee's"], food: "a bacon, egg and cheese", later: true };
  }
  let pref = foodPref(slot) || { food: 'chicken sandwiches', chain: 'Chick-fil-A' };   // Chick-fil-A (lunch AND dinner) by default, or a stored lunch/dinner preference
  if (pref && (commute ? /chick|wawa/i : /wawa/i).test(`${pref.chain} ${pref.food}`)) pref = null;
  return pref?.chain ? { chains: [pref.chain], food: pref.food } : { chains: [], note: commute ? 'No Chick-fil-A or Wawa on the shop run.' : '' };
}
const dpJson = s => { try { const m = String(s || '').match(/\{[\s\S]*\}/); return m ? JSON.parse(m[0]) : null; } catch { return null; } };
async function dpInterests() {   // what he needs / is working on / has been researching, from memory + recent talk + bring list
  if (!TALK.apiKey || BRAIN !== 'openrouter' || overBudget('talk')) return { stores: [], topics: [] };
  const mem = (state.memory || []).slice(-40).map(m => m.fact).join(' | ');
  const hist = (state.history || []).slice(-12).map(h => `${h.role === 'user' ? 'User' : 'Jarvis'}: ${h.text}`).join('\n');
  const bring = state.reminders.filter(r => r.kind === 'bring').map(r => `${r.text} (to ${r.place})`).join(', ');
  const r = await talk({ cfg: { ...TALK, model: talkModel(), reasoning: 'none' }, tools: [], webSearch: false, maxRounds: 1, maxTokens: 200, budgetUsd: 0.01, signal: AbortSignal.timeout(8000),
    system: 'From what is known about the user, list (a) "stores": up to 3 store chains or store types he plausibly needs to stop at on a drive for something he needs or a project he is working on right now (e.g. "Lowe\'s" for a home project, "AutoZone" for truck parts), only when clearly supported by the notes; (b) "topics": up to 3 products or topics he has been searching or researching lately. Reply ONLY with JSON {"stores":[],"topics":[]}.',
    prompt: `Memory: ${mem || '(none)'}\nBring list: ${bring || '(none)'}\nRecent conversation:\n${hist || '(none)'}` }).catch(() => null);
  if (r) addSpend(r.cost, 'talk');
  const j = dpJson(r?.text) || {};
  return { stores: (j.stores || []).map(String).filter(Boolean).slice(0, 3), topics: (j.topics || []).map(String).filter(Boolean).slice(0, 3) };
}
async function dpDeals(stores, topics) {   // current sales at the stores on the route + deals on what he has been researching (web search)
  if ((!stores.length && !topics.length) || !TALK.apiKey || BRAIN !== 'openrouter' || overBudget('talk')) return [];
  const c = nowCtx();
  const r = await talk({ cfg: { ...TALK, model: talkModel(), reasoning: 'none' }, tools: [], webSearch: true, maxRounds: 3, maxTokens: 500, budgetUsd: 0.05, signal: AbortSignal.timeout(35000),
    system: `Today is ${c.wd} ${new Date().toISOString().slice(0, 10)}. Search the web for sales and promotions running NOW (this week) at the given stores, and current deals on the given topics. Report only real offers you found in search results that are valid today; never invent one. Reply ONLY with up to 6 lines, each "- <store or topic>: <deal, with the price if given> (<valid through, or the source site>)". If you find nothing current, reply exactly "none".`,
    prompt: `Stores on his route: ${stores.join(', ') || '(none)'}\nTopics he has been researching: ${topics.join(', ') || '(none)'}` }).catch(() => null);
  if (r) addSpend(r.cost, 'talk');
  const t = String(r?.text || '').trim(); if (!t || /^none\b/i.test(t) || r?.error) return [];
  return t.split('\n').map(l => l.replace(/^[-*•\s]+/, '').replace(/[*_`#]/g, '').trim()).filter(l => l.length > 5).slice(0, 6);
}
const dpMi = m => m < 1 ? 'under a mile' : m < 1.5 ? 'about a mile' : `about ${Math.round(m)} miles`;
const dpTown = p => { const a = String(p.address || '').split(',').map(s => s.trim()); return a.length > 1 ? a[1].replace(/\s+[A-Z]{2}(\s+\d{5})?$/, '') : ''; };
const dpHoursShort = h => { const m = String(h || '').match(/[–-]\s*([0-9:]+\s*[AP]M)\s*$/i); return /open 24/i.test(h) ? 'open 24 hours' : /closed/i.test(h) ? 'closed today' : m ? `open till ${m[1].replace(/:00/, '')}` : ''; };
async function drivePlan({ from, to, needs, topics } = {}) {
  const L = state.location && Date.now() - Date.parse(state.location.at) < 10 * 60e3 ? state.location : null;
  const destName = to || headingFresh()?.name || (navLive() && state.nav.dest) || '';
  if (!destName) return { error: 'Where are you headed, sir?' };
  const here = hereNow(), startName = from || '';
  const dest = await dpPoint(destName, L);
  let start = startName ? await dpPoint(startName, L) : L ? { name: here?.name || headingFresh()?.from || 'your location', key: placeKey(here?.name || headingFresh()?.from || ''), kind: here?.kind || (headingFresh()?.from ? findPlace(headingFresh().from)?.kind || '' : ''), lat: L.lat, lon: L.lon } : null;
  if (!start && here && Number.isFinite(here.lat)) start = { name: here.name, key: placeKey(here.name), kind: here.kind || '', lat: here.lat, lon: here.lon };
  if (!dest) return { error: `I couldn't place ${destName} on the map, sir.` };
  if (!start) return { error: 'I have no fresh location for you, sir. Tell me where you are starting from.' };
  const rt = await dp.route(start, dest); if (!rt) return { error: 'The route service did not answer, sir. Try again in a minute.' };
  let along = 0; if (L && startName && isDriving()) { const pr = dp.project(rt, L); if (pr.off < 1) along = pr.along; }   // already driving this route: only what is still ahead
  const slot = mealSlot((minsNow() + Math.round(rt.minutes / 2)) % 1440) || mealSlot((minsNow() + Math.round(rt.minutes)) % 1440);
  const food = dpFood(start, dest, slot);
  const want = { stores: (needs || []).filter(Boolean), topics: (topics || []).filter(Boolean) };
  if (!want.stores.length && !want.topics.length) Object.assign(want, await dpInterests());
  const townsP = dp.corridorTowns(rt, along);
  const foodHits = (await Promise.all(food.chains.map(ch => dp.alongRoute(ch, rt, along, 2)))).flat().sort((a, b) => a.along - b.along);
  const storeHits = (await Promise.all(want.stores.map(s => dp.alongRoute(s, rt, along, 3)))).flat().sort((a, b) => a.along - b.along);
  const [towns, deals] = await Promise.all([townsP, dpDeals([...new Set(storeHits.map(s => s.name))].concat(want.stores.filter(s => !storeHits.some(h => h.query === s))).slice(0, 4), want.topics)]);
  const dn = dest.kind === 'home' ? 'home' : dest.name;
  const s = [`${Math.round(rt.miles - along)} miles to ${dn}, about ${Math.round(rt.minutes * (rt.miles - along) / (rt.miles || 1))} minutes${towns.length ? `, through ${listJoin(towns.slice(0, 4))}` : ''}.`];
  const f = foodHits[0];
  if (food.later) s.push(f ? `Breakfast waits for the shop around ten; ${f.name}${dpTown(f) ? ' in ' + dpTown(f) : ''} is on the way to grab ${food.food} for then.` : 'Breakfast waits for the shop around ten.');
  else if (f) s.push(`For ${slot}, ${f.name}${dpTown(f) ? ' in ' + dpTown(f) : ''} is right on the route, ${dpMi(f.ahead)} ahead.`);
  else if (food.chains.length) s.push(`No ${food.chains.join(' or ')} on the route.`);
  const st = storeHits[0];
  if (st) s.push(`${st.name}${dpTown(st) ? ' in ' + dpTown(st) : ''} is on the way${dpHoursShort(st.hours) ? ', ' + dpHoursShort(st.hours) : ''}${deals.length ? `, and I found ${deals.length === 1 ? 'a deal' : deals.length + ' deals'} worth a look` : ''}.`);
  else if (deals.length) s.push(`I found ${deals.length === 1 ? 'a deal' : deals.length + ' deals'} on what you've been looking at.`);
  const spoken = s.slice(0, 3).join(' ');
  const row = p => `- ${p.name}${p.address ? ' · ' + p.address : ''} · ${p.ahead} mi ahead, ${p.off} mi off route${p.hours ? ' · ' + p.hours : ''}`;
  const body = [`${start.name} → ${dest.name}: ${Math.round(rt.miles)} mi, ~${Math.round(rt.minutes)} min. Corridor: ${towns.join(' → ') || 'n/a'}.`,
    `Food (${slot || 'no meal due'}): ${food.note || (food.later ? `breakfast at the shop ~10:00, pick up ${food.food}` : food.food || '')}`, ...foodHits.map(row),
    `Stores${want.stores.length ? ' (' + want.stores.join(', ') + ')' : ''}:`, ...(storeHits.length ? storeHits.map(row) : ['- none on the corridor']),
    'Deals:', ...(deals.length ? deals.map(d => '- ' + d) : ['- none found']), `Source: ${dp.source()}, within ${dp.CORRIDOR_MI} mi of the route.`].filter(Boolean).join('\n');
  dpLast = { key: dest.key, at: Date.now(), spoken, panel: { title: `On the way to ${dest.name}`, body } };
  if (food.chains.length && slot) { const cp = state.copilot; if (cp?.day === nowCtx().day) (cp.topics ||= []).push('meal'); }   // the meal nudge does not repeat what the plan said
  dlog('drive-plan', { from: start.name, to: dest.name, miles: Math.round(rt.miles), slot, food: foodHits.length, stores: storeHits.length, deals: deals.length });
  return dpLast;
}
function dpShow() { if (!dpLast) return; state.panels.drive_plan = { id: 'drive_plan', ...dpLast.panel, updatedAt: new Date().toISOString() }; saveState(); broadcast({ type: 'panels', panels: state.panels }); }
handlers.drive_plan = async ({ from, to, needs, topics, show, refresh, offers }) => {
  if (offers != null) { state.drivePlanOffers = !!offers; saveState(); if (!from && !to && !show) return offers ? 'Say this: Route offers on, sir.' : 'Say this: Route offers off, sir.'; }
  const destKey = placeKey(to || headingFresh()?.name || (navLive() && state.nav.dest) || '');
  if (!dpLast || refresh || Date.now() - dpLast.at > 15 * 60e3 || (destKey && destKey !== dpLast.key) || from || needs?.length || topics?.length) {
    const r = await drivePlan({ from, to, needs, topics }); if (r.error) return `Say this: ${r.error}`;
  }
  if (show) { dpShow(); return `Say this: ${dpLast.spoken} It's on screen, sir.`; }
  holdPanel('drive_plan', dpLast.panel);
  return `Say this, word for word, and nothing more (he is driving): ${dpLast.spoken} The full list with addresses, hours and prices is held; it goes on screen only if he asks (he says "show me" / "show the list").`;
};
async function drivePlanTick() {
  if (state.drivePlanOffers === false || !isDriving() || quietNow() || busy || state.pendingQ) return;
  const now = Date.now(), dr = state.drive, L = state.location;
  if (!L || now - Date.parse(L.at) > 5 * 60e3 || (dr?.moving && now - (dr.since || now) < 2 * 60e3)) return;
  const name = headingFresh()?.name || (navLive() && state.nav.dest) || ''; if (!name) return;
  const k = placeKey(name); if (now - (dpOffered.get(k) || 0) < 2 * 3600e3) return;
  if (now - (state.copilot?.lastAt || 0) < 5 * 60e3) return;   // a meal nudge just went out
  dpOffered.set(k, now);
  const d = await dpPoint(name, L); if (!d || dp.miles(L, d) < DP_MIN_MI) return;
  state.pendingQ = { type: 'driveplan', dest: name, at: now }; saveState();
  deliver(`Want me to check what's worth stopping for on the way to ${placeKey(name) === placeKey(homePlace()?.name) ? 'home' : name}, sir?`, 'Jarvis', true);
}
async function drivePlanAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  state.pendingQ = null; saveState();
  if (t.split(' ').length > 8) return false;
  const say = r => { broadcast({ type: 'say', text: r, speak: true }); remember('jarvis', r); };
  if (DEPART_NO.test(t) || SHOP_NO.test(t) || /^(not now|maybe later|i m good|im good|no thanks|no thank you|pass|nah)\b/.test(t)) { broadcast({ type: 'log', role: 'user', text }); remember('user', text); say('Very good, sir.'); return true; }
  if (!(SHOP_YES.test(t) || /^(ok|okay|go ahead|do it|please|sure|yes please|what s there|check)\b/.test(t))) return false;
  broadcast({ type: 'log', role: 'user', text }); remember('user', text); say('Checking the route, sir.');
  drivePlan({ to: q.dest }).then(r => { if (r.error) return say(r.error); holdPanel('drive_plan', r.panel); say(r.spoken); }).catch(e => say('The route check failed, sir: ' + String(e.message || e).slice(0, 80)));
  return true;
}
if (!process.env.JARVIS_SMOKE) setInterval(() => drivePlanTick().catch(e => console.warn('driveplan', e.message)), 60_000);
handlers.bring_add = async ({ place, item }) => {
  const p = findPlace(place);
  state.reminders.push(cleanItem({ kind: 'bring', text: item, place: p ? p.name : place }));
  saveState(); return `Added: bring ${item} to ${p ? p.name : place}${p ? '' : ' (no saved place by that name yet)'}. He'll be reminded when he heads there, and it clears when he arrives.`;
};
// "Do I need to bring anything / what do I need to grab": the bring list plus the bucket items for that place (named, else where he is now).
handlers.bring_list = async ({ place } = {}) => {
  const p = place ? findPlace(place) : currentPlace();
  const b = place && p ? bringFor(p.name) : place ? [] : state.reminders.filter(r => r.kind === 'bring' && r.on !== false);
  const kn = p ? placeKey(p.name) : '', here = p ? state.reminders.filter(r => r.kind !== 'bring' && r.on !== false && placeKey(r.place) === kn && ['arrive', 'leave', 'heading'].includes(r.trigger)) : [];
  const out = [];
  if (b.length) out.push('Bring: ' + b.map(r => `${r.text} -> ${r.place}`).join('; '));
  if (here.length) out.push(`Reminders for ${p.name}: ` + here.map(r => `${r.text} (${r.trigger})`).join('; '));
  return out.length ? out.join('\n') + '\nSay it in one or two short sentences.' : `Nothing to bring or grab${p ? ' for ' + p.name : ''}, sir.`;
};
// Starter check-ins (edit or delete them in the Places box).
if (!state.seededMoves) {
  const home = () => state.places.find(p => p.kind === 'home')?.name || 'Home';
  state.reminders.push(
    cleanItem({ id: 'eat', kind: 'question', text: "Have you eaten today, sir? Might be worth grabbing some food on your way.", place: home(), trigger: 'heading', chance: 45, cooldown_hours: 20, yes: 'Very good, sir.', no: "Then I'd stop for something on the way, sir." }),
    cleanItem({ id: 'princess', kind: 'reminder', text: 'You might check with Princess whether she needs anything brought from the shop.', place: 'the shop', trigger: 'leave', chance: 50, cooldown_hours: 20 }),
    cleanItem({ id: 'dogfood', kind: 'question', text: 'Do the dogs have food at home, or should you grab some on the way?', place: home(), trigger: 'heading', chance: 30, cooldown_hours: 48, yes: 'Excellent, sir.', no: "Then let's pick some up on the way, sir." })
  );
  state.seededMoves = true;
}
// Places pinned from a street address (exact, not phone GPS). Public addresses live here in the code; private ones
// (home) go in the Railway variable PLACES_JSON, e.g. [{"name":"Home","lat":38.9,"lon":-75.5,"radius":150}], because
// this repo is public. Each seed is applied once (state.placeSeeds, backed up to the phone), so a place he deletes or
// re-saves in the Places box stays the way he left it.
const SEED_PLACES = [
  { name: 'the shop', lat: 38.92050, lon: -75.56781, radius: SHOP_RADIUS, kind: 'work', address: '17399 S DuPont Hwy, Harrington, DE 19952', v: 1 }
];
function ensureSeedPlaces() {
  let extra = []; try { extra = JSON.parse(process.env.PLACES_JSON || '[]'); } catch (e) { console.warn('PLACES_JSON is not valid JSON:', e.message); }
  state.placeSeeds ||= {};
  let changed = false;
  for (const p of [...SEED_PLACES, ...(Array.isArray(extra) ? extra : [])]) {
    const lat = Number(p.lat), lon = Number(p.lon), k = placeKey(p.name);
    if (!k || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const tag = `${k}@${p.v || 1}:${lat.toFixed(5)},${lon.toFixed(5)}`;
    if (state.placeSeeds[k] === tag) continue;
    state.places = state.places.filter(x => placeKey(x.name) !== k);
    state.places.push({ name: p.name, lat, lon, radius: Number(p.radius) || (k === 'shop' ? SHOP_RADIUS : 150), address: p.address,
      kind: p.kind || (k === 'home' ? 'home' : k === 'shop' ? 'work' : 'place') });
    state.placeSeeds[k] = tag; changed = true;
  }
  if (changed) saveState();
}
ensureSeedPlaces();


handlers.weather = async ({ days } = {}) => {
  try {
    const j = await wxFetch(days || 3);
    const u = j.__f ? 'F' : 'C', w = j.__f ? 'mph' : 'km/h';
    const c = j.current, d = j.daily;
    const lines = d.time.map((t, i) => `${t}: ${WX_KINDS(d.weather_code[i])}, high ${Math.round(d.temperature_2m_max[i])}${u}, low ${Math.round(d.temperature_2m_min[i])}${u}, rain chance ${d.precipitation_probability_max[i]}%`);
    return `Weather at the user's ${wxPlace().live ? 'current phone location' : 'default location (phone location not shared yet)'} (${j.timezone}). Now: ${WX_KINDS(c.weather_code)}, ${Math.round(c.temperature_2m)}${u} (feels ${Math.round(c.apparent_temperature)}${u}), wind ${Math.round(c.wind_speed_10m)} ${w}. Forecast: ${lines.join(' | ')}`;
  } catch (e) { return 'Could not get the weather: ' + String(e.message || e); }
};
// Weather is mentioned only on the first open of the day, or when it has changed since the last time it was mentioned/checked.
async function weatherLine(today) {
  try {
    const w = await currentWeather();
    const prev = state.weather;
    let line = '';
    if (!prev || prev.day !== today) line = ` It's ${w.temp} ${w.unit} and ${WX_NOW[w.kind]}.`;
    else if (prev.kind !== w.kind) {
      const wet = ['raining', 'drizzling', 'snowing', 'stormy'];
      if (wet.includes(prev.kind) && !wet.includes(w.kind)) line = ` Just so you know, it has stopped ${prev.kind === 'stormy' ? 'storming' : prev.kind}.`;
      else if (wet.includes(w.kind)) line = ` Heads up, it has started ${w.kind === 'stormy' ? 'storming' : w.kind}.`;
      else line = ` The weather has changed: it's now ${WX_NOW[w.kind]}.`;
    }
    state.weather = { day: today, kind: w.kind, temp: w.temp };
    saveState();
    return line;
  } catch { return ''; }
}
async function localGreeting(memo) {
  // The phone remembers when he was last greeted and the last weather, so redeploys can't make Jarvis repeat himself.
  if (memo?.greetedDay) state.greetedDay = memo.greetedDay;
  if (memo?.wx?.day) state.weather = memo.wx;
  const tz = state.location?.tz || process.env.TZ || 'America/New_York';
  const now = new Date();
  const h = Number(now.toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }));
  const part = h < 5 ? 'Up late, sir.' : h < 12 ? 'Good morning, sir.' : h < 17 ? 'Good afternoon, sir.' : 'Good evening, sir.';
  const today = now.toLocaleDateString('en-CA', { timeZone: tz });
  const first = state.greetedDay !== today;
  const wx = await weatherLine(today);
  state.greetedDay = today; saveState();
  const day = first ? ` It's ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz })}.` : '';
  const open = '';   // failed-command count is no longer announced; he asks when he wants it
  // First open of the day gets the full greeting; later opens are short and only carry news (weather change, failures).
  const ctx = contextNote() + takePendingSay() + (state.at === 'shop' || nowCtx().h < 12 ? followupNote() : ''); // an arrival remark from the same moment joins the greeting instead of cutting it off
  if (first) return `${part}${day}${wx} All systems online.${open}${ctx}`; // ctx last: it may be a question he answers
  return `${wx || open || ctx ? '' : 'At your service, sir.'}${wx}${open}${ctx}`.trim() || 'At your service, sir.';
}
async function briefing(reason = 'scheduled', memo) {
  if (reason === 'wake') {   // silent mode stays on (text only) until the user ends it explicitly
  const text = await localGreeting(memo); remember('jarvis', text); broadcast({ type: 'say', text, speak: true, memo: { greetedDay: state.greetedDay, wx: state.weather } }); if (nowCtx().h >= 4 && nowCtx().h < 12) perfectMorning(); return; }
  const b = readText('briefing.md');
  if (!b.trim()) return;
  ask(`[${reason} briefing] ${b}`, { spoken: reason !== 'scheduled', origin: 'system', label: reason === 'wake' ? 'Wake-up briefing' : 'Scheduled briefing' });
}
const every = Number(process.env.BRIEFING_EVERY_MINUTES || 0);
if (every > 0 && !process.env.JARVIS_SMOKE) setInterval(() => { if (!busy && !queue.length) briefing('scheduled'); }, every * 60_000);

// ---------- scheduled crypto briefs: morning, midday (only if something big moved), evening ----------
// Times are in TZ. Set a time to "off" to skip that brief. Briefs are silent: they land on the HUD and the comms log,
// and (optionally) as a phone notification through ntfy.sh. Needs the OpenRouter talk brain.
const BRIEF_SLOTS = {
  morning: parseTime(process.env.CRYPTO_BRIEF_MORNING ?? '08:00'),
  midday: parseTime(process.env.CRYPTO_BRIEF_MIDDAY ?? '12:30'),
  evening: parseTime(process.env.CRYPTO_BRIEF_EVENING ?? '18:30')
};
const ALERT_PCT = Number(process.env.CRYPTO_ALERT_PCT || 6);
const TAIL = 'Reply with one or two spoken sentences (the headline only). Put the detail in a "crypto" panel with show_panel (it stays hidden until he says yes), and end by asking "Want to see the details, sir?"';
const BRIEF_PROMPTS = {
  morning: () => `[crypto morning brief] Scan crypto. What moved overnight, which news matters today, and anything on my watchlist. ${TAIL}`,
  midday: moved => `[crypto midday check] These coins moved a lot today: ${moved}. Find out why, and say whether it looks worth watching, worth being cautious about, or just noise. ${TAIL}`,
  evening: () => `[crypto evening brief] Scan crypto. Recap how today went, which news landed, and what to watch overnight and tomorrow. ${TAIL}`
};
// Phone alerts: Telegram first (its own chat, so it can have its own sound), ntfy as the backup.
// Telegram needs TELEGRAM_BOT_TOKEN. The chat id is found automatically after the user sends the bot any message once
// (or set TELEGRAM_CHAT_ID). ntfy needs NTFY_TOPIC.
const TG_FILE = path.join(DATA_DIR, 'telegram-chat.txt');
async function tgChatId() {
  if (process.env.TELEGRAM_CHAT_ID) return process.env.TELEGRAM_CHAT_ID;
  try { const c = fs.readFileSync(TG_FILE, 'utf8').trim(); if (c) return c; } catch {}
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getUpdates`, { signal: AbortSignal.timeout(10000) });
  const j = await r.json();
  const msg = (j.result || []).map(u => u.message || u.channel_post).filter(Boolean).pop();
  if (!msg) return null;
  const id = String(msg.chat.id);
  try { fs.writeFileSync(TG_FILE, id); } catch {}
  return id;
}
async function pushTelegram(title, body, link, watch, buy) {
  try {
    const chat = await tgChatId();
    if (!chat) return 'Telegram is connected but has no chat yet. The user must open the bot in Telegram and send it any message once.';
    const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: `${title}\n${body}`.slice(0, 3500 - (link ? link.length + 1 : 0)) + (link ? `\n${link}` : ''), ...(watch ? { reply_markup: { inline_keyboard: [[{ text: 'Buy', url: buy }, { text: 'Add to watch list', url: watch }]] } } : {}) }), signal: AbortSignal.timeout(10000)
    });
    return r.ok ? null : `Telegram answered ${r.status}: ${(await r.text()).slice(0, 120)}`;
  } catch (e) { return String(e.message || e).slice(0, 120); }
}
let tgReplyUntil = 0;
async function tgSend(text) {
  const chat = await tgChatId(); if (!chat) return;
  await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: String(text).slice(0, 3500) }), signal: AbortSignal.timeout(10000) });
}
// Replies typed in the Jarvis Telegram chat go through the same path as a typed question; his answer is echoed back to Telegram.
let tgOffset = 0;
async function tgPoll() {
  if (!process.env.TELEGRAM_BOT_TOKEN) return;
  try {
    const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getUpdates?timeout=25&offset=${tgOffset}`, { signal: AbortSignal.timeout(35000) });
    const j = await r.json(); const chat = await tgChatId();
    for (const u of j.result || []) {
      tgOffset = u.update_id + 1;
      const m = u.message; if (!m?.text || !chat || String(m.chat.id) !== String(chat)) continue; // only the user's own chat
      const t = m.text.trim(); if (!t || t.startsWith('/')) continue;
      tgReplyUntil = Date.now() + 90e3; broadcast({ type: 'log', role: 'user', text: t });
      if (!muteAnswer(t) && !silentAnswer(t) && !(await panelAnswer(t)) && !holdAnswer(t) && !quietAnswer(t) && !(await lightAnswer(t)) && !(await shopAnswer(t)) && !(await bucketAnswer(t)) && !(await batchAnswer(t))) await ask(t, { spoken: false });
    }
  } catch (e) { await new Promise(r => setTimeout(r, 15000)); }
  setImmediate(tgPoll);
}
if (!process.env.JARVIS_SMOKE) setTimeout(tgPoll, 5000);
async function pushNtfy(title, body, link, watch, buy, prio, maxLen) {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) return 'NTFY_TOPIC is not set in Railway yet.';
  try {
    const r = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, { method: 'POST', headers: { Title: encodeURIComponent(String(title).slice(0, 80)).replace(/%20/g, ' '), Tags: 'chart_with_upwards_trend', Priority: prio || process.env.NTFY_PRIORITY || '4', ...(link ? { Click: link } : {}), ...(watch ? { Actions: `view, Buy, ${buy}; view, Add to watch list, ${watch}` } : {}) }, body: String(body).slice(0, maxLen || (link ? 440 : 500)) + (link ? `\n${link}` : ''), signal: AbortSignal.timeout(10000) });
    return r.ok ? null : `ntfy answered ${r.status}`;
  } catch (e) { console.warn('phone notification failed:', String(e.message || e)); return String(e.message || e).slice(0, 120); }
}
// Pushover: a notification-only app that lets the user upload his own sound (website: Custom Sounds).
// Needs PUSHOVER_APP_TOKEN (the app/API token) and PUSHOVER_USER_KEY. PUSHOVER_SOUND is the sound's name as uploaded (default "jarvis").
async function pushPushover(title, body, link, watch, buy, emergency = false) {
  try {
    const r = await fetch('https://api.pushover.net/1/messages.json', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        token: process.env.PUSHOVER_APP_TOKEN, user: process.env.PUSHOVER_USER_KEY,
        title: String(title).slice(0, 250), message: watch ? String(body).slice(0, 800).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + `\n<a href="${buy}">Buy</a> | <a href="${watch}">Add to watch list</a>` : String(body).slice(0, 1000) || ' ',
        ...(watch ? { html: '1' } : {}),
        sound: emergency ? 'siren' : (process.env.PUSHOVER_SOUND || 'jarvis'), priority: emergency ? '2' : (process.env.PUSHOVER_PRIORITY || '0'),
        ...(emergency ? { retry: '60', expire: '3600' } : {}),   // priority 2: repeats every 60 s (up to an hour) until he acknowledges it, through silent mode and Do Not Disturb
        ...(link ? { url: link, url_title: emergency ? 'Open map' : /\/chart\?/.test(link) ? 'Open chart' : 'Open Jarvis' } : {})
      }), signal: AbortSignal.timeout(10000)
    });
    return r.ok ? null : `Pushover answered ${r.status}: ${(await r.text()).slice(0, 160)}`;
  } catch (e) { return String(e.message || e).slice(0, 120); }
}
// Chart link for alerts: the app's own /chart page (candles + levels), built from the alert's symbol. Needs PUBLIC_URL (Railway sets RAILWAY_PUBLIC_DOMAIN itself).
const publicBase = () => (process.env.PUBLIC_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '')).replace(/\/+$/, '');
function chartLink(sym, lv = {}) {
  const base = publicBase(), s = String(sym || '').trim(); if (!base || !s) return '';
  const q = new URLSearchParams({ s });
  for (const [k, v] of Object.entries(lv)) if (Number.isFinite(Number(v)) && v != null && v !== '') q.append('lv', `${k}:${Number(v)}`);
  return `${base}/chart?${q}`;
}
// One-tap "Add to watch list" for alerts: a signed link (no PIN cookie needed on the tap). It only ever adds the symbol to the sell-warning watch list; it can never buy.
const watchSig = sym => crypto.createHmac('sha256', SECRET).update('watch:' + sym).digest('hex').slice(0, 24);
function watchLink(link) {
  try { const u = new URL(link), sym = String(u.searchParams.get('s') || '').toUpperCase().replace(/[^A-Z.\-]/g, ''); if (!sym || u.pathname !== '/chart') return ''; return `${u.origin}/watch-add?s=${encodeURIComponent(sym)}&k=${watchSig(sym)}`; } catch { return ''; }
}
// Buy button: opens the HUD, which asks Jarvis to start the buy flow; nothing is bought until the user confirms by voice in a later turn.
function buyLink(link) {
  try { const u = new URL(link), sym = String(u.searchParams.get('s') || '').toUpperCase().replace(/[^A-Z.\-]/g, ''); if (!sym || u.pathname !== '/chart') return ''; return `${u.origin}/open?buy=${encodeURIComponent(sym)}`; } catch { return ''; }
}
// crypto briefs name several coins: link up to three tickers found in the text
function cryptoLinks(text) {
  const seen = new Set(), out = [];
  for (const w of String(text).match(/[A-Za-z]{2,10}/g) || []) {
    const y = chart.ySymbol(w); if (!y || !y.endsWith('-USD') || seen.has(y)) continue;
    if (!/^[A-Z]{2,6}$/.test(w) && !/^(bitcoin|ethereum|solana|dogecoin)$/i.test(w)) continue;
    seen.add(y); out.push(chartLink(y)); if (out.length >= 3) break;
  }
  return out.filter(Boolean);
}
// Keep the alert's full analysis so the watch list row shows exactly what the recommendation said (entry, stop, next level, bias, confidence, key levels, invalidation).
function rememberRec(link, title, body) {
  try {
    const u = new URL(link), sym = String(u.searchParams.get('s') || '').toUpperCase().replace(/[^A-Z.\-]/g, ''); if (!sym) return;
    const lv = {}; for (const v of u.searchParams.getAll('lv')) { const [k, n] = v.split(':'); if (k && Number.isFinite(Number(n))) lv[k] = Number(n); }
    state.recs ||= {}; state.recs[wlKey(sym)] = { title: String(title).slice(0, 120), body: String(body).slice(0, 1500), lv, at: Date.now() };
    const keys = Object.keys(state.recs); if (keys.length > 40) for (const k of keys.sort((a, b) => state.recs[a].at - state.recs[b].at).slice(0, keys.length - 40)) delete state.recs[k];
    saveState();
  } catch {}
}
async function push(title, body, link, force = false, emergency = false) {
  if (emergency) { const e1 = await pushPushover(title, body, link, '', '', true).catch(e => String(e.message || e)); if (process.env.TELEGRAM_BOT_TOKEN) pushTelegram(title, body, link).catch(() => {}); return process.env.PUSHOVER_APP_TOKEN ? e1 : pushNtfy(title, body, link); }   // a HELP alert ignores silent / quiet / finance hold
  if (muteActive()) { console.log(`mute mode: held back phone alert "${title}"`); return null; }   // mute mode: every phone alert, even forced ones
  if (!force && deferTalk(() => push(title, body, link, force), title)) return null;
  if (silentActive()) { console.log(`silent mode: held back phone alert "${title}"`); return null; }   // silent mode mutes every phone alert (Pushover/Telegram/ntfy), even forced ones; they resume when it ends
  if (finHoldBlocks(title, link)) { console.log(`finance hold: held back "${title}"`); return null; }   // before 'force': a hold silences even forced finance pushes
  if (!force && quietBlocks(CRITICAL_ALERT.test(title) || CRITICAL_ALERT.test(body))) { console.log(`quiet mode: held back "${title}"`); return null; }
  const links = [].concat(link || []).filter(Boolean), first = links[0] || '', watch = watchLink(first), buy = buyLink(first);
  if (watch) rememberRec(first, title, body);
  const extra = links.slice(1).join('\n'); if (extra) body = `${body}\n${extra}`;
  if (process.env.PUSHOVER_APP_TOKEN && process.env.PUSHOVER_USER_KEY) {
    const err = await pushPushover(title, body, first, watch, buy);
    if (!err) return null;
    console.warn('Pushover alert failed:', err);
    const backup = process.env.TELEGRAM_BOT_TOKEN ? await pushTelegram(title, body, first, watch, buy) : process.env.NTFY_TOPIC ? await pushNtfy(title, body, first, watch, buy) : 'no backup set';
    return backup ? `${err} (backup: ${backup})` : null;
  }
  if (process.env.TELEGRAM_BOT_TOKEN) {
    const err = await pushTelegram(title, body, first, watch, buy);
    if (!err) return null;
    console.warn('Telegram alert failed:', err);
    const backup = process.env.NTFY_TOPIC ? await pushNtfy(title, body, first, watch, buy) : 'no ntfy backup set';
    return backup ? `${err} (ntfy backup: ${backup})` : null;
  }
  return pushNtfy(title, body, first, watch, buy);
}
handlers.phone_alert = async ({ title, message }) => {
  const err = await push(title || 'Jarvis', message || '', undefined, true);
  return err ? `Could not send: ${err} Tell the user plainly.` : 'Sent. Tell the user to check his phone.';
};
// ---------- Signals (A24): rule-based scan of trending tickers, stop-loss levels, sell-warning alerts ----------
state.sigWatch ||= [];
// Symbols the user removed from the watch list. Hides auto (position) rows and stops their alerts; positions themselves are untouched.
state.wlHide ||= [];
state.trail ||= {};
if (!state.wlHideSeeded) { state.wlHide = [...new Set([...state.wlHide, 'NEAR', 'TXT', 'XRP'])]; state.wlHideSeeded = true; }
const wlKey = s => String(s || '').toUpperCase().replace('/USD', '').replace('/', '').replace(/USD$/, '');
const wlHidden = s => state.wlHide.includes(wlKey(s));
// Dust: an open position worth less than dustUsd (default $1, alert_config / DUST_USD). Independent of the watch list; no alerts, no watch-list row.
const isDustVal = v => v < alerts.cfgOf(state.alertCfg).dustUsd;
const dustKeys = () => new Set((watch.holdings?.positions || []).filter(p => isDustVal(p.value)).map(p => wlKey(p.symbol)));
// Volatility-aware trailing stop (alert-level, no broker order). stop = highest price since entry minus atrMult x that symbol's own 14-day ATR,
// or just under its latest swing low if that is higher. It only ever ratchets up. Without ATR data it falls back to trailPct.
// Scale-out ladder: R = atrMult x ATR at first sight (entry-based risk). Tier 1 at entry+1R and tier 2 at entry+2R: "I would sell a third";
// from tier 1 the stop floor is entry + costPct (breakeven plus costs). The rest rides the trail. Informational only: nothing is ever sold here.
// floor = an explicit stop (resting broker stop or one the user named); it can raise the stop, never lower it.
const vol = new Map(); // symbol key -> { at, atr, swing, busy }
function volFor(sym) {
  const k = wlKey(sym), c = vol.get(k);
  if (!c || (!c.busy && Date.now() - c.at > 6 * 3600e3)) {
    vol.set(k, { ...(c || {}), at: Date.now(), busy: true });
    chart.bars(chart.ySymbol(sym) || sym, '1dlong').then(b => { const a = chart.atr(b, 14), lows = b.slice(-10).map(x => x.l); vol.set(k, { at: Date.now(), atr: a || null, swing: lows.length ? Math.min(...lows) : null }); }).catch(() => vol.set(k, { ...(vol.get(k) || {}), at: Date.now(), busy: false }));
  }
  return vol.get(k) || {};
}
function trailUpdate(sym, price, entry, floor) {
  const k = wlKey(sym); if (!k) return null;
  const C = acfg(), t = state.trail[k] ||= { high: 0, stop: null };
  const p = Number(price) || 0, e = Number(entry) || 0, v = volFor(sym);
  let changed = false;
  if (t.v !== 2) { t.v = 2; t.stop = null; t.since = t.since || Date.now(); changed = true; }   // one-time move from the fixed-% trail to the ATR trail
  const hi = Math.max(t.high || 0, p, e);
  if (hi > (t.high || 0)) { t.high = hi; changed = true; }
  if (!t.entry && e) { t.entry = e; changed = true; }
  if (!t.r && t.entry && v.atr) { t.r = Number((C.atrMult * v.atr).toPrecision(6)); changed = true; }
  const ent = t.entry || e;
  const tier = t.r && ent ? (t.high >= ent + 2 * t.r ? 2 : t.high >= ent + t.r ? 1 : 0) : 0;
  if (tier > (t.tier || 0)) { t.tier = tier; changed = true; }
  let cand = t.high * (1 - C.trailPct / 100);
  if (v.atr) { cand = t.high - C.atrMult * v.atr; if (v.swing) cand = Math.max(cand, v.swing - 0.5 * v.atr); }
  let fl = Number(floor) || 0;
  if ((t.tier || 0) >= 1 && ent) fl = Math.max(fl, ent * (1 + C.costPct / 100));
  const next = Math.max(t.stop || 0, cand, fl);
  if (next > (t.stop || 0)) { t.stop = Number(next.toPrecision(6)); changed = true; }
  if (changed) saveState();
  return t.stop || null;
}
// Next scale-out level and plan text for a symbol (null r = ATR not known yet).
function scaleInfo(sym) {
  const t = state.trail[wlKey(sym)]; if (!t) return null;
  const ent = t.entry, r = t.r, tier = t.tier || 0;
  const next = ent && r && tier < 2 ? Number((ent + (tier + 1) * r).toPrecision(6)) : null;
  return { tier, next, nextLabel: next ? `sell 1/3 at +${tier + 1}R` : (ent && r ? 'runner on trail' : null), r: r ?? null, be: tier >= 1 && ent ? Number((ent * (1 + acfg().costPct / 100)).toPrecision(6)) : null };
}
// Realised P&L per symbol from filled sell orders since the symbol was first tracked (read-only; refreshed every 5 min).
// (watch.realised / watch.realisedAt are initialised where `watch` is declared, below)
async function realisedRefresh(pos) {
  if (Date.now() - watch.realisedAt < 300e3) return;
  watch.realisedAt = Date.now();
  try {
    const fills = await trade.sellFills(), out = new Map();
    for (const p of pos) {
      const k = wlKey(p.symbol), t = state.trail[k], since = t?.since || 0;
      const r = fills.filter(f => wlKey(f.symbol) === k && f.at >= since).reduce((a, f) => a + f.qty * (f.price - p.entry), 0);
      if (r) out.set(k, Number(r.toFixed(2)));
    }
    watch.realised = out;
  } catch (e) { console.warn('realised', e.message); }
}
const trailStopOf = sym => state.trail[wlKey(sym)]?.stop ?? null;
// Default entry: a coin added to the watch list without an entry takes today's price at the time of adding (or first sight) as its entry, and the trailing stop is computed from it.
state.cEntry ||= {};
function cryptoDefaults(id, symbol, price) {
  const p = Number(price) || 0; if (!id || !(p > 0)) return state.cEntry[id] ?? null;
  if (!(state.cEntry[id] > 0)) { state.cEntry[id] = p; saveState(); }
  if (symbol) trailUpdate(symbol, p, state.cEntry[id], null);
  return state.cEntry[id];
}
// Auto rows: Alpaca positions worth at least the dust threshold (dust stays off the list) that he has not removed.
// The HUD watch list holds only what he added with signal_watch; holdings are never auto-added, and a held symbol is not shown in it.
const wlAuto = () => [];
const wlRows = () => state.sigWatch.filter(w => !(watch.holdings?.positions || []).some(p => wlKey(p.symbol) === wlKey(w.symbol)));
const SIG_NOTE = 'Probability read from the chart (structure, location, EMAs, momentum, volume, ATR stop, weekly/daily/5-minute alignment), not a guarantee and not financial advice; every setup has a stop and can fail. Trades only through trade_propose and his confirm.';
// Screening budget: his per-order and remaining daily buy limit; scans only surface what Alpaca can fill inside it.
const sigBudget = () => ({ perOrder: trade.MAX_ORDER, dayLeft: Math.max(0, trade.MAX_DAY - spentToday()) });
handlers.signal_scan = async ({ symbols, top } = {}) => {
  try {
    let list = (symbols || []).map(x => String(x).toUpperCase().replace(/[^A-Z.\-]/g, '')).filter(Boolean);
    let src = 'the symbols he named';
    if (!list.length) {
      if (!trade.configured()) return 'Alpaca keys are not set, so I cannot pull the trending list. Ask him for tickers to scan, or add ALPACA_KEY_ID and ALPACA_SECRET in Railway.';
      const t = await trade.trending(15); list = t.all.slice(0, 25); src = `Alpaca's top gainers and most active (${list.length} tickers)`;
    }
    const r = await sig.scan(list, Math.min(8, Math.max(1, top || 5)), { budget: sigBudget(), onlyTradeable: src !== 'the symbols he named' });
    return JSON.stringify({ source: src, ...r, note: SIG_NOTE, guide: 'Lead with the best one or two by score. For each, in this order: symbol, price, trend/structure, where it sits (support, resistance, demand zone, VWAP), the weekly/daily/entry alignment and whether the 5-minute entry trigger says go or wait, then the stop, the invalidation level, risk % and dollars at risk (sizing), the target, and the probability line from history (say plainly when samples are few). Mention exitWarning if present. Never call a setup certain or guaranteed: frame it as odds with a stop. Only tradeable symbols inside his limits are listed (skippedNotTradeable says what was dropped). Keep the spoken reply short; offer to watch it. Say once it is not advice. ' + news.AUTO_NEWS });
  } catch (e) { return `Signal scan failed: ${e.message} Tell the user plainly.`; }
};
// Perfect-only morning list (2026-11-17, maintenance): only tickers scoring a flat 100/100 on the screening rules
// (every block earned, nothing missing, no gate, stop not too wide, no exit warning). Top five go straight on the HUD
// (panel "perfect_setups"); near-misses are never shown or spoken. None = panel cleared and a plain "nothing worth noting".
// The 5-minute entry trigger is NOT required: a perfect daily/weekly setup counts even if the entry is days out.
const PERFECT_NONE = 'Nothing worth noting this morning, sir. No ticker scores a perfect one hundred.';
const isPerfect = ev => ev && ev.score === 100 && !(ev.missing || []).length && !ev.exitWarning;
let perfectBusy = null;
async function perfectSetups() {
  if (perfectBusy) return perfectBusy;
  perfectBusy = (async () => {
    const list = new Set(wlRows().map(w => String(w.symbol).toUpperCase()));
    if (trade.configured()) { try { (await trade.trending(25)).all.forEach(x => list.add(x)); } catch {} }
    if (!list.size) return { error: 'Alpaca keys are not set and the watch list is empty, so there is nothing to scan.' };
    const r = await sig.scan([...list], list.size, { budget: sigBudget(), onlyTradeable: true });
    const hits = (r.top || []).filter(isPerfect)
      .sort((a, b) => (b.history?.winRatePct || 0) - (a.history?.winRatePct || 0) || (b.history?.avgR || 0) - (a.history?.avgR || 0)).slice(0, 5);
    if (!hits.length) { delete state.panels.perfect_setups; delete heldPanels.perfect_setups; saveState(); broadcast({ type: 'panels', panels: state.panels }); return { scanned: r.scanned, hits: [] }; }
    const body = hits.map(h => `${h.symbol}  $${h.price}  100/100  stop ${h.stop ?? 'n/a'}  target ${h.target ?? 'n/a'}${h.entryTrigger?.trigger ? '  entry: ' + h.entryTrigger.trigger : ''}${h.history?.samples >= 5 ? `  history ${h.history.winRatePct}% of ${h.history.samples}` : ''}`).join('\n') + '\n\nPerfect 100/100 only. Odds, not a guarantee; not advice.';
    state.panels.perfect_setups = { id: 'perfect_setups', title: 'Perfect setups (100/100)', body, updatedAt: new Date().toISOString() };
    saveState(); broadcast({ type: 'panels', panels: state.panels });
    return { scanned: r.scanned, hits };
  })();
  try { return await perfectBusy; } finally { perfectBusy = null; }
}
const perfectLine = res => res.error ? `I couldn't run the perfect-setup scan, sir. ${res.error}`
  : !res.hits.length ? PERFECT_NONE
  : `${res.hits.length === 1 ? 'One ticker scores' : res.hits.length + ' tickers score'} a perfect one hundred, sir: ${res.hits.map(h => h.symbol.split('').join(' ')).join(', ')}. They're on the HUD.`;
handlers.perfect_setups = async () => {
  try {
    const res = await perfectSetups();
    return JSON.stringify({ say: perfectLine(res), symbols: (res.hits || []).map(h => ({ symbol: h.symbol, price: h.price, stop: h.stop, target: h.target, entry: h.entryTrigger?.trigger, history: h.history })), guide: 'Already on the HUD (do not call show_panel). Say the "say" line. Name ONLY these symbols; never mention near-misses, partial scores or anything "close". If none, say plainly there is nothing worth noting. Not advice.' });
  } catch (e) { return `Perfect-setup scan failed: ${e.message} Tell the user plainly.`; }
};
// Morning wake-up: once per day before noon, unless financial notes are on hold.
async function perfectMorning() {
  if (finHoldActive() || state.perfectDay === state.greetedDay) return;
  state.perfectDay = state.greetedDay; saveState();
  try { deliver(perfectLine(await perfectSetups()), 'Perfect setups'); } catch (e) { console.log('perfect setups:', e.message); }
}
const wlEval = new Map(); // symbol -> { at, verdict, target, stop, busy }
// Written call for a watch row: action word (BUY/HOLD/SELL/WATCH/AVOID), trend/bias, confidence and the reasoning in plain English.
// A row with an entry price is treated as a position he holds (HOLD/SELL); otherwise BUY/WATCH/AVOID.
function wlCall(ev, entry) {
  const sc = ev.score, trend = sc >= 75 ? 'uptrend' : sc >= 55 ? 'mixed, leaning up' : sc >= 35 ? 'weak, leaning down' : 'downtrend';
  const conf = ev.exitWarning ? 'high' : (sc >= 75 && ev.history?.samples >= 5 && ev.history.winRatePct >= 55) || sc < 35 ? 'high' : sc >= 75 || sc < 45 || (sc >= 55 && sc < 65) ? 'medium' : 'low';
  const held = entry > 0;
  const action = ev.exitWarning ? (held ? 'SELL' : 'AVOID') : held ? (sc >= 55 ? 'HOLD' : 'SELL') : sc >= 75 ? 'BUY' : sc >= 55 ? 'WATCH' : 'AVOID';
  const lv = [ev.stop != null ? 'stop ' + ev.stop : '', ev.target != null ? 'target ' + ev.target : ''].filter(Boolean).join(', ');
  const parts = ev.exitWarning ? ev.exitWarning.slice(0, 2) : [...(ev.reasons || []).slice(0, 2), ...((sc < 75 ? ev.missing : []) || []).slice(0, 2 - Math.min(2, (ev.reasons || []).length))];
  const bt = ev.history?.samples >= 5 ? ` Same rule won ${ev.history.winRatePct}% of ${ev.history.samples} past tries here.` : '';
  const why = `${action}: ${trend}, ${conf} confidence (score ${sc}/100). ${parts.length ? parts.join('; ') + '.' : ''}${lv ? ' Levels: ' + lv + '.' : ''}${bt}`.replace(/\s+/g, ' ').trim();
  return { action, trend, conf, why };
}
function wlVerdict(ev) { return ev.exitWarning ? 'AVOID' : ev.score >= 75 ? 'BUY' : ev.score >= 55 ? 'WATCH' : 'AVOID'; }
// Symbols to evaluate: his watch rows plus open positions (the Holdings box shows their verdicts). Only wlRows() is shown in the watch list.
function wlSymbols() { const pos = (watch.holdings?.positions || []).filter(p => !isDustVal(p.value) && !wlHidden(p.symbol)).map(p => ({ symbol: p.symbol.replace('/USD', '').replace('/', '') })); const seen = new Set(wlRows().map(w => w.symbol)); const cry = (state.watchlist || []).map(id => (cgPx.byId.get(id) || state.cgLast?.[id])?.symbol).filter(Boolean).map(x => ({ symbol: String(x).toUpperCase() })); const rows = [...wlRows(), ...pos.filter(p => !seen.has(p.symbol))]; for (const c of cry) if (!rows.some(r => r.symbol === c.symbol)) rows.push(c); return rows; }
function wlRefresh() {
  for (const w of wlSymbols()) {
    const c = wlEval.get(w.symbol);
    if (c && (c.busy || Date.now() - c.at < 15 * 60e3)) continue;
    wlEval.set(w.symbol, { ...(c || {}), at: Date.now(), busy: true });
    sig.evaluate(w.symbol).then(ev => { wlEval.set(w.symbol, { at: Date.now(), verdict: wlVerdict(ev), target: ev.target, stop: ev.stop, call: wlCall(ev, state.sigWatch.find(x => x.symbol === w.symbol)?.entry) }); broadcast(watchlistMsg(true)); if (watch.holdings) broadcast(holdingsOut()); }).catch(() => { wlEval.set(w.symbol, { ...(wlEval.get(w.symbol) || {}), at: Date.now(), busy: false }); });
  }
}
// Holdings box extras: 5-day sparkline (15m closes, cached 15 min), live verdict/stop/target (same wlEval + wlVerdict as alerts and the watch list), signed watch-only link.
const spark = new Map(); // symbol -> { at, pts, busy }
function sparkFor(sym) {
  const c = spark.get(sym);
  if (!c || (!c.busy && Date.now() - c.at > 15 * 60e3)) {
    spark.set(sym, { ...(c || {}), at: Date.now(), busy: true });
    chart.bars(chart.ySymbol(sym) || sym, '15m').then(b => { const step = Math.max(1, Math.ceil(b.length / 60)); spark.set(sym, { at: Date.now(), pts: b.filter((_, i) => i % step === 0 || i === b.length - 1).map(x => Number(x.c.toPrecision(6))) }); broadcast(holdingsOut()); broadcast(watchlistMsg(true)); }).catch(() => spark.set(sym, { ...(spark.get(sym) || {}), at: Date.now(), busy: false }));
  }
  return spark.get(sym)?.pts || null;
}
function holdingsOut() {
  const h = watch.holdings; if (!h) return null;
  const evals = new Map(wlSymbols().map(w => [w.symbol, wlEval.get(w.symbol) || {}]));
  return { type: 'holdings', ...h, positions: h.positions.map(p => {
    const k = p.symbol.replace('/USD', '').replace('/', ''), e = evals.get(k) || wlEval.get(k) || {};
    if (!isDustVal(p.value) && !wlEval.has(k)) wlRefresh();
    const sc = scaleInfo(k); return { ...p, verdict: e.verdict ?? null, stop: trailStopOf(k) ?? null, trail: true, scale: sc, realised: watch.realised.get(k) ?? 0, target: e.target ?? null, spark: isDustVal(p.value) ? null : sparkFor(k), wk: watchSig(k) };
  }) };
}
// Crypto rows for the HUD watch list: state.watchlist (CoinGecko ids), priced from CoinGecko (scan is cached 5 min).
const cgPx = { at: 0, busy: false, byId: new Map(), bySym: new Map() };
// Crypto prices never vanish: the last good prices are kept (and saved with the phone backup) and shown while CoinGecko is slow, limited or down.
state.cgLast ||= {};   // { id: { symbol, name, price, change24h, at } }
const cgFresh = () => Date.now() - cgPx.at < 120e3;
function cgRefresh() {
  const ids = [...new Set([...(state.watchlist || []), ...(state.sigWatch || []).map(w => crypto_.coinIdFor(w.symbol)).filter(Boolean)])];   // coin tickers on the stock watch list (NIGHT) also use CoinGecko
  if (cgPx.busy || cgFresh() || !ids.length) return;
  cgPx.busy = true;
  crypto_.byIds(ids).then(async coins => {
    // Heal bad ids: an old phone backup restored after a redeploy can bring back a ticker that is not a CoinGecko id (e.g. "night" instead of "midnight").
    const got = new Set(coins.map(c => c.id)), bad = (state.watchlist || []).filter(i => !got.has(i));
    let changed = false;
    for (const q of bad) {
      try { const r = await crypto_.resolveId(q); if (r && r.id !== q) { state.watchlist = [...new Set(state.watchlist.map(i => i === q ? r.id : i))]; changed = true; console.log(`crypto watch: "${q}" is now ${r.id}`); } } catch (e) { console.warn('crypto resolve', q, e.message); }
    }
    if (changed) { saveState(); cgPx.busy = false; cgPx.at = 0; return cgRefresh(); }
    if (!coins.length) throw new Error('CoinGecko returned no coins for ' + ids.join(', '));
    for (const c of coins) { const o = state.cgLast[c.id]; if (o && c.name === c.id) { c.symbol = o.symbol; c.name = o.name; } }   // lighter fallback endpoint has no names: keep the saved ones
    for (const c of coins) state.cgLast[c.id] = { symbol: c.symbol, name: c.name, price: c.price, change24h: c.change24h, at: Date.now() };
    cgPx.byId = new Map(coins.map(c => [c.id, c])); cgPx.bySym = new Map(coins.map(c => [c.symbol, c]));
    cgPx.at = Date.now(); cgPx.busy = false; cgPx.err = null; saveState(); broadcast(watchlistMsg(true));
  }).catch(e => { cgPx.err = String(e.message || e).slice(0, 120); console.warn('crypto prices:', cgPx.err); cgPx.at = Date.now() - 90e3; cgPx.busy = false; broadcast(watchlistMsg(true)); });   // retry in 30 s, not 2 min
}
// Real-time prices for watched coins that Kraken lists; everything else keeps the CoinGecko price (refreshed every ~2 min).
let krPush = 0;
if (!process.env.JARVIS_SMOKE) kr.start(
  () => [...new Set([...(state.watchlist || []).map(i => state.cgLast[i]?.symbol), ...(state.sigWatch || []).map(w => crypto_.coinIdFor(w.symbol) ? String(w.symbol).toUpperCase() : null)].filter(Boolean))],
  () => { if (Date.now() - krPush > 2000) { krPush = Date.now(); broadcast(watchlistMsg(true)); } });
function watchlistMsg(noRefresh) {
  if (!noRefresh) wlRefresh();
  cgRefresh();
  const px = new Map((watch.items || []).map(i => [i.sym.replace('/USD', '').replace('/', ''), i.price]));
  const pc = new Map((watch.items || []).map(i => [i.sym.replace('/USD', '').replace('/', ''), i.prevClose]));
  const dayOf = (sym, price) => { const prev = pc.get(sym) || lf.latest(sym)?.prevClose; return price > 0 && prev > 0 ? +((price - prev) / prev * 100).toFixed(2) : null; };
  const stocks = wlRows().map(w => { const e = wlEval.get(w.symbol) || {}; return { symbol: w.symbol, auto: !!w.auto, price: px.get(w.symbol) ?? kr.latest(wlKey(w.symbol))?.price ?? cgPx.bySym.get(wlKey(w.symbol))?.price ?? null, feed: px.get(w.symbol) == null && (kr.latest(wlKey(w.symbol))?.price != null || cgPx.bySym.get(wlKey(w.symbol))?.price != null) ? 'crypto' : 'stock', entry: w.entry ?? null, stop: trailStopOf(w.symbol) ?? e.stop ?? null, trail: trailStopOf(w.symbol) != null, scale: scaleInfo(w.symbol), target: e.target ?? null, verdict: e.verdict ?? null, call: e.call || null, dayPct: dayOf(w.symbol, px.get(w.symbol) ?? lf.latest(w.symbol)?.price) ?? (px.get(w.symbol) == null ? kr.latest(wlKey(w.symbol))?.pct ?? cgPx.bySym.get(wlKey(w.symbol))?.change24h ?? null : null), spark: sparkFor(w.symbol), rec: state.recs?.[wlKey(w.symbol)] || null }; }); 
  const have = new Set(stocks.map(w => wlKey(w.symbol)));
  const crypto = (state.watchlist || []).map(id => { const c = cgPx.byId.get(id) || (state.cgLast[id] ? { ...state.cgLast[id], stale: true } : null); return { id, c }; }).filter(x => !(x.c && have.has(x.c.symbol))).map(({ id, c }) => ({ symbol: c?.symbol || id.toUpperCase(), kind: 'crypto', name: c?.name || id, price: kr.latest(c?.symbol)?.price ?? c?.price ?? null, dayPct: kr.latest(c?.symbol)?.pct ?? c?.change24h ?? null, entry: cryptoDefaults(id, c?.symbol, kr.latest(c?.symbol)?.price ?? c?.price), stop: (c?.symbol && trailStopOf(c.symbol)) ?? wlEval.get(c?.symbol)?.stop ?? null, trail: !!(c?.symbol && trailStopOf(c.symbol) != null), target: wlEval.get(c?.symbol)?.target ?? null, verdict: wlEval.get(c?.symbol)?.verdict ?? null, call: wlEval.get(c?.symbol)?.call || null, spark: c?.symbol ? sparkFor(c.symbol) : null, rec: c?.symbol ? state.recs?.[wlKey(c.symbol)] || null : null, note: kr.latest(c?.symbol) ? 'live' : c?.stale ? 'last price' + (cgPx.err ? ' (CoinGecko: ' + cgPx.err + ')' : '') : (!c && cgPx.err ? 'CoinGecko: ' + cgPx.err : undefined) }));
  return { type: 'watchlist', at: Date.now(), list: [...stocks, ...crypto] };
}
handlers.signal_watch = async ({ action, symbol, entry, stop }) => {
  const sym = String(symbol || '').toUpperCase().replace(/[^A-Z.\-]/g, '');
  if (action === 'list') {
    const rows = watchlistMsg(true).list;
    return (rows.length ? 'Watch list (the same rows his HUD shows): ' + rows.map(w => `${w.symbol} ${w.verdict || ''} entry ${w.entry ?? '?'} stop ${w.stop ?? '?'}`).join('; ') : 'The watch list is empty.') + (state.wlHide.length ? ` Removed by him: ${state.wlHide.join(', ')}.` : '');
  }
  if (!sym) return 'Which ticker?';
  if (action === 'remove') {
    const held = (watch.holdings?.positions || []).some(p => wlKey(p.symbol) === wlKey(sym));
    state.sigWatch = state.sigWatch.filter(w => w.symbol !== sym);
    if (held && !state.wlHide.includes(wlKey(sym))) state.wlHide.push(wlKey(sym));
    saveState(); broadcast(watchlistMsg());
    return `Removed ${sym} from the watch list${held ? ' (it is still in his positions; no more alerts on it)' : ''}.`;
  }
  // Alert buttons for coins send RAIN/USD, RAIN-USD or RAINUSD: that is a coin, not a stock. Look it up and put it on the crypto watch list.
  const cm = String(symbol || '').toUpperCase().replace(/\s/g, '').match(/^([A-Z0-9]{2,10})(?:([\/-])USD[T]?|USD[T]?)$/);
  if (cm) {
    const c = await coinFallback(cm[1]);
    if (c) { state.watchlist = [...state.watchlist.filter(x => x !== c.id), c.id].slice(-25); cryptoDefaults(c.id, c.symbol, c.price); state.wlHide = state.wlHide.filter(x => x !== wlKey(cm[1])); saveState(); cgPx.at = 0; broadcast(watchlistMsg(true)); return `Watching ${c.symbol} (${c.name}): it is a crypto coin, on the crypto watch list with live price and 24h move where available. Nothing was bought.`; }
    // RAINUSD, RAIN/USD etc. can never be a stock (6+ letters), so never fall through to the stock chart feed and its 404.
    if (cm[2] || sym.length > 5) return coinFallback.err && coinFallback.err !== 'notfound' ? `Could not add ${cm[1]} right now: ${coinFallback.err} Try the button again in a minute.` : `Could not add ${cm[1]}: CoinGecko has no coin with that ticker.`;
  }
  state.wlHide = state.wlHide.filter(x => x !== wlKey(sym));
  try {
    const ev = await sig.evaluate(sym);
    const w = { symbol: sym, entry: entry ?? ev.price, trail: true, floor: stop ?? null, addedAt: Date.now() };
    w.stop = trailUpdate(sym, ev.price, w.entry, w.floor);
    state.sigWatch = [...state.sigWatch.filter(x => x.symbol !== sym), w].slice(-20); saveState(); broadcast(watchlistMsg());
    return `Watching ${sym}: entry ${w.entry}, trailing stop ${w.stop} (${acfg().atrMult}x this ticker's ATR under the highest price since entry, or its swing low; it only moves up). I will send a phone alert if the rules say the uptrend is breaking or the stop is hit. ${SIG_NOTE}`;
  } catch (e) {
    const c = await coinFallback(sym);   // not a stock: it may be a coin; any coin works, no per-ticker setup
    if (c) { state.watchlist = [...state.watchlist.filter(x => x !== c.id), c.id].slice(-25); cryptoDefaults(c.id, c.symbol, c.price); saveState(); cgPx.at = 0; broadcast(watchlistMsg(true)); return `${sym} is a crypto coin (${c.name}). Added to the HUD watch list; price and 24h move come from CoinGecko.`; }
    return `Could not add ${sym}: ${e.message}`;
  }
};
// During US market hours, every 15 minutes: check watched tickers and Alpaca positions for a sell warning. One alert per ticker per 4 hours.
async function sigTick() {
  const ny = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' }));
  const mins = ny.getHours() * 60 + ny.getMinutes();
  if (ny.getDay() === 0 || ny.getDay() === 6 || mins < 9 * 60 + 30 || mins > 16 * 60) return;
  const list = new Map(state.sigWatch.map(w => [w.symbol, w]));
  try { if (trade.configured()) for (const p of await trade.positions()) { const s = String(p.symbol || '').replace('/USD', ''); if (/^[A-Z]{1,5}$/.test(s) && !list.has(s) && !wlHidden(s) && !isDustVal(p.value)) list.set(s, { symbol: s, stop: trailStopOf(s) }); } } catch {}
  state.sigAlerted ||= {};
  for (const w of list.values()) {
    try {
      if (Date.now() - (state.sigAlerted[w.symbol] || 0) < 4 * 3600e3) continue;
      const wstop = trailStopOf(w.symbol), ex = sig.exitSignal(await chart.bars(w.symbol, '1dlong'), wstop);
      if (!ex.exit) continue;
      state.sigAlerted[w.symbol] = Date.now(); saveState();
      const msg = `Uptrend break: ${w.symbol} at ${ex.price}, ${ex.reasons.join('; ')}. I would sell now or set the stop at ${wstop && wstop > ex.stop ? wstop : ex.stop}. Rule-based warning, not advice.`;
      broadcast({ type: 'activity', text: 'SELL WARNING: ' + msg });
      await push(`Sell warning: ${w.symbol}`, msg, chartLink(w.symbol, { stop: wstop && wstop > ex.stop ? wstop : ex.stop }));
    } catch (e) { console.warn('signal check failed', w.symbol, e.message); }
  }
}
if (!process.env.JARVIS_SMOKE) setInterval(() => sigTick().catch(e => console.warn('sigTick', e.message)), 15 * 60_000);
// ---------- Investment Watch: fixed-interval price monitor for Alpaca positions + signal_watch list ----------
// Every WATCH_INTERVAL_SEC (default 60, min 20): one positions call (+ one price call for watch-only tickers). Stocks only during
// 9:30-16:00 ET weekdays, crypto 24/7. Alerts via push(): stop hit (stop from signal_watch or a resting broker stop order),
// sudden drop (>= WATCH_DROP_PCT within WATCH_DROP_WINDOW_MIN), repeated by cooldown. Read-only: it never places orders.
const WATCH_SEC = Math.max(20, Number(process.env.WATCH_INTERVAL_SEC || 60));
// Thresholds come from the tunable alert config (state.alertCfg, alert_config tool), read on every check: no redeploy needed.
state.alertCfg ||= {};
const acfg = () => alerts.cfgOf(state.alertCfg);
const watch = { running: false, lastRun: null, lastOk: null, error: null, fails: 0, seen: [], hist: new Map(), alerted: new Map(), failAlerted: 0, realised: new Map(), realisedAt: 0, prevCl: new Map() };
const isCryptoSym = s => /\/USD$/.test(s);
const marketOpenNow = () => { const ny = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })); const m = ny.getHours() * 60 + ny.getMinutes(); return ny.getDay() > 0 && ny.getDay() < 6 && m >= 570 && m < 960; };
const fmtP = v => (Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(3));
async function watchAlert(key, title, msg, link) {
  if (Date.now() - (watch.alerted.get(key) || 0) < acfg().cooldownMin * 60e3) return;
  watch.alerted.set(key, Date.now());
  const full = `${msg} Not financial advice.`;
  broadcast({ type: 'activity', text: 'WATCH: ' + full });
  const err = await push(title, full, link); if (err) console.warn('watch push failed', err);
}
async function watchTick() {
  if (!trade.configured()) return;
  watch.lastRun = Date.now();
  try {
    const open = marketOpenNow();
    const [pos, ords, acct] = await Promise.all([trade.positions(), trade.orders().catch(() => []), trade.account().catch(() => null)]);
    const restStop = new Map(ords.filter(o => o.side === 'sell' && o.stopPrice).map(o => [o.symbol, o.stopPrice]));
    const restStopOrd = new Map(ords.filter(o => o.side === 'sell' && ['stop', 'stop_limit', 'trailing_stop'].includes(o.type)).map(o => [o.symbol, o]));
    const items = new Map();   // key = Alpaca symbol form
    for (const p of pos) items.set(p.symbol, { sym: p.symbol, qty: p.qty, price: p.price, prevClose: p.prevClose, entry: p.entry, held: true, value: p.value, stop: restStop.get(p.symbol) ?? null, brokerStop: restStopOrd.get(p.symbol) || null });
    const extra = state.sigWatch.filter(w => !items.has(w.symbol) && !pos.some(p => p.symbol.replace('/', '') === w.symbol));
    if (extra.length) { try { const px = await trade.latestPrices(extra.map(w => w.symbol)); let pcs = {}; try { pcs = await trade.prevCloses(extra.map(w => w.symbol)); for (const k in pcs) watch.prevCl.set(k, pcs[k]); } catch (e) { console.warn('watch prevClose', e.message); } for (const w of extra) if (px[w.symbol]) items.set(w.symbol, { sym: w.symbol, price: px[w.symbol], prevClose: watch.prevCl.get(w.symbol), held: false, stop: null }); } catch (e) { console.warn('watch prices', e.message); } }
    for (const w of state.sigWatch) { const it = items.get(w.symbol) || items.get(w.symbol + '/USD') || [...items.values()].find(i => i.sym.replace('/', '') === w.symbol + 'USD'); if (it) { it.floor = Math.max(it.floor || 0, w.floor || 0) || null; if (it.entry == null) it.entry = w.entry; } }
    for (const it of items.values()) {   // trailing stop for every position and watch row: ratchets up with the highest price seen
      if (!(it.price > 0)) continue;
      it.stop = trailUpdate(it.sym, it.price, it.entry, Math.max(it.stop || 0, it.floor || 0)) ?? it.stop;
      const e = wlEval.get(wlKey(it.sym))?.target; const sc = scaleInfo(it.sym); it.target = sc?.next ?? e ?? (it.entry ? it.entry * (1 + 2 * acfg().trailPct / 100) : null);
    }
    realisedRefresh(pos);
    const now = Date.now(), seen = [];
    for (const it of items.values()) {
      if (it.held && wlHidden(it.sym)) continue;
      if (it.held && isDustVal(it.value)) continue;   // dust position: never alert
      const crypto = isCryptoSym(it.sym) || /USD$/.test(it.sym) && it.sym.length > 5;
      if (!crypto && !open) continue;
      seen.push(`${it.sym} ${fmtP(it.price)}${it.stop ? ' alert level ' + fmtP(it.stop) : ''}${it.brokerStop ? ' broker stop ' + (it.brokerStop.stopPrice ? fmtP(it.brokerStop.stopPrice) : 'trailing ' + (it.brokerStop.trailPercent ? it.brokerStop.trailPercent + '%' : '$' + it.brokerStop.trailPrice)) : ''}`);
      const C = acfg(), h = (watch.hist.get(it.sym) || []).filter(x => now - x.t <= C.dropWindowMin * 60e3); h.push({ t: now, p: it.price }); watch.hist.set(it.sym, h);
      const stopTxt = (it.stop ? `Alert level ${fmtP(it.stop)}.` : 'No alert level set.') + (it.brokerStop?.stopPrice ? ` Broker stop order resting at ${fmtP(it.brokerStop.stopPrice)}.` : it.held ? ' No stop order at the broker.' : '');
      const entry = it.entry ?? state.sigWatch.find(w => w.symbol === it.sym.replace('/USD', ''))?.entry, tgt = it.target ?? null;
      const tr = state.trail[wlKey(it.sym)];
      if (it.held && tr && (tr.tier || 0) > (tr.notified || 0) && (crypto || open)) {
        const third = it.qty > 0 ? ` (about ${(it.qty / 3).toFixed(it.qty / 3 >= 10 ? 0 : 3)} of ${it.qty} held)` : '';
        tr.notified = tr.tier; saveState();
        await watchAlert(it.sym + ':scale' + tr.tier, `SCALE OUT ${tr.tier}: ${it.sym}`, `${it.sym} at ${fmtP(it.price)} reached +${tr.tier}R (entry ${fmtP(tr.entry)}, 1R is ${fmtP(tr.r)}). I would sell a third${third} to lock in profit.${tr.tier === 1 ? ` Stop moves up to at least breakeven plus costs, ${fmtP(it.stop)}, so this winner cannot turn into a loser.` : ' The last third rides the trailing stop.'} Trailing stop ${fmtP(it.stop)}.`, chartLink(it.sym, { stop: it.stop, target: tgt, entry }));
      }
      const bs = it.brokerStop, bsLvl = bs ? (bs.stopPrice ?? null) : null;
      if (bs && bsLvl && it.price <= bsLvl) await watchAlert(it.sym + ':bstop', `BROKER STOP TRIGGERED: ${it.sym}`, `${it.sym} at ${fmtP(it.price)} is at or under the broker stop order resting at ${fmtP(bsLvl)}. The order is live at the broker and should fill; nothing for you to do unless it does not.`, chartLink(it.sym, { stop: bsLvl, target: tgt, entry }));
      else if (it.stop && it.price <= it.stop) await watchAlert(it.sym + ':stop', `ALERT LEVEL TOUCHED: ${it.sym}`, `Alert level touched: ${it.sym} at ${fmtP(it.price)}, under your alert level ${fmtP(it.stop)}.${bsLvl ? ` A broker stop order is resting lower, at ${fmtP(bsLvl)}, so it has not triggered.` : it.held ? ' No stop order is resting at the broker, so you need to act.' : ' (watch list, nothing is resting at the broker.)'} I would exit here.`, chartLink(it.sym, { stop: it.stop, target: tgt, entry }));
      if (tgt && it.price >= tgt) await watchAlert(it.sym + ':target', `TARGET REACHED: ${it.sym}`, `Target reached: ${it.sym} at ${fmtP(it.price)}, target ${fmtP(tgt)}. I would take profit here, or let the trailing stop ride (now ${fmtP(it.stop)}).`, chartLink(it.sym, { stop: it.stop, target: tgt, entry }));
      const hi = Math.max(...h.map(x => x.p)), drop = (hi - it.price) / hi * 100;
      if (drop >= C.dropPct && h.length > 1) await watchAlert(it.sym + ':drop', `SUDDEN DROP: ${it.sym}`, `Drop ${drop.toFixed(1)}% in ${Math.round((now - h[0].t) / 60e3)} min: ${it.sym} ${fmtP(hi)} to ${fmtP(it.price)}. ${stopTxt} I would hold, or trim if it loses ${fmtP(it.stop ?? it.price * 0.97)}.`, chartLink(it.sym, { stop: it.stop, target: tgt, entry }));
      else if (it.prevClose && (it.price - it.prevClose) / it.prevClose * 100 <= -C.dropDayPct) await watchAlert(it.sym + ':day', `DOWN ON THE DAY: ${it.sym}`, `Down on the day: ${it.sym} at ${fmtP(it.price)}, ${((it.price - it.prevClose) / it.prevClose * 100).toFixed(1)}% vs yesterday's close. ${stopTxt} I would trim, or exit under ${fmtP(it.stop ?? it.price * 0.97)}.`, chartLink(it.sym, { stop: it.stop, target: tgt, entry }));
    }
    for (const k of [...watch.hist.keys()]) if (!items.has(k)) watch.hist.delete(k);
    watch.items = [...items.values()];
    // Bought = moved off the watch list into holdings (a watch row is never dropped any other way except his say-so).
    const bought = new Set(pos.filter(p => !isDustVal(p.value)).map(p => wlKey(p.symbol)));
    if (state.sigWatch.some(w => bought.has(wlKey(w.symbol)))) { state.sigWatch = state.sigWatch.filter(w => !bought.has(wlKey(w.symbol))); saveState(); broadcast(watchlistMsg(true)); }
    watch.holdings = { at: Date.now(), equity: Number.isFinite(acct?.equity) ? acct.equity : (watch.holdings?.equity ?? null), positions: pos.map(p => ({ symbol: p.symbol, price: p.price, entry: p.entry, qty: p.qty, costBasis: p.costBasis, value: p.value, pnl: p.pnl, pnlPct: p.pnlPct, watch: state.sigWatch.some(w => w.symbol === p.symbol.replace('/USD', '').replace('/', '')) })) };
    broadcast(holdingsOut()); broadcast(watchlistMsg());
    watch.seen = seen; watch.lastOk = Date.now(); watch.error = null; watch.fails = 0;
  } catch (e) {
    watch.error = e.message; watch.fails++;
    console.warn('watchTick', e.message);
    if (watch.fails >= 5 && Date.now() - watch.failAlerted > 3600e3) { watch.failAlerted = Date.now(); await push('Investment Watch is blind', `The price check has failed ${watch.fails} times in a row: ${e.message.slice(0, 150)}. You are not being watched until this clears.`); }
  }
}
handlers.elis_status = async () => {
  if (!elis.enabled()) return 'Elis is off: Alpaca keys are not set, or ELIS_ENABLED=0 in Railway.';
  let m1 = null; try { const st = elisSwing20.state(); m1 = { on: elisSwing20.on(), book: elisSwing20.book(st), scoreboard: elisSwing20.scoreboard(st), lastPicks: Object.fromEntries(Object.entries(st.picks).slice(-3)) }; } catch (e) { m1 = { error: e.message }; }
  let m2 = null; try { const st = elisModel2.state(); m2 = { on: elisModel2.on(), book: elisModel2.book(st), today: st.days[elis.et().date] || null, trades: st.trades.slice(-10), text: elisModel2.summaryText() }; } catch (e) { m2 = { error: e.message }; }
  return JSON.stringify({ model1_standard: m1, model2: m2, model3_perfect_storm: (() => { try { const st = elisRocket.state(); return { on: elisRocket.on(), book: elisRocket.book(st), open: (st.trades || []).filter(t => t.status === 'open').map(t => ({ sym: t.sym, qty: t.qty, fill: t.fill })) }; } catch (e) { return { error: e.message }; } })(), guide: 'Elis runs as models. Model 1 = Elis standard daily pick (about 1/7 of its book per pick, small profit targets, ~85-90% of trades win). Model 2 = 2x hunter: buys small, heavily shorted, volatile established stocks the morning after a 10%+ up day, 5% of its own $3,000 paper book each, with a standing sell at 2x and a -30% stop, out after 60 trading days; about 1 in 4 hits 2x, about 1 in 3 stops out. Model 3 = Perfect Storm (the Rocket strategy): live on paper, its own $3,000 book, buys the top 40% of its alerts (up to 4 a week, 4 open) at 25% of the book each, sells at +25% or after 250 trading days, no stop. Speak a short summary per model: on/off, book value, trades and results. Elis trades on its own; the Owner does not confirm its orders.' });
};
handlers.elis_backtest = async ({ days, rr, noShort }) => {
  try { const r = await elis.backtest(days || 120, { ...(rr ? { rr } : {}), ...(noShort ? { allowShort: false } : {}) }); return JSON.stringify({ ...r, guide: 'Say trades, win rate, total R, return and max drawdown. Past results do not guarantee future results.' }); }
  catch (e) { return `Backtest failed: ${e.message}`; }
};
handlers.elis_learning = async () => JSON.stringify({ ...elisLearn.status(), guide: 'Explain plainly: what information has been predicting winners vs losers (highest/lowest weights and avg R), what settings changed and whether the last run was adopted (it only adopts when unseen days improve). Never claim certainty about future results.' });
handlers.elis_proposals = async () => { const ps = elisLearn.proposals(); return ps.length ? JSON.stringify({ proposals: ps, guide: 'Read each: title, why, proof (unseen days, before -> after), what is needed from him. Ask which to adopt; adopt only after a clear yes in a later message.' }) : 'Elis has no proven proposals right now.'; };
handlers.elis_adopt_proposal = async ({ id }) => elisLearn.adoptProposal(id);
handlers.elis_learn_now = async () => {
  const n = elis.et(); const dow = new Date(elis.etMs(n.date, 720)).getUTCDay();
  if (dow >= 1 && dow <= 5 && n.min >= 9 * 60 + 10 && n.min < 9 * 60 + 45) return 'Not between 9:10 and 9:45 ET (the open burst); ask again after 9:45.';
  elisWave.learnNow('on request').catch(() => {}); return 'Learning started. The result arrives on his phone in a few minutes.';
};
handlers.watch_status = async () => {
  if (!trade.configured()) return 'The Investment Watch cannot run: Alpaca keys are not set in Railway.';
  const ago = watch.lastOk ? Math.round((Date.now() - watch.lastOk) / 1000) : null;
  return JSON.stringify({ running: watch.running, intervalSeconds: WATCH_SEC, lastGoodCheckSecondsAgo: ago, error: watch.error, watching: watch.seen, hours: 'stocks 9:30 to 16:00 Eastern on weekdays; crypto around the clock', alerts: { stopHit: 'price at or under the stop (signal_watch stop or a resting broker stop order)', suddenDrop: `${acfg().dropPct}% fall within ${acfg().dropWindowMin} minutes`, downOnDay: `${acfg().dropDayPct}% under yesterday's close`, repeatEveryMinutes: acfg().cooldownMin, moreAlerts: 'see live_status: live quote freshness plus alert rules' }, upTrendRules: 'checked every 15 minutes by the sell-warning scan', marketSweep: { everyMinutes: acfg().sweepEveryMin, hours: 'market hours, about 21 a day', today: state.sweepCount?.day === new Date().toDateString() ? state.sweepCount.n : 0, last: state.sweep || null, covers: 'top gainers, most active, and a broad liquid universe, scored for new uptick setups; alerts as BUY-WATCH' }, restingBrokerStops: (watch.items || []).filter(i => i.brokerStop).map(i => ({ symbol: i.sym, shares: i.brokerStop.qty, type: i.brokerStop.type, stopPrice: i.brokerStop.stopPrice ?? null, trailPercent: i.brokerStop.trailPercent ?? null, trailPrice: i.brokerStop.trailPrice ?? null })), heldWithoutBrokerStop: (watch.items || []).filter(i => i.held && !i.brokerStop && !isDustVal(i.value)).map(i => i.sym), alertLevels: (watch.items || []).filter(i => i.stop).map(i => ({ symbol: i.sym, alertLevel: i.stop })), guide: 'Answer the interval as a real number (every N seconds). Report the resting broker stops (real orders at the broker, they execute on their own) separately from the alert levels (Jarvis only alerts the phone and the user must act). Positions in heldWithoutBrokerStop have no broker protection. To add one use stop_propose.' });
};
// NEWS READER morning pass (Owner 2026-12-14): 9:20 ET each trading day, read overnight headlines on every stock Elis holds (all books)
let newsMorningDay = '';
async function newsMorningTick() {
  try { const n = elis.et(); if ([0, 6].includes(new Date(n.date + 'T12:00:00Z').getUTCDay())) return;
    const slot = n.min >= 12 * 60 + 30 && n.min < 12 * 60 + 40 ? n.date + 'b' : (n.min >= 9 * 60 + 20 && n.min <= (newsMorningDay ? 9 * 60 + 29 : 16 * 60) ? n.date : null);
    if (!slot || newsMorningDay === slot || (slot === n.date && newsMorningDay === n.date + 'b')) return; newsMorningDay = slot;
    const h = [];
    for (const l of elisSwing20.state().lots || []) if (l.status === 'open') h.push({ sym: l.sym, book: 'Model 1', hold: elisSwing20.ASIDE.has(l.sym) });
    for (const t of elisRocket.state().trades || []) if (t.status === 'open') h.push({ sym: t.sym, book: 'Perfect Storm' });
    for (const t of elisModel2.state().trades || []) if (t.status === 'open') h.push({ sym: t.sym, book: 'Model 2' });
    const uniq = [...new Map(h.map(x => [x.sym, x])).values()];
    await elisNewsRead.morning(uniq);
  } catch (e) { elisNewsRead.status.lastError = 'morning: ' + e.message; }
}
if (!process.env.JARVIS_SMOKE) { elis.start({ push: (t, b) => push(t, b, undefined, true), hud: m => broadcast(m) }); elisWave.start(); elisSwing20.start(); elisOptions.start(); elisRocket.start(); elisRocket8.start(); elisSupport.start(); elisModel2.start(); elisSocial.start(); setInterval(newsMorningTick, 60e3); setTimeout(() => Promise.all(['MSTR', 'XTND', 'LEVI'].map(x => elisNewsRead.judge(x).then(j => ({ sym: x, verdict: j.verdict, confidence: j.confidence, reason: j.reason, by: j.by, headlines: j.items.length })))).then(r => { elisNewsRead.status.selfTest = { at: new Date().toISOString(), r }; }).catch(e => { elisNewsRead.status.selfTest = { error: e.message }; }), 60e3); setInterval(() => elisDailyBars.secFilingsNow(m => console.log('[elis-sec] ' + m)).catch(() => {}), 5 * 60e3); setInterval(() => elisDailyBars.rocketDaily(m => console.log('[elis-rocket-data] ' + m)).catch(() => {}), 30 * 60e3); setTimeout(() => elisDailyBars.rocketDaily(m => console.log('[elis-rocket-data] ' + m)).catch(() => {}), 90e3); }   // Elis: sweep (QQQ) + wave (stocks in play)   // Elis: automated paper day-trading (elis.js)
if (!process.env.JARVIS_SMOKE) { watch.running = true; setInterval(() => watchTick().catch(() => {}), WATCH_SEC * 1000); setTimeout(() => watchTick().catch(() => {}), 5000); }
// ---------- Live quote stream + real-time alerts (livefeed.js feeds, alerts.js rules) ----------
// Priority symbols = open Alpaca positions + signal_watch list. Quotes come from Finnhub (live pulse) with Twelve Data as backup/cross-check.
// The alert loop re-reads the config each round, so thresholds and the interval change by voice (alert_config) with no redeploy.
const prioritySyms = () => {
  const dust = dustKeys(), m = new Map((watch.items || []).filter(i => !(i.held && isDustVal(i.value))).map(i => [i.sym, i]));
  for (const w of state.sigWatch) if (!dust.has(wlKey(w.symbol)) && (![...m.keys()].some(k => k.replace('/', '') === w.symbol || k === w.symbol))) m.set(w.symbol, { sym: w.symbol, held: false, stop: trailStopOf(w.symbol) ?? w.stop, entry: w.entry });
  return [...m.values()].slice(0, 25);
};
const alertHist = new Map(), newsSeen = new Set();
async function liveAlert(key, title, body, coolMin, link) {
  if (Date.now() - (watch.alerted.get(key) || 0) < coolMin * 60e3) return;
  watch.alerted.set(key, Date.now());
  if (/^(BUY-WATCH|SUDDEN DROP|DOWN ON THE DAY)/i.test(title) && trade.configured()) {
    const sm = String(title).match(/:\s*([A-Z.\-\/]{1,9})\s*$/);
    if (sm) { armBuy(sm[1], title, null); body += ` Ready: open Jarvis and say "buy it" for $${ARM_DOLLARS}; you still confirm.`; }
  }
  broadcast({ type: 'activity', text: 'ALERT: ' + body });
  const err = await push(title, body, link); if (err) console.warn('alert push failed', err);
}
async function alertTick() {
  const C = acfg(), now = Date.now(), items = prioritySyms();
  for (const it of items) {
    const q = lf.latest(it.sym); if (!q) continue;
    const h = (alertHist.get(it.sym) || []).filter(x => now - x.t <= C.dropWindowMin * 60e3);
    const t = now - q.ageSec * 1000; if (!h.length || t - h[h.length - 1].t > 1500) h.push({ t, p: q.price });
    alertHist.set(it.sym, h);
    const ctx = await alerts.context(it.sym);
    for (const a of alerts.triggers(it, q, h, ctx, C)) { const lm = String(a.level || '').match(/^(.*?)\s+([\d.]+)$/); await liveAlert(a.key, a.title, alerts.format(a, q), a.cooldownMin, chartLink(it.sym, { stop: it.stop, target: it.target, entry: it.entry, ...(lm ? { [lm[1].replace(/\s+/g, '_')]: lm[2] } : {}) })); }
  }
}
const alertLoop = () => setTimeout(async () => { try { await alertTick(); } catch (e) { console.warn('alertTick', e.message); } alertLoop(); }, Math.max(5, acfg().intervalSec) * 1000);
let lastSigAlert = 0, lastNews = 0, lastSweep = 0;
// Full-market sweep: today's gainers + most active (top 40 each) + a broad liquid universe, narrowed to the stocks that are up
// today (price >= $2), then the full signal score on the best movers. Alerts reuse the BUY-WATCH path (same cooldown per ticker).
async function sweepTick() {
  const C = acfg(), now = Date.now();
  if (!marketOpenNow() || !trade.configured() || now - lastSweep < C.sweepEveryMin * 60e3) return;
  lastSweep = now;
  try {
    const t = await trade.trending(40), pool = [...new Set([...t.all, ...trade.SWEEP_UNIVERSE, ...state.sigWatch.map(w => w.symbol)])];
    const snaps = await trade.snapshots(pool);
    const first = new Set(t.all);
    const cand = snaps.filter(x => x.price >= 2 && x.changePct > 0).sort((a, b) => (first.has(b.symbol) - first.has(a.symbol)) || b.changePct - a.changePct).slice(0, Math.max(5, C.sweepSize));
    const r = await sig.scan(cand.map(x => x.symbol), 8, { budget: sigBudget(), onlyTradeable: true }), dustK = dustKeys();
    state.sweep = { at: now, pool: pool.length, candidates: cand.length, top: r.top.map(x => `${x.symbol} ${x.score}`) }; const day = new Date().toDateString(); state.sweepCount = { day, n: (state.sweepCount?.day === day ? state.sweepCount.n : 0) + 1 };
    for (const x of r.top) if (x.score >= C.newSignalScore && x.stop && !dustK.has(wlKey(x.symbol))) {
      const body = `${x.symbol}: BUY-WATCH, market sweep found a new uptick setup scored ${x.score}/100 (${x.label}). Price ${fmtP(x.price)}, level: stop ${fmtP(x.stop)}, target ${fmtP(x.target)}, risk ${x.riskPct}%. I would look at entering near ${fmtP(x.price)} with the stop at ${fmtP(x.stop)}.`;
      await liveAlert(`${x.symbol}:newsig`, `BUY-WATCH: ${x.symbol}`, body, C.infoCooldownHours * 60, chartLink(x.symbol, { stop: x.stop, target: x.target, entry: x.price }));
    }
  } catch (e) { console.warn('market sweep', e.message); }
}
// Biggest-mover sweep (stocks + crypto), every moverEveryMin (30). Takes the SINGLE biggest absolute mover across Alpaca stocks
// (gainers, losers, active, universe; market hours only) and the top-100 coins (24h, 24/7). It is presented only if it passes the
// the user's alert thresholds (spikePct with spikeVolRatio volume, or dropDayPct down, or unusualVolRatio volume with a spikePct move).
// Otherwise nothing at all: no message, no push, no voice. One short line when it qualifies.
let lastMover = 0;
async function moverTick() {
  const C = acfg(), now = Date.now();
  if (now - lastMover < C.moverEveryMin * 60e3) return;
  lastMover = now;
  try {
    const cands = [];
    if (marketOpenNow() && trade.configured()) {
      const t = await trade.trending(40), pool = [...new Set([...t.all, ...(t.losers || []), ...trade.SWEEP_UNIVERSE, ...state.sigWatch.map(w => w.symbol)])];
      for (const x of await trade.snapshots(pool)) if (x.price >= 2) cands.push({ sym: x.symbol, price: x.price, move: x.changePct, kind: 'stock' });
    }
    try { for (const c of (await crypto_.scan({ top: 100 })).coins) if (c.change24h != null && c.price) cands.push({ sym: `${c.symbol}/USD`, price: c.price, move: c.change24h, kind: 'crypto' }); } catch (e) { console.warn('mover crypto', e.message); }
    // 2026-12-15 (Owner got 'XNDX +4095%'): a stock 'move' over 300% on normal volume is a bad prior close (reverse split / stale print
    // on a tiny ETF), not a real move. Such stocks are dropped unless volume is 10x+ normal.
    const sorted = cands.filter(c => Number.isFinite(c.move)).sort((a, b) => Math.abs(b.move) - Math.abs(a.move)); let top = null;
    for (const c of sorted.slice(0, 6)) { if (c.kind === 'stock' && Math.abs(c.move) > 300) { const cx0 = await alerts.context(c.sym).catch(() => null); if (!((cx0?.volRatio ?? 0) >= 10)) { console.warn('mover skip bad print', c.sym, c.move); continue; } } top = c; break; }
    // Stage 1 first: volume UP vs the 20-day average, price move not required (volFirstRatio, tunable via alert_config). Checked on the top 8 gainers.
    if (C.volFirstRatio > 0) for (const c of cands.filter(x => Number.isFinite(x.move) && x.move >= 0 && !(x.kind === 'stock' && dustKeys().has(wlKey(x.sym)))).sort((a, b) => b.move - a.move).slice(0, 8)) {
      const cx = await alerts.context(c.sym), r = cx?.volRatio ?? 0; if (r < C.volFirstRatio) continue;
      const lb = c.sym.replace('/USD', ''), s2 = c.move > 0, s3 = s2 && cx.ma20Rising && c.price > cx.ma20;
      await liveAlert(`${c.sym}:vol1`, `VOLUME FIRST: ${lb}`, `${lb} volume ${r.toFixed(1)}x the 20-day average (stage 1). Price ${fmtP(c.price)}, ${c.move >= 0 ? '+' : ''}${c.move.toFixed(1)}%: ${s2 ? 'confirming up (stage 2)' : 'not moving yet (stage 2 pending)'}. Trend: ${s3 ? 'above a rising 20-day MA (stage 3)' : 'not confirmed (stage 3 pending)'}. Information only.`, C.infoCooldownHours * 60, chartLink(c.sym));
      break;
    }
    if (!top || (top.kind === 'stock' && dustKeys().has(wlKey(top.sym)))) return;
    const ctx = await alerts.context(top.sym), vr = ctx?.volRatio ?? null, up = top.move >= C.spikePct && (vr == null || vr >= C.spikeVolRatio);
    const down = top.move <= -C.dropDayPct, vol = vr != null && vr > C.unusualVolRatio && Math.abs(top.move) >= C.spikePct;
    if (!(up || down || vol)) return;
    const label = top.sym.replace('/USD', ''), sign = top.move >= 0 ? '+' : '';
    await liveAlert(`${top.sym}:mover`, `MOVER: ${label}`, `${label} ${sign}${top.move.toFixed(1)}%${top.kind === 'crypto' ? ' (24h)' : ' today'}, price ${fmtP(top.price)}${vr != null ? `, volume ${vr.toFixed(1)}x average` : ''}.`, C.infoCooldownHours * 60, chartLink(top.sym));
  } catch (e) { console.warn('mover sweep', e.message); }
}
async function slowAlertTick() {   // new signal (fresh setup with a stop) + news catalyst on held symbols
  const C = acfg(), now = Date.now();
  if (marketOpenNow() && now - lastSigAlert > C.newSignalEveryMin * 60e3) {
    lastSigAlert = now;
    try {
      const list = new Set(state.sigWatch.map(w => w.symbol));
      if (trade.configured()) for (const s of (await trade.trending(10)).all || []) list.add(s);
      const r = await sig.scan([...list].slice(0, 20), 8, { budget: sigBudget(), onlyTradeable: true });
      const dustK = dustKeys();
      for (const x of r.top) if (x.score >= C.newSignalScore && x.stop && !dustK.has(wlKey(x.symbol))) {
        const body = `${x.symbol}: BUY-WATCH, new setup scored ${x.score}/100 (${x.label}). Price ${fmtP(x.price)}, level: stop ${fmtP(x.stop)}, target ${fmtP(x.target)}, risk ${x.riskPct}%. Quote: daily-candle scan, up to ${C.newSignalEveryMin} min old. I would look at entering near ${fmtP(x.price)} with the stop at ${fmtP(x.stop)}.`;
        await liveAlert(`${x.symbol}:newsig`, `BUY-WATCH: ${x.symbol}`, body, C.infoCooldownHours * 60, chartLink(x.symbol, { stop: x.stop, target: x.target, entry: x.price }));
      }
    } catch (e) { console.warn('new-signal alert', e.message); }
  }
  if (now - lastNews > C.newsEveryMin * 60e3 && md.configured('finnhub')) {
    lastNews = now;
    for (const it of prioritySyms().filter(i => i.held && !/\/USD$/.test(i.sym)).slice(0, 8)) try {
      const q = lf.latest(it.sym);
      for (const h of alerts.catalysts((await md.news(it.sym)).headlines, newsSeen).slice(0, 1)) {
        newsSeen.add(h.headline); if (newsSeen.size > 300) newsSeen.delete(newsSeen.values().next().value);
        await liveAlert(`${it.sym}:news:${h.headline.slice(0, 40)}`, `NEWS: ${it.sym}`, `${it.sym}: INFO, news catalyst on a position you hold: "${h.headline.slice(0, 140)}" (${h.source || 'news'}). ${q ? `Price ${fmtP(q.price)}, quote ${q.ageSec}s old.` : 'No live quote yet.'} I would check the story before acting.`, 24 * 60, chartLink(it.sym));
      }
    } catch (e) { console.warn('news alert', it.sym, e.message); }
  }
}
handlers.live_status = async () => JSON.stringify({ ...lf.status(), alertRules: acfg(), guide: 'Say how fresh the quotes really are in seconds per symbol and which feed. Be honest: Finnhub free is near-live; Twelve Data is spaced out to fit 800/day. Alerts are informational phone pushes ; Jarvis does not auto-trade and no resting broker stop orders exist.' });
handlers.alert_config = async ({ action, key, value }) => {
  if (action === 'set') { const r = alerts.setCfg(state.alertCfg, key, value); if (r.error) return r.error; saveState(); return `Set ${key} to ${value}. Takes effect on the next check, no redeploy. Now: ${JSON.stringify(acfg())}`; }
  if (action === 'reset') { state.alertCfg = {}; saveState(); return 'Alert settings back to defaults.'; }
  return JSON.stringify({ settings: acfg(), meaning: { dustUsd: 'open positions worth less than this many dollars are dust: no alerts and no watch-list row (default 1)', intervalSec: 'seconds between alert checks', dropPct: 'sudden drop % within dropWindowMin minutes', dropDayPct: 'drop % under yesterday close', spikePct: 'spike up %, with volume at least spikeVolRatio x average', newSignalScore: 'min signal_scan score for a buy-watch', moverEveryMin: 'minutes between biggest-mover sweeps, stocks and crypto (default 30)', targetNearPct: 'how close to target/resistance counts as reached', volFirstRatio: 'STAGE 1, the first flag: volume up at least this x the 20-day average, no price move needed (default 1.5, 0 = off); price, trend and spike volume confirm afterwards', unusualVolRatio: 'volume x the 20-day average (stage 3 spike)', trailPct: 'trailing stop: % below the highest price since entry (default 10); the stop only ever moves up',cooldownMin: 'repeat spacing for stop/drop', infoCooldownHours: 'repeat spacing for other alerts', staleSec: 'quotes older than this never trigger price alerts' } });
};
if (!process.env.JARVIS_SMOKE) {
  lf.start({ priority: prioritySyms, open: marketOpenNow });
  // After a restart no quotes are held, so the watch list has no daily %: fetch once, and again every 30 min while any is missing.
  const seedDay = () => { const syms = prioritySyms().map(i => i.sym); if (syms.some(s => !lf.latest(s)?.prevClose)) lf.seed(syms).then(() => { broadcast(watchlistMsg(true)); if (watch.holdings) broadcast(holdingsOut()); }).catch(() => {}); };
  setTimeout(seedDay, 8000); setInterval(seedDay, 30 * 60e3);
  setTimeout(alertLoop, 20000); setInterval(() => slowAlertTick().catch(() => {}), 60e3); setInterval(() => sweepTick().catch(() => {}), 60e3); setInterval(() => moverTick().catch(() => {}), 60e3);
}
async function cryptoBrief(slot) {
  if (finHoldActive()) { console.log(`crypto ${slot} brief skipped: finance hold`); return; }
  const blocked = overBudget('chat');
  if (blocked) { console.log(`crypto ${slot} brief skipped: ${blocked}`); return; }
  let prompt;
  if (slot === 'midday') {
    let moved;
    try { moved = crypto_.notable((await crypto_.scan({ watch: state.watchlist })).coins, ALERT_PCT); }
    catch (e) { console.warn('crypto midday check failed:', e.message); return; }
    if (!moved.length) { console.log('crypto midday check: nothing notable'); return; }
    prompt = BRIEF_PROMPTS.midday(moved.map(c => `${c.name} ${c.change24h > 0 ? '+' : ''}${c.change24h}%`).join(', '));
  } else prompt = BRIEF_PROMPTS[slot]();
  console.log(`crypto ${slot} brief starting`);
  const text = await ask(prompt, { spoken: false, origin: 'system', label: `Crypto ${slot} brief` });
  if (text && !/spending limit|allowance|out of|could not|problem finishing/i.test(text)) await push(`Crypto ${slot}`, text, cryptoLinks(text));
}
function briefTick() {
  if (BRAIN !== 'openrouter' || !TALK.apiKey) return;
  state.briefs ||= {};
  const clock = localClock(new Date(), process.env.TZ || 'America/New_York');
  for (const slot of dueSlots({ clock, slots: BRIEF_SLOTS, done: state.briefs })) {
    state.briefs[slot] = clock.day; saveState(); // mark first so a slow brief can't run twice
    cryptoBrief(slot).catch(e => console.error(`crypto ${slot} brief failed`, e));
  }
}
if (!process.env.JARVIS_SMOKE) setInterval(briefTick, 60_000);

// ---------- W2 client follow-ups (texts go out from the shop iPhone through an Apple Shortcut) ----------
// Every morning Jarvis drafts a follow-up for each job that ended FOLLOWUP_DAYS ago (calendar events whose colour meaning
// contains "job"; all timed events if no meanings are set). Nothing is sent without the user's yes: he approves, edits or
// skips each one (voice or /followups). The shop iPhone runs a Shortcut a few times a day: it fetches the approved texts
// from /api/outbox (secret token, not the PIN), finds each customer in its Contacts by name, sends from the shop number,
// then reports back. iPhones don't let apps text on their own; Shortcuts is the one allowed way.
state.followups ||= [];
state.outboxToken ||= crypto.randomBytes(18).toString('base64url');
const FOLLOWUP_DAYS = Number(process.env.FOLLOWUP_DAYS || 3);
const FOLLOWUP_AT = parseTime(process.env.FOLLOWUP_AT ?? '08:45');
const custName = title => String(title || '').split(/\s[-–|:@]\s|,|\(/)[0].replace(/^(job|install|tint|appt|appointment)[:\s]+/i, '').trim().slice(0, 40);
function followupText(f) {
  const first = f.customer.split(/\s+/)[0];
  const review = state.reviewLink ? ` If you have a minute, a quick review helps us a lot: ${state.reviewLink}` : '';
  return (state.followupTemplate || 'Hi {name}, this is Defiant Audio checking in on your {job}. How is everything holding up? Let us know if anything needs attention.{review}')
    .replace('{name}', first).replace('{job}', f.job || 'visit').replace('{review}', review);
}
async function draftFollowups() {
  if (!cal.configured()) return 0;
  const tz = process.env.TZ || 'America/New_York';
  const day = new Date(Date.now() - FOLLOWUP_DAYS * 86400e3).toLocaleDateString('en-CA', { timeZone: tz });
  const r = await cal.list({ from: day, to: day }, state.calendarColors);
  const timed = r.events.filter(e => !e.allDay);
  const jobs = timed.some(e => /job/i.test(e.meaning || '')) ? timed.filter(e => /job/i.test(e.meaning || '')) : timed;
  let n = 0;
  for (const e of jobs) {
    if (state.followups.some(f => f.eventId === e.id)) continue;
    const customer = custName(e.title); if (!customer) continue;
    const f = { id: Math.random().toString(36).slice(2, 7), eventId: e.id, customer, job: (e.title.split(/\s[-–|:]\s/)[1] || '').trim().toLowerCase() || undefined, date: day, status: 'proposed', at: Date.now() };
    f.text = followupText(f); state.followups.push(f); n++;
  }
  state.followups = state.followups.filter(f => Date.now() - f.at < 30 * 86400e3).slice(-200);
  saveState(); return n;
}
const followupsWaiting = () => state.followups.filter(f => f.status === 'proposed');
async function followupTick() {
  const clock = localClock(new Date(), process.env.TZ || 'America/New_York');
  if (FOLLOWUP_AT == null || state.followupDay === clock.day || clock.minutes < FOLLOWUP_AT || clock.minutes > FOLLOWUP_AT + 240) return;
  state.followupDay = clock.day; saveState();
  try {
    const n = await draftFollowups();
    if (n) console.log(`follow-ups: drafted ${n}`);
  } catch (e) { console.warn('follow-ups:', e.message); }
}
if (!process.env.JARVIS_SMOKE) setInterval(followupTick, 5 * 60_000);
const followupCountLine = n => `${n} customer follow-up${n > 1 ? 's are' : ' is'} ready for your OK, sir. Say "send the follow-ups" if you're ready.`;
function followupNote() {
  const w = followupsWaiting(); if (!w.length || state.followupAnnounced === localClock().day) return '';
  state.followupAnnounced = localClock().day; saveState();
  // Owner rule (2026-11-23, repeated): say only HOW MANY are ready and ask; never read names, numbers or job details aloud.
  return ` ${followupCountLine(w.length)}`;   // spoken verbatim in the greeting
}
Object.assign(handlers, {
  followup_list: async () => {
    const open = state.followups.filter(f => f.status !== 'sent' && f.status !== 'skipped'); if (!open.length) return 'No follow-ups waiting.';
    const w = followupsWaiting().length;
    return `SPEAK ONLY THIS: "${w ? followupCountLine(w) : `${open.length} follow-up${open.length > 1 ? 's are' : ' is'} approved and queued for the shop phone, sir.`}" Never read the list below aloud (no names, numbers or job details) unless he asks about one customer by name; the full list is on the follow-ups page.\n`
      + open.map(f => `${f.id} [${f.status}] ${f.customer}: "${f.text}"`).join('\n');
  },
  followup_approve: async ({ ids, all }) => {
    const pick = all ? followupsWaiting() : state.followups.filter(f => (ids || []).includes(f.id));
    pick.forEach(f => { f.status = 'approved'; f.approvedAt = Date.now(); }); saveState();
    return pick.length ? `Approved ${pick.length}. The shop iPhone sends them on its next run. (Confirm with the count only; no names.)` : 'Nothing matched.';
  },
  followup_skip: async ({ ids }) => { const pick = state.followups.filter(f => (ids || []).includes(f.id)); pick.forEach(f => f.status = 'skipped'); saveState(); return `Skipped ${pick.length}.`; },
  followup_add: async ({ customer, text }) => {
    const f = { id: Math.random().toString(36).slice(2, 7), customer, status: 'proposed', at: Date.now() };
    f.text = text || followupText(f); state.followups.push(f); saveState(); return `Drafted for ${customer}: "${f.text}". Needs his OK before it goes out.`;
  },
  followup_edit: async ({ id, text }) => { const f = state.followups.find(x => x.id === id); if (!f) return 'No such follow-up.'; f.text = text; saveState(); return 'Updated.'; }
});

// ---------- HTTP ----------
const app = express();
app.set('trust proxy', 1);
const json1mb = express.json({ limit: '1mb' });
app.use((req, res, next) => req.path === '/api/photo' ? next() : json1mb(req, res, next)); // the photo route has its own bigger limit
app.use(express.urlencoded({ extended: false }));

// ---------- PIN lock (set JARVIS_PIN when Jarvis is on the internet) ----------
const PIN = String(process.env.JARVIS_PIN || '');
const SECRET = process.env.JARVIS_SECRET || crypto.createHash('sha256').update('jarvis:' + PIN + ':' + (process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_CODE_OAUTH_TOKEN || '')).digest('hex');
const TOKEN = crypto.createHmac('sha256', SECRET).update('ok:' + PIN).digest('hex');
const readCookie = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(p => p.length === 2))['jarvis_auth'];
const authed = req => !PIN || readCookie(req) === TOKEN;
const tries = new Map();
const safeNext = n => (/^\/(chart)?\?[\w=&.%:+\-]{1,300}$/.test(String(n || '')) ? String(n) : '');
const loginPage = (err = '', next = '') => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>J.A.R.V.I.S.</title><link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"><meta name="theme-color" content="#02060c">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle,#06223a,#01050a 70%);color:#cfefff;font-family:system-ui,sans-serif}
form{display:flex;flex-direction:column;gap:14px;align-items:center;padding:16px}h1{font-weight:800;letter-spacing:.3em;color:#3fe0ff;text-shadow:0 0 14px rgba(63,224,255,.6);margin:0 0 10px}
input{font-size:28px;letter-spacing:.4em;text-align:center;width:220px;padding:12px;background:#041422;color:#3fe0ff;border:1px solid #3fe0ff;outline:0}
button{font-size:14px;letter-spacing:.3em;padding:14px 34px;background:transparent;color:#3fe0ff;border:1px solid #3fe0ff}p{color:#ff4d5e;margin:0;min-height:1em}</style></head>
<body><form method="post" action="/login${next ? `?next=${encodeURIComponent(next)}` : ''}"><h1>J.A.R.V.I.S.</h1><input name="pin" type="password" inputmode="numeric" autocomplete="current-password" autofocus aria-label="PIN"><p>${err}</p><button>UNLOCK</button></form></body></html>`;
app.post('/login', (req, res) => {
  const ip = req.ip, now = Date.now();
  const t = (tries.get(ip) || []).filter(x => now - x < 10 * 60_000);
  if (t.length >= 8) return res.status(429).send(loginPage('Too many tries. Wait 10 minutes.'));
  const ok = PIN && crypto.timingSafeEqual(Buffer.from(crypto.createHash('sha256').update(String(req.body?.pin || '')).digest()), Buffer.from(crypto.createHash('sha256').update(PIN).digest()));
  if (!ok) { t.push(now); tries.set(ip, t); return res.status(401).send(loginPage('Wrong PIN.')); }
  tries.delete(ip);
  res.setHeader('Set-Cookie', `jarvis_auth=${TOKEN}; Path=/; Max-Age=${60 * 60 * 24 * 180}; HttpOnly; SameSite=Lax${req.secure ? '; Secure' : ''}`);
  res.redirect(303, safeNext(req.query.next) || '/');
});
const diag = { locAt: 0, locN: 0, pollAt: 0, lock: 0, lockAt: 0 };
const ago = t => t ? Math.round((Date.now() - t) / 1000) + 's' : 'never';
// Elis read-only report (Owner approved 2026-11-23 09:47: private-link page, no PIN, so Claude sessions can read Elis's results). No actions, no keys.
app.get('/elis-report/53abe9106b7dd258d82e91e8', async (_req, res) => {
  try { res.json({ at: new Date().toISOString(), sweep: elis.status(), wave: elisWave.status(), learning: elisLearn.status(), sampleFiles: elisHunt.years().map(y => ({ year: y, version: elisHunt.versionOf(y) })),   // light: no file loading in the report
      sampleDir: (() => { try { return fs.readdirSync(path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis')).filter(f => /^hunt-samples|^oos-ckpt/.test(f)).map(f => { const st = fs.statSync(path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data', 'elis', f)); return `${f} ${Math.round(st.size / 1024)}KB ${st.mtime.toISOString().slice(0, 16)}`; }); } catch (e) { return String(e.message); } })(),
      disk: (() => { const base = path.join(process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || './data'); const du = d => { let t = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) t += e.isDirectory() ? du(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size; } catch {} return t; };
        const out = { freeMB: Math.round(elisLearn.freeMB()) }; try { for (const e of fs.readdirSync(path.join(base, 'elis'), { withFileTypes: true })) if (e.isDirectory()) out[e.name + 'MB'] = Math.round(du(path.join(base, 'elis', e.name)) / 1e6); out.elisTotalMB = Math.round(du(path.join(base, 'elis')) / 1e6); out.allMB = Math.round(du(base) / 1e6); } catch {} return out; })(),
      newsFill: elisNews.status, dailyBars: elisDailyBars.status, fullHistory: elisDailyBars.fullStatus, massiveData: elisDailyBars.probeResult, autoResearch: await elisDailyBars.researchLatest().catch(e => ({ error: e.message })), swing20: (() => { try { const st = elisSwing20.state(); return { on: elisSwing20.on(), status: elisSwing20.status, model: { trainedThrough: elisSwing20.model('up5').trainedThrough, rows: elisSwing20.model('up5').rows, kind: elisSwing20.model('up5').target }, rules: elisSwing20.VERS, scoreboard: elisSwing20.scoreboard(st), book: elisSwing20.book(st), shadow: elisSwing20.shadowBoard(st), picks: Object.fromEntries(Object.entries(st.picks).slice(-5)), lots: st.lots.slice(-20) }; } catch (e) { return { error: e.message }; } })(), invest: { state: state.invest || null, preview: (() => { try { return investSummary(false); } catch (e) { return 'ERROR ' + e.message; } })() }, rocketData: elisDailyBars.rocketStatus, sec: elisDailyBars.secStatus, newsRead: elisNewsRead.status, social: elisSocial.status, sthist: elisSocial.histStatus, model2: (() => { try { const st = elisModel2.state(); return { on: elisModel2.on(), status: elisModel2.status, rules: elisModel2.RULES, book: elisModel2.book(st), trades: st.trades.slice(-40), days: Object.fromEntries(Object.entries(st.days).slice(-5)) }; } catch (e) { return { error: e.message }; } })(), support: (() => { try { const st = elisSupport.state(); return { model: 2, on: elisSupport.on(), status: elisSupport.status, rules: elisSupport.RULES, book: elisSupport.book(st), trades: st.trades.slice(-30), days: Object.fromEntries(Object.entries(st.days).slice(-3)) }; } catch (e) { return { error: e.message }; } })(), rocket8: (() => { try { const st = elisRocket8.state(); return { on: elisRocket8.on(), status: elisRocket8.status, book: elisRocket8.book(st), trades: st.trades.slice(-20), days: Object.fromEntries(Object.entries(st.days).slice(-5)) }; } catch (e) { return { error: e.message }; } })(), rocket: (() => { try { const st = elisRocket.state(); return { on: elisRocket.on(), status: elisRocket.status, book: elisRocket.book(st), trades: st.trades.slice(-20) }; } catch (e) { return { error: e.message }; } })(), options: (() => { try { const st = elisOptions.state(); return { on: elisOptions.on(), status: elisOptions.status, book: elisOptions.book(st), trades: st.trades.slice(-20) }; } catch (e) { return { error: e.message }; } })(), massive: { on: elisNews.massiveOn(), ...elisNews.mstatus }, newsProbe: elisNews.probe || (void elisNews.runProbe().catch(() => {}), 'probing - reload in a minute'), sim: (() => { const r = elisSim.lastReport(); return r ? { ...r, trades: undefined, daily: undefined, text: elisSim.text(r) } : null; })(), scheduler: elisWave.tickInfo?.(), databento: { ...elisDb.status(), fill: elisDb.enrichState, fill2: elisDb.enrich2State, short: elisDaily.lastShort(), shortText: elisDaily.shortText(), early: elisDaily.lastEarly(), earlyText: elisDaily.earlyText(), test: elisDaily.lastAB(), testText: elisDaily.abText() }, daily: (() => { const r = elisDaily.lastReport(); return r ? { ...r, text: elisDaily.text(r) } : null; })(), ipo: (() => { const r = elisIpo.lastReport(); return r ? { ...r, text: elisIpo.text(r) } : null; })(), freeSources: elisFree.status, ml: (() => { const r = elisMl.lastReport(); return r ? { ...r, text: elisMl.text(r) } : null; })(), walk: (() => { const st = elisWalk.state(); return { srev: elisHunt.SREV, years: elisHunt.years(), pass: st.pass, period: st.pos, charts: st.charts, right: st.right, recent: st.recent, formula: st.formula, candidates: st.cands.slice(-20).map(c => ({ c: c.c, dir: c.dir, why: c.why, seen: c.seen, better: c.better })), dropped: st.dropped, exams: st.exams, log: st.log.slice(-40), text: elisWalk.text(st) }; })(), hunt: (() => { const st = elisHunt.state(); return { tested: st.tested, years: st.years, samples: st.samples, finalChecks: st.finalChecks, proven: st.proven, formulas: st.formulas, log: (st.log || []).slice(-30), text: elisHunt.text(st) }; })(), blindTest: (() => { const r = elisBlind.lastReport(); return r ? { ...r, text: elisBlind.text(r) } : null; })(), yearTest: elisOos.lastReport(), rules: (() => { const r = elisOos.lastRules(); return r ? { at: r.at, years: r.years, tried: r.tried, honestR: r.honestR, proven: r.proven.slice(0, 10), text: elisOos.rulesText(r) } : null; })(), whyItMoved: elisWhy.lastReport(), jumps: (() => { const r = elisJumps.lastReport(); return r ? { at: r.at, stockDays: r.stockDays, jumps: r.jumps } : null; })(), history: { ...(({ done, finished, from }) => ({ sessions: (done || []).length, finished, from, last: (done || []).at(-1) }))(elisLearn.historyState()), live: elisLearn.HS, diskFreeMB: Math.round(elisLearn.freeMB()) }, api: { ...elis.apiStats, perMin: Math.round(elis.apiStats.calls / Math.max(1, (Date.now() - elis.apiStats.since) / 60e3)), avgMs: Math.round(elis.apiStats.msTotal / Math.max(1, elis.apiStats.calls)) }, proposals: elisLearn.proposals(), hud: elis.lastHud(), panel: (() => { const h = elisSwing20.lastHud(); return h ? { equity: h.equity, lifetime: h.lifetime, today: h.today, closed: h.closed, right: h.right, open: h.open, series: (h.series || []).slice(-6), m2: h.m2 && { equity: h.m2.equity, lifetime: h.m2.lifetime, series: (h.m2.series || []).slice(-6) }, ps: h.ps && { equity: h.ps.equity, lifetime: h.ps.lifetime, closed: h.ps.closed, wins: h.ps.wins, series: (h.ps.series || []).slice(-6) } } : null; })(), diag: await elisWave.diag().catch(e => ({ error: e.message })) }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/health', (_req, res) => res.type('text').send(`ok up=${Math.round(process.uptime())}s busy=${busy}${busySince ? ' for=' + Math.round((Date.now() - busySince) / 1000) + 's' : ''} queue=${queue.length} screens=${clients.size} deviceApps=${deviceClients.size} brain=${BRAIN} | phoneLoc=${ago(diag.locAt)} (${diag.locN} since boot) phonePoll=${ago(diag.pollAt)} blockedPhone=${diag.lock}${diag.lockAt ? ' last ' + ago(diag.lockAt) : ''} data=${dataMB}MB places=${(state.places || []).length} at=${state.at || '-'} atInit=${!!state.atInit} pendingQ=${state.pendingQ ? state.pendingQ.type : '-'}`));   // read on the phone to see whether Jarvis is wedged
// Alert "Buy" button target: hand off to the Jarvis APP (jarvis://open?buy=SYM via an Android intent); with no app installed, fall back to the web page.
app.get('/open', (req, res) => {
  const sym = String(req.query.buy || '').toUpperCase().replace(/[^A-Z.\-]/g, '').slice(0, 12);
  const web = `/?buy=${encodeURIComponent(sym)}`, intent = `intent://open?buy=${encodeURIComponent(sym)}#Intent;scheme=jarvis;package=app.jarvis.hud;S.browser_fallback_url=${encodeURIComponent((/^localhost/.test(req.get('host') || '') ? 'http' : 'https') + '://' + req.get('host') + web)};end`;
  res.set('Cache-Control', 'no-store').type('html').send(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Jarvis</title><body style="background:#04121c;color:#7fe3ff;font:18px sans-serif;text-align:center;padding:60px 20px"><p>Opening Jarvis${sym ? ' to buy ' + sym : ''}...</p><p><a id=a href="${intent}" style="display:inline-block;padding:16px 28px;border:1px solid #7fe3ff;color:#7fe3ff;text-decoration:none;border-radius:6px">Open Jarvis</a></p><p style="font-size:14px;opacity:.7"><a href="${web}" style="color:#7fe3ff">No app? Open the web version</a></p><script>setTimeout(function(){location.href=${JSON.stringify(intent)}},150)</script>`);
});

// ---------- Social posting (Buffer): Jarvis drafts, the user approves, then it is sent. ----------
const socSig = id => crypto.createHmac('sha256', SECRET).update('social:' + id).digest('hex').slice(0, 24);
const socFind = id => { const l = state.social || []; return id ? l.find(d => d.id === id) : [...l].reverse().find(d => d.status === 'pending'); };
async function socSend(d) {
  const b = social.findBrand(d.brand); if (!b) return `No Buffer key for ${d.brand} any more.`;
  const res = await social.publish(b, { text: d.text, imageUrl: d.imageUrl, videoUrl: d.videoUrl, channelIds: d.channelIds, services: (d.channelNames || []).map(n => String(n).split(' ')[0]), whenISO: d.whenISO });
  const ok = res.filter(r => r.ok).length; d.status = ok ? 'posted' : 'pending'; d.sentAt = Date.now(); if (!ok) d.lastError = 'Buffer: ' + (res.map(r => r.error).filter(Boolean)[0] || 'no answer'); // a failed post stays waiting so he can retry it
  d.result = res; saveState();
  const bad = res.filter(r => !r.ok).map((r, i) => `${(d.channelNames || [])[d.channelIds.indexOf(r.ch)] || r.ch}: ${r.error}`);
  return `${ok ? `Queued on ${ok} of ${res.length} channel${res.length > 1 ? 's' : ''} for ${d.brand}${d.whenISO ? ' at the time you set' : ' to publish in about a minute (check Buffer if it is not on the page by then)'}.` : 'Nothing was posted.'}${bad.length ? ' Problem: ' + bad.join('; ') : ''}`;
}
Object.assign(handlers, {
  social_status: async () => {
    const bs = social.brands(); if (!bs.length) return 'No Buffer accounts connected yet. Add BUFFER_KEY_<BRAND> (for example BUFFER_KEY_DEFIANT) in Railway.';
    const out = [];
    for (const b of bs) { try { const ch = await social.channelsFor(b); out.push(`${b.id}: ${ch.map(c => `${c.service} ${c.name}`).join(', ') || 'no channels connected in Buffer'}`); } catch (e) { out.push(`${b.id}: key did not work (${e.message})`); } }
    return out.join('. ') + '.';
  },
  social_draft: async ({ brand, text, imageUrl, mediaFile, channels, when }) => {
    const b = social.findBrand(brand);
    if (!b) { const bs = social.brands(); return bs.length ? `No Buffer account for "${brand}". Connected: ${bs.map(x => x.id).join(', ')}.` : 'No Buffer accounts connected yet. Add BUFFER_KEY_<BRAND> in Railway.'; }
    text = String(text || '').trim(); if (!text) return 'Need the post text.';
    let list; try { list = await social.channelsFor(b); } catch (e) { return `Buffer would not answer for ${b.id}: ${e.message}`; }
    if (!list.length) return `${b.id} has no channels connected in Buffer yet.`;
    let pick = list;
    if (channels?.length) { const w = channels.map(x => String(x).toLowerCase()); pick = list.filter(c => w.some(x => c.service.toLowerCase().includes(x) || c.name.toLowerCase().includes(x))); if (!pick.length) return `No channel like ${channels.join(', ')} for ${b.id}. It has: ${list.map(c => `${c.service} ${c.name}`).join(', ')}.`; }
    let videoUrl = '', mediaInfo = null;
    if (mediaFile) { const f = media.outPath(mediaFile); if (!f) return `No finished media called ${mediaFile}. Make one with media_prepare first.`; const base = publicBase(); if (!base) return 'No public address for Jarvis (PUBLIC_URL), so Buffer cannot fetch the file.'; const u = `${base}/m/${path.basename(f)}`; mediaInfo = media.infoOf(f); if (/\.mp4$/i.test(f)) videoUrl = u; else imageUrl = u; }
    const svc = pick.map(c => c.service.toLowerCase()); if (/instagram/.test(svc.join(' ')) && !imageUrl && !videoUrl) return 'Instagram will not take a text-only post. Give me a photo or video (media_prepare) or limit it to other channels.'; if (svc.includes('youtube') && !videoUrl) return 'YouTube Shorts need a video. Use media_prepare on a video, or limit it to other channels.';
    let whenISO = ''; if (when) { const t = Date.parse(when); if (t > Date.now() + 60e3) whenISO = new Date(t).toISOString(); }
    const d = { id: crypto.randomBytes(3).toString('hex'), brand: b.id, text, imageUrl: imageUrl || '', videoUrl, mediaInfo, channelIds: pick.map(c => c.id), channelNames: pick.map(c => `${c.service} ${c.name}`), whenISO, status: 'pending', at: Date.now(), req: lastSocialReq };
    (state.social ||= []).push(d); state.social = state.social.slice(-30); saveState();
    if (process.env.SOCIAL_AUTOPOST === '1') return `Draft ${d.id}: "${text}". ` + await socSend(d);
    const base = publicBase(), link = base ? `${base}/social-approve?id=${d.id}&k=${socSig(d.id)}` : '';
    if (link) { push(`Post for ${b.id}?`, text.slice(0, 400) + `\n(${d.channelNames.join(', ')})`, link).catch(() => {}); broadcast({ type: 'social_preview', url: link }); }
    return `Draft ${d.id} for ${b.id} on ${d.channelNames.join(', ')}: "${text}". The preview is open on his screen now${link ? '' : ' (no public address, so it could not be shown)'} and a phone alert has the same link. Say ONE short line: what you made and that the preview is on screen, then ask him to look and say post it, or tap Post it in the preview. Do not read the whole caption aloud. Only social_approve after he says yes.`;
  },
  social_list: async () => { const l = (state.social || []).filter(d => d.status === 'pending'); return l.length ? l.map(d => `${d.id} (${d.brand}): ${d.text.slice(0, 120)}`).join(' | ') : 'No drafts waiting.'; },
  social_approve: async ({ id }) => { const d = socFind(id); if (!d || d.status !== 'pending') return 'No draft waiting for approval.'; if (!d.seen && publicBase()) { broadcast({ type: 'social_preview', url: `${publicBase()}/social-approve?id=${d.id}&k=${socSig(d.id)}` }); return 'He has not opened the preview yet, so nothing was posted. I put it on his screen again. Tell him to look it over and say post it, or tap Post it.'; } return socSend(d); },
  social_edit: async ({ id, text, mediaFile }) => {
    const d = socFind(id) || (state.social || []).filter(x => x.status === 'pending').pop(); if (!d || d.status !== 'pending') return 'No draft waiting.';
    if (text) d.text = String(text).trim();
    if (mediaFile) {
      const f = media.outPath(mediaFile); if (!f) return `No finished media called ${mediaFile}. Make one with media_prepare first.`; const base = publicBase(); if (!base) return 'No public address for Jarvis (PUBLIC_URL).';
      const u = `${base}/m/${path.basename(f)}`; d.mediaInfo = media.infoOf(f); if (/\.mp4$/i.test(f)) { d.videoUrl = u; d.imageUrl = ''; } else { d.imageUrl = u; d.videoUrl = ''; }
      d.seen = false; saveState();
      const link = `${base}/social-approve?id=${d.id}&k=${socSig(d.id)}`; broadcast({ type: 'social_preview', url: link });
      return `Draft ${d.id} updated with the new picture and the preview is open on his screen again. Say ONE short line on what you changed and ask him to look and say post it, or tap Post it.`;
    }
    saveState(); return `Draft ${d.id} now reads: "${d.text}". Ask whether to post it.`;
  },
  social_skip: async ({ id }) => { const d = socFind(id); if (!d || d.status !== 'pending') return 'No draft waiting.'; d.status = 'skipped'; saveState(); return 'Discarded.'; },
});

Object.assign(handlers, {
  media_list: async () => { const mu = media.listMusic().length, l = media.listRaw(10); return `Music library: ${mu ? mu + ' track' + (mu > 1 ? 's' : '') : 'empty (he can add audio files at /media)'}. ` + (l.length ? 'Uploaded, newest first: ' + l.map(x => `${x.file} (${x.kind}, ${new Date(x.at).toLocaleString('en-US', { timeZone: process.env.TZ || 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`).join('; ') + '.' : 'Nothing uploaded yet. The user adds photos and videos at /media on the Jarvis site or with the SOCIAL button.'); },
  media_describe: async ({ file, focus }) => {
    const f = media.findRaw(file); if (!f) return `No uploaded file matches "${file || 'latest'}". Use media_list.`;
    try {
      let image, extra = '';
      if (f.kind === 'video') { image = 'data:image/jpeg;base64,' + (await media.frameOf(f.file)).toString('base64'); const d = await media.durationOf(path.join(media.RAW, f.file)); extra = ` It is a video${d ? ` about ${Math.round(d)} seconds long` : ''}${await media.hasAudio(path.join(media.RAW, f.file)) ? ' with sound' : ' with no sound'}; this is a frame from it.`; }
      else image = await media.photoSmall(f.file);
      const r = await analyzePhoto({ image, question: `This is raw material for a social media post for a car audio, tint and customization shop and related brands. Say what the vehicle is (make, model, colour if visible), what work or product is shown, how good it looks, and what the best angle for a short punchy post would be. Mention if any face, licence plate or customer paperwork is visible.${focus ? ' Note from sir: ' + focus : ''}` });
      return `${r.spoken} ${r.details}${extra}`.slice(0, 1500);
    } catch (e) { return `Could not look at ${f.file}: ${e.message}`; }
  },
  media_prepare: async ({ file, shape, headline, sub, brand, start, seconds, music, focus, focusX, focusY, zoom, banner }) => {
    const f = media.findRaw(file); if (!f) return `No uploaded file matches "${file || 'latest'}". Use media_list.`;
    try {
      let fc = null, fnote = '';
      if (f.kind === 'photo' && (focus || (focusX != null && focusY != null))) {
        if (focusX != null && focusY != null) fc = { x: Math.min(1, Math.max(0, +focusX)), y: Math.min(1, Math.max(0, +focusY)) };
        else try { fc = await locateSubject({ image: await media.photoSmall(f.file), target: focus }); fnote = ` Centered on ${focus}.`; } catch (e) { return `Could not re-center: ${e.message}. Nothing changed. Tell him and ask him to describe it differently.`; }
      }
      const hd = banner === false ? '' : headline;
      const r = f.kind === 'video' ? await media.prepareVideo(f.file, { shape: shape === 'story' || !shape ? 'story' : shape, headline: hd, start, seconds, brand, music }) : await media.preparePhoto(f.file, { shape: shape || 'portrait', headline: hd, sub: banner === false ? '' : sub, brand, focus: fc, zoom });
      if (fnote) r.fnote = fnote;
      const base = publicBase();
      return `Made ${r.kind} ${r.name} (${r.shape}) from ${f.file}${r.music ? ' with a music bed' : ''}.${r.fnote || ''}${r.low ? ` WARNING: the original is only ${r.srcW}x${r.srcH} pixels, so it will look soft or pixelated. Tell him in one line and ask for the original from the gallery (he can upload it with the SOCIAL button, picking from the gallery, not the camera shortcut).` : ''}${base ? ` Preview: ${base}/m/${r.name} (needs no login).` : ''} Use social_draft with mediaFile "${r.name}". Say what you did (crop, colour lift, headline) in one line.`;
    } catch (e) { return `Could not edit ${f.file}: ${e.message}`; }
  }
});
app.get('/api/media/diag', async (req, res) => {   // ffmpeg build + HEVC check; ?file=<upload> also tries a real frame grab
  const out = { ...media.ffDiag() }, f = req.query.file ? media.findRaw(req.query.file) : null;
  if (f && f.kind === 'video') { try { out.frameBytes = (await media.frameOf(f.file)).length; out.frame = 'ok'; } catch (e) { out.frame = 'failed: ' + e.message; } }
  if (f && f.kind === 'video' && req.query.prepare) { try { out.prepare = await media.prepareVideo(f.file, { shape: 'story', headline: 'DEFIANT TEST', music: true }); } catch (e) { out.prepare = 'failed: ' + e.message; } }
  res.json(out);
});
app.get('/m/:file', (req, res) => { const p = media.outPath(req.params.file); if (!p) return res.status(404).end(); res.set('Cache-Control', 'public, max-age=86400'); res.sendFile(p); });
app.post('/api/media', async (req, res) => {
  const ext = media.extFor(req.headers['content-type'], req.query.name);
  if (!ext) return res.status(415).json({ error: 'Photos (jpg, png, webp, heic) and videos (mp4, mov) only.' });
  try { const file = await media.saveRawStream(req, ext, req.query.label); console.log(`  media upload saved: ${file}`); res.json({ ok: true, file }); }
  catch (e) { console.warn('  media upload failed: ' + e.message); if (!res.headersSent) res.status(400).json({ error: e.message }); }
});
app.get('/media', (_req, res) => res.send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Jarvis media</title><body style="font-family:system-ui;background:#02060c;color:#cfefff;padding:24px;line-height:1.5"><h2>Send Jarvis photos and videos</h2><p>Pick the raw photos and videos. Audio files (mp3, m4a, wav) go into the music library Jarvis uses under videos. Then tell Jarvis "make a post for Defiant from the latest upload".</p><input id="f" type="file" accept="image/*,video/*,audio/*" multiple style="display:block;margin:14px 0;color:#cfefff"><input id="l" placeholder="What is it? (optional, e.g. tint job Audi Q5)" style="width:100%;padding:12px;background:#06131d;color:#cfefff;border:1px solid #2a5d78;border-radius:6px"><button id="b" style="margin-top:14px;padding:14px 26px;font-size:18px;background:#0b3b52;color:#cfefff;border:1px solid #7fe3ff;border-radius:6px">Upload</button><pre id="o" style="white-space:pre-wrap"></pre><script>
const o=document.getElementById('o');document.getElementById('b').onclick=async()=>{const fs=[...document.getElementById('f').files];if(!fs.length){o.textContent='Pick a file first.';return}
for(const f of fs){o.textContent+='Uploading '+f.name+'...\\n';await new Promise(r=>{const x=new XMLHttpRequest();x.open('POST','/api/media?name='+encodeURIComponent(f.name)+'&label='+encodeURIComponent(document.getElementById('l').value));x.setRequestHeader('Content-Type',f.type||'application/octet-stream');x.upload.onprogress=e=>{o.textContent=o.textContent.replace(/\\d+%$/,'')+Math.round(e.loaded/e.total*100)+'%'};x.onload=()=>{o.textContent+='\\n'+(x.status==200?'Saved.':'Failed: '+x.responseText)+'\\n';r()};x.onerror=()=>{o.textContent+='\\nFailed (connection).\\n';r()};x.send(f)})}}
</script></body>`));
setInterval(() => { try { media.cleanup(); } catch {} }, 6 * 3600e3);
// The data volume is small (500 MB free/trial, 5 GB Hobby). Spoken-line clips (alert-sound-*.mp3, one per unique line, thousands over time) were never deleted and filled it.
// They are a cache: needed for seconds, so drop anything older than 12 h; fillers (reused) go after 30 days; if the volume is still over 400 MB, drop the oldest clips first.
let dataMB = 0;
function pruneData() {
  try {
    const now = Date.now(), files = [];
    const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); try { if (e.isDirectory()) walk(p); else { const s = fs.statSync(p); files.push({ p, n: e.name, size: s.size, at: s.mtimeMs }); } } catch {} } };
    walk(DATA_DIR);
    let freed = 0; const rm = f => { try { fs.unlinkSync(f.p); freed += f.size; f.gone = true; } catch {} };
    for (const f of files) if (/^alert-sound-.*\.mp3$/.test(f.n) && now - f.at > 12 * 3600e3) rm(f);
    for (const f of files) if (/^filler-.*\.mp3$/.test(f.n) && now - f.at > 30 * 864e5) rm(f);
    let total = files.filter(f => !f.gone).reduce((a, f) => a + f.size, 0);
    if (total > 400 * 1048576) for (const f of files.filter(f => !f.gone && /^(alert-sound|filler)-.*\.mp3$/.test(f.n)).sort((a, b) => a.at - b.at)) { if (total <= 300 * 1048576) break; rm(f); total -= f.size; }
    dataMB = Math.round(files.filter(f => !f.gone).reduce((a, f) => a + f.size, 0) / 1048576);
    if (freed) console.log(`pruned ${Math.round(freed / 1048576)} MB of old voice clips; data volume now ${dataMB} MB`);
  } catch (e) { console.warn('prune failed: ' + e.message); }
}
setTimeout(pruneData, 20_000); setInterval(pruneData, 3 * 3600e3);
// Emergency free-up when the volume is full (ENOSPC): the voice-clip cache first, then finished posts, then batch work areas, then the oldest raw uploads, until ~60 MB is free again.
// Raw uploads used to stay forever; photos and videos from the upload button filled the volume.
let lastFree = 0;
function freeDisk(why) {
  if (Date.now() - lastFree < 20_000) return; lastFree = Date.now();
  const files = [], dirs = [];
  const walk = d => { let es = []; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of es) { const p = path.join(d, e.name); try { if (e.isDirectory()) walk(p); else { const st = fs.statSync(p); files.push({ p, n: e.name, size: st.size, at: st.mtimeMs }); } } catch {} } };
  walk(DATA_DIR);
  const tier = f => /^(alert-sound|filler)-.*\.mp3$/.test(f.n) ? 0 : /[\\/]elis[\\/]bars[\\/]/.test(f.p) ? 1 : /[\\/]media[\\/]out[\\/]/.test(f.p) ? 2 : /[\\/]batch[\\/]/.test(f.p) ? 3 : /[\\/]media[\\/]raw[\\/]/.test(f.p) ? 4 : 9;
  const cands = files.filter(f => tier(f) < 9).sort((a, b) => tier(a) - tier(b) || a.at - b.at);
  const bytesBy = {}; for (const f of files) { const k = tier(f); bytesBy[k] = (bytesBy[k] || 0) + f.size; }
  let freed = 0; const want = 60 * 1048576;
  for (const f of cands) { if (freed >= want) break; try { fs.unlinkSync(f.p); freed += f.size; } catch {} }
  const total = files.reduce((a, f) => a + f.size, 0);
  const msg = `Disk cleanup (${why}): freed ${Math.round(freed / 1048576)} MB. Volume held ${Math.round(total / 1048576)} MB (clips ${Math.round((bytesBy[0] || 0) / 1048576)}, Elis bars ${Math.round((bytesBy[1] || 0) / 1048576)}, posts ${Math.round((bytesBy[2] || 0) / 1048576)}, batches ${Math.round((bytesBy[3] || 0) / 1048576)}, raw uploads ${Math.round((bytesBy[4] || 0) / 1048576)}).`;
  console.warn(msg); try { broadcast({ type: 'activity', text: msg }); } catch {}
}
setInterval(() => { try { const st = fs.statfsSync(DATA_DIR); if (st.bavail * st.bsize < 80 * 1048576) freeDisk('under 80 MB free'); } catch {} }, 10 * 60e3);
setTimeout(() => { try { const st = fs.statfsSync(DATA_DIR); if (st.bavail * st.bsize < 80 * 1048576) freeDisk('boot check'); } catch {} }, 8_000);
const socPage = (res, title, body, code = 200) => res.status(code).send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui;background:#02060c;color:#cfefff;padding:28px;line-height:1.45">${body}</body>`);
const esc = t => String(t).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
// The preview: a phone-style mock of each channel's post, the full caption (editable), warnings, and the Post / Skip buttons. A link preview (GET) never posts; posting is a button (POST).
const socCard = (d, svc, name) => {
  const cap = esc(d.text), media = d.videoUrl ? `<video src="${esc(d.videoUrl)}" controls playsinline muted loop preload="metadata" style="width:100%;display:block;background:#000;max-height:70vh"></video>` : d.imageUrl ? `<img src="${esc(d.imageUrl)}" style="width:100%;display:block">` : '<div style="padding:26px;text-align:center;color:#888;background:#111">No photo or video (text only)</div>';
  const head = `<div style="display:flex;align-items:center;gap:10px;padding:10px 12px"><div style="width:34px;height:34px;border-radius:50%;background:linear-gradient(135deg,#3fe0ff,#7c5cff)"></div><div><b>${esc(name || d.brand)}</b><div style="font-size:12px;opacity:.6">${esc(svc)}${d.whenISO ? ' · scheduled' : ' · next queue slot'}</div></div></div>`;
  if (/youtube/i.test(svc)) { const title = d.text.split('\n')[0].slice(0, 100); return `<div class="card">${head}${media}<div style="padding:10px 12px"><b>${esc(title)}</b><div style="font-size:12px;opacity:.6">YouTube Shorts · title is the first line (max 100 characters)</div></div></div>`; }
  return `<div class="card">${head}${media}<div style="padding:10px 12px;white-space:pre-wrap;line-height:1.4">${cap}</div></div>`;
};
const socWarn = d => {
  const w = [], tags = (d.text.match(/#\w+/g) || []).length, svcs = (d.channelNames || []).join(' ').toLowerCase();
  if (/instagram/.test(svcs) && d.text.length > 2200) w.push('Instagram caption is over 2,200 characters.');
  if (/instagram/.test(svcs) && tags > 30) w.push('Instagram allows 30 hashtags at most.');
  if (/youtube/.test(svcs) && d.text.split('\n')[0].length > 100) w.push('First line is over 100 characters; YouTube will cut the title.');
  if (/instagram/.test(svcs) && !d.imageUrl && !d.videoUrl) w.push('Instagram needs a photo or video.');
  return w;
};
const socView = (d, k, note = '') => {
  const chans = (d.channelNames || []).map(n => { const [svc, ...r] = n.split(' '); return socCard(d, svc, r.join(' ')); }).join('');
  const mi = d.mediaInfo, resLine = mi && mi.srcW ? `<div class="${mi.low ? 'warn' : ''}" style="${mi.low ? '' : 'opacity:.6;margin:6px 0'}">Original photo: ${mi.srcW} x ${mi.srcH} px${mi.low ? ' (low resolution, it will look soft or blocky; upload the original from the gallery)' : ' (good)'}</div>` : '';
  const warn = resLine + socWarn(d).map(x => `<div class="warn">${esc(x)}</div>`).join('');
  return `<style>.card{background:#fff;color:#111;border-radius:12px;overflow:hidden;margin:14px 0;max-width:460px}.warn{background:#4a1d1d;border:1px solid #ff6b6b;color:#ffd0d0;padding:10px;border-radius:6px;margin:8px 0;max-width:460px}textarea{width:100%;max-width:460px;min-height:130px;background:#06131d;color:#cfefff;border:1px solid #2a5d78;border-radius:6px;padding:10px;font:inherit}button{padding:14px 24px;font-size:17px;border-radius:6px;margin:6px 6px 0 0;border:1px solid #7fe3ff;background:#0b3b52;color:#cfefff}.sec{background:none;border-color:#567;color:#9bb}</style>
<h3 style="margin:0">PREVIEW: ${esc(d.brand)}</h3><div style="opacity:.7;margin-bottom:6px">Posts to: ${esc((d.channelNames || []).join(', '))}${note ? `<br><b style="color:#7fe3ff">${esc(note)}</b>` : ''}</div>${warn}${chans}
<form method="post" action="/social-approve"><input type="hidden" name="id" value="${esc(d.id)}"><input type="hidden" name="k" value="${esc(k)}"><div style="opacity:.7;margin:10px 0 4px">Caption (edit it, then Save)</div><textarea name="text">${esc(d.text)}</textarea><div><button name="act" value="save" class="sec">Save changes</button> <button name="act" value="post">Post it</button> <button name="act" value="skip" class="sec">Delete</button> <button name="act" value="retry" class="sec">Try again</button></div>${d.mediaInfo && d.mediaInfo.source ? `<div style="opacity:.7;margin:14px 0 4px">Want it different? Tell Jarvis (e.g. \"center on Mike, less of the dog bed\", \"zoom in\", \"no banner\")</div><textarea name="note" style="min-height:70px" placeholder="What to change"></textarea><div><button name="act" value="revise">Change it</button></div>` : ''}</form>`;
};
const socDone = (res, msg, ok = true) => socPage(res, ok ? 'Social' : 'Not posted', ok ? `${esc(msg)}<script>try{parent.postMessage({social:'done'},'*')}catch(e){}</script>` : `<h3 style="color:#ff8b8b">It did not post</h3><p style="white-space:pre-wrap">${esc(msg)}</p><p style="opacity:.7">Nothing was sent. Screenshot this and send it to Claude, or go back and try again.</p><p><a style="color:#7fe3ff" href="javascript:history.back()">Back to the preview</a></p>`);
const socGate = (req, res) => {
  const b = req.method === 'POST' ? req.body : req.query, id = String(b?.id || ''), k = String(b?.k || ''), want = socSig(id);
  if (k.length !== want.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(want))) { socPage(res, 'Social', 'Bad or expired link.', 400); return null; }
  const d = socFind(id); if (!d) { socPage(res, 'Social', 'That draft is gone.', 404); return null; }
  return { d, k };
};
app.get('/social-approve', (req, res) => {
  const g = socGate(req, res); if (!g) return; const { d, k } = g;
  if (d.status !== 'pending') return socPage(res, 'Social', `Already ${esc(d.status)}.`);
  d.seen = true; saveState(); socPage(res, 'Preview', socView(d, k));
});
app.post('/social-approve', express.urlencoded({ extended: false }), async (req, res) => {
  const g = socGate(req, res); if (!g) return; const { d, k } = g;
  if (d.status !== 'pending') return socDone(res, `Already ${d.status}.`);
  const act = String(req.body?.act || (req.body?.skip ? 'skip' : 'post'));
  if (act === 'save' || (act === 'post' && req.body?.text && String(req.body.text).trim() !== d.text)) { const t = String(req.body?.text || '').trim(); if (t) { d.text = t.slice(0, 4000); saveState(); } if (act === 'save') return socPage(res, 'Preview', socView(d, k, 'Saved.')); }
  if (act === 'skip') { d.status = 'skipped'; saveState(); return socDone(res, 'Deleted. Nothing was posted.'); }
  if (act === 'revise') {
    const note = String(req.body?.note || '').trim().slice(0, 500);
    if (!note) return socPage(res, 'Preview', socView(d, k, 'Type what to change first.'));
    const mi = d.mediaInfo || {};
    const q = `Social revise: draft ${d.id} (${d.brand}) is waiting for approval and the Owner looked at the preview and wants this changed: "${note}". Edit the SAME draft, do not make a new one. ` + (mi.source ? `Its picture was made from the original upload ${mi.source} with shape ${mi.shape || 'portrait'}, headline "${mi.headline || ''}", sub "${mi.sub || ''}", brand ${mi.brand || d.brand}. For a framing/crop/zoom/banner/headline request call media_prepare on that original with the same settings except the change (use focus for "center on <who/what>", zoom for tighter, banner:false for no banner), then social_edit with id ${d.id} and mediaFile set to the new file. ` : 'It has no editable picture. ') + `For a wording request call social_edit with id ${d.id} and the new text. Then say one short line on what you changed. Never post.`;
    run(q, { spoken: false, origin: 'user', label: 'Social: changing the post' }).catch(e => console.warn('social revise failed: ' + e.message));
    return socDone(res, 'On it. The preview reopens in a moment with the change.');
  }
  if (act === 'retry') {
    if (!d.req) return socPage(res, 'Preview', socView(d, k, 'I no longer have the original request for this draft, so I cannot rebuild it. Delete it and use the SOCIAL button again.'));
    d.status = 'skipped'; saveState(); run(d.req, { spoken: false, origin: 'user', label: 'Social post: trying again' }).catch(e => console.warn('social retry failed: ' + e.message));
    return socDone(res, 'Deleted. Rebuilding the draft now, a new preview will open in a moment.');
  }
  if (!d.seen) { d.seen = true; return socPage(res, 'Preview', socView(d, k, 'Look it over, then tap Post it.')); }
  let out; try { out = await socSend(d); } catch (e) { out = `Error: ${e.message}`; d.status = 'pending'; }
  console.log(`  social post ${d.id} (${d.brand}): ${out}`);
  socDone(res, out, d.status === 'posted');
});
// Drafts list for the HUD button (PIN-protected like the rest): each pending draft links to its signed preview.
app.get('/socials', (_req, res) => {
  const l = (state.social || []).slice().reverse();
  const row = d => `<div style="border:1px solid #2a5d78;border-radius:8px;padding:12px;margin:10px 0;max-width:520px"><b>${esc(d.brand)}</b> <span style="opacity:.6">${esc((d.channelNames || []).join(', '))} · ${esc(d.status)}</span><div style="white-space:pre-wrap;margin:8px 0">${esc(String(d.text || '').slice(0, 300))}</div>${d.status === 'pending' ? `<a style="color:#7fe3ff" href="/social-approve?id=${esc(d.id)}&k=${socSig(d.id)}">Review / approve</a>` : ''}</div>`;
  const pend = l.filter(d => d.status === 'pending'), rest = l.filter(d => d.status !== 'pending').slice(0, 10);
  socPage(res, 'Social drafts', `<h2 style="margin-top:0">Social drafts waiting: ${pend.length}</h2>${pend.map(row).join('') || '<p>No drafts waiting. If you expected one, it may have been lost in a redeploy; ask Jarvis to make it again.</p>'}${rest.length ? '<h3>Recent</h3>' + rest.map(row).join('') : ''}<p><a style="color:#7fe3ff" href="/">Back to Jarvis</a></p>`);
});
// Alert button target: signed, watch-only (never places a buy).
app.get('/watch-add', async (req, res) => {
  const sym = String(req.query.s || '').toUpperCase().replace(/[^A-Z.\-]/g, '').slice(0, 12), k = String(req.query.k || '');
  // A one-tap confirmation, not a page to read: success closes the tab on its own (back to the alert app); a "Back to Jarvis" button opens the app if Chrome keeps the tab.
  const app_ = 'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=app.jarvis.hud;end';
  const page = (t, ok) => res.status(ok ? 200 : 400).send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${ok ? 'Added' : 'Not added'}</title><body style="font-family:system-ui;background:#02060c;color:#cfefff;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center;padding:16px"><div><h2 style="color:#3fe0ff">${ok ? '&#10003; Added to watch list' : 'Not added'}</h2><p>${t}</p><p><a style="display:inline-block;padding:12px 22px;border:1px solid #3fe0ff;border-radius:10px;color:#3fe0ff;text-decoration:none" href="${app_}">Back to Jarvis</a></p></div>${ok ? `<script>setTimeout(()=>{location.replace("${app_}")},500)</script>` : ''}`);
  const want = watchSig(sym);
  if (!sym || k.length !== want.length || !crypto.timingSafeEqual(Buffer.from(k), Buffer.from(want))) return page('Bad or expired link.', false);
  try {
    const r = String(await handlers.signal_watch({ action: 'add', symbol: sym })), ok = r.startsWith('Watching');
    console.log(`watch-add ${sym}: ${r.slice(0, 160)} | crypto list: ${(state.watchlist || []).join(',')}`);
    const nm = (r.match(/^Watching ([A-Z0-9.\-]+)(?: \(([^)]+)\))?/) || [])[1] || sym, full = (r.match(/^Watching [A-Z0-9.\-]+ \(([^)]+)\)/) || [])[1];
    return page(ok ? `${nm}${full ? ' (' + full.replace(/[<>&]/g, '') + ')' : ''} is on the watch list. Nothing was bought.` : r.replace(/[<>&]/g, ''), ok);
  } catch (e) { return page('Could not add it.', false); }
});
// The shop iPhone's Shortcut: token in the URL instead of the PIN cookie.
const outboxOk = req => String(req.query.token || '') === state.outboxToken;
app.get('/api/outbox', (req, res) => {
  if (!outboxOk(req)) return res.status(401).json({ error: 'bad token' });
  const due = state.followups.filter(f => f.status === 'approved');
  due.forEach(f => { f.status = 'sending'; f.pickedAt = Date.now(); }); saveState();
  res.json({ count: due.length, messages: due.map(f => ({ id: f.id, name: f.customer, text: f.text })) });
});
// Tasker -> Jarvis: Google Maps navigation notification (token in the URL, same token as the outbox). Read-only.
app.all('/api/nav', (req, res) => {
  if (!outboxOk(req)) return res.status(401).json({ error: 'bad token' });
  res.json(navUpdate({ ...req.query, ...(req.body && typeof req.body === 'object' ? req.body : {}) }));
});
app.get('/api/nav-setup', (req, res) => { // PIN-protected (after the auth middleware): shows the URL + Tasker steps
  const url = `${req.protocol}://${req.get('host')}/api/nav?token=${state.outboxToken}`;
  res.json({ url, status: state.nav || null, steps: [
    'Tasker > Profiles > + > Event > UI > Notification. Owner Application: Maps. (Leave Title/Text blank.)',
    'Task: HTTP Request, Method POST, URL = the url above, Headers: Content-Type: application/json, Body: {"title":"%antitle","text":"%antext","sub":"%ansubtext","big":"%anbigtext"}',
    'Android: Settings > Apps > Tasker > Notifications access must be ON for Tasker to see other apps\' notifications.',
    'Optional second profile: same event with Text matching *arrived*; the same task works, Jarvis detects "arrived" in the text.'] });
});
app.all('/api/outbox/:id/sent', (req, res) => {
  if (!outboxOk(req)) return res.status(401).json({ error: 'bad token' });
  const f = state.followups.find(x => x.id === req.params.id); if (!f) return res.status(404).end();
  const failed = /fail|notfound|missing/i.test(String(req.query.status || ''));
  f.status = failed ? 'failed' : 'sent'; f.sentAt = Date.now(); saveState();
  broadcast({ type: 'activity', text: failed ? `Follow-up to ${f.customer} NOT sent (no matching contact on the shop phone)` : `Follow-up sent to ${f.customer}` });
  res.json({ ok: true });
});
// picked up but never confirmed within 2 hours: put it back so the next run retries
setInterval(() => { let c = false; for (const f of state.followups) if (f.status === 'sending' && Date.now() - f.pickedAt > 2 * 3600e3) { f.status = 'approved'; c = true; } if (c) saveState(); }, 10 * 60_000);
const PUBLIC_FILES = /^\/(manifest\.webmanifest|sw\.js|icons\/[\w.-]+\.png|m\/[\w-]{8,40}\.(jpg|mp4))$/;
// ---------- Companion Jarvis (partner + kids): own name, personality and lights; private link, no PIN (see companions.js) ----------
const COMPANIONS = companionsMod.make({ state, saveState, app, express, talk, cfg: TALK, model: () => talkModel(), addSpend, overBudget, lights: () => LIGHTS, push: (...a) => push(...a), base: () => publicBase(), publicDir: path.join(__dirname, 'public') });
Object.assign(handlers, COMPANIONS.handlers);
setTimeout(() => COMPANIONS.seed().catch(e => console.warn('companion seed failed: ' + e.message)), 20000);   // after the push channels are ready
// ---------- Family locations (Jarvis mini, phase 1) ----------
// Each family member runs OwnTracks (free iPhone/Android app, HTTP mode) pointed at /api/ot?k=<their token>. No PIN cookie on that route (the phone app has none):
// the per-person token is the key. Fixes land in state.family.kids[id]; a saved place entered/left for 2 fixes in a row pings the Owner (title "Family: ...").
// Each person can switch sharing off in the app; the HUD/tool show the age of the last fix, never a guess.
state.family ||= { kids: {} };
const famKey = n => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20);
const famAgo = at => { const m = Math.round((Date.now() - at) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };
const famPlaceName = k => { const l = k.loc; if (!l) return null; const pl = placeFor({ lat: l.lat, lon: l.lon }, k.place ? placeKey(k.place) : ''); return pl ? pl.name : null; };
function famFix(kid, o) {
  const lat = Number(o.lat), lon = Number(o.lon); if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const acc = Number(o.acc) || 0, now = Date.now();
  kid.loc = { lat: +lat.toFixed(5), lon: +lon.toFixed(5), at: (Number(o.tst) ? Number(o.tst) * 1000 : now), acc, batt: Number.isFinite(Number(o.batt)) ? Number(o.batt) : (kid.loc?.batt ?? null), mph: Number.isFinite(Number(o.vel)) ? Math.round(Number(o.vel) * 0.621) : 0 };
  (kid.hist ||= []).push({ lat: kid.loc.lat, lon: kid.loc.lon, at: kid.loc.at }); kid.hist = kid.hist.slice(-60);
  if (acc > 200) return;   // too fuzzy to call a place
  const nm = famPlaceName(kid), cur = kid.place || null;
  if ((nm || null) === cur) { kid.cand = null; return; }
  if (kid.cand?.to === (nm || null)) kid.cand.n++; else kid.cand = { to: nm || null, n: 1 };
  if (kid.cand.n < 2) return;
  kid.cand = null; const from = cur; kid.place = nm || null; kid.since = now;
  (kid.events ||= []).push({ at: now, from, to: kid.place }); kid.events = kid.events.slice(-30);
  if (kid.notify === false) return;
  const msg = kid.place ? `${kid.name} arrived at ${kid.place}.` : `${kid.name} left ${from}.`;
  push(kid.place ? `Family: ${kid.name} arrived` : `Family: ${kid.name} left`, msg).catch(() => {});
}
app.post('/api/ot', (req, res) => {
  const tok = String(req.query.k || ''), kid = Object.values(state.family.kids).find(x => x.token && x.token === tok);
  if (!kid) return res.status(401).json([]);
  const b = req.body || {};
  try { if (b._type === 'location' && kid.sharing !== false) { famFix(kid, b); saveState(); } } catch (e) { console.warn('family fix failed: ' + e.message); }
  res.json([]);   // OwnTracks expects a JSON array (commands/cards for the phone)
});
// HELP ("get dad"): the family member's phone (iPhone Shortcut / Jarvis mini) POSTs here. Sends the Owner an EMERGENCY alert (Pushover priority 2: loud, repeats until he
// acknowledges, ignores silent/Do Not Disturb) with who, a map link, street address, moving or not, accuracy and battery. It never dials 911 by itself; he decides, and the
// alert carries the address to read to the dispatcher. ?test=1 sends a harmless test line instead.
const helpLast = new Map();
async function revGeo(lat, lon) {
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/reverse?' + new URLSearchParams({ lat, lon, format: 'jsonv2', zoom: '18', addressdetails: '0' }), { headers: { 'User-Agent': 'Jarvis-personal-assistant/1.0' }, signal: AbortSignal.timeout(5000) });
    const j = r.ok ? await r.json() : null; return j?.display_name ? String(j.display_name).replace(/, United States$/, '') : '';
  } catch { return ''; }
}
app.post('/api/help', async (req, res) => {
  const tok = String(req.query.k || ''), kid = Object.values(state.family.kids).find(x => x.token && x.token === tok);
  if (!kid) return res.status(401).json({ ok: false });
  const b = req.body || {}, test = String(req.query.test || b.test || '') === '1', now = Date.now();
  if (!test && now - (helpLast.get(kid.name) || 0) < 45000) return res.json({ ok: true, repeat: true });   // a double tap does not send two alert storms
  helpLast.set(kid.name, now);
  res.json({ ok: true });   // answer the phone at once; the rest can take a few seconds
  try {
    let lat = Number(b.lat), lon = Number(b.lon), acc = Number(b.acc) || null, fresh = 'now';
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { const l = kid.loc; if (l) { lat = l.lat; lon = l.lon; acc = l.acc || null; fresh = famAgo(l.at); } else { lat = NaN; } }
    const have = Number.isFinite(lat) && Number.isFinite(lon);
    const mph = Number.isFinite(Number(b.speed_mph)) ? Math.round(Number(b.speed_mph)) : Number.isFinite(Number(b.speed)) && Number(b.speed) >= 0 ? Math.round(Number(b.speed) * 2.237) : (kid.loc && now - kid.loc.at < 3 * 60e3 ? kid.loc.mph : null);
    const batt = Number.isFinite(Number(b.batt)) ? Number(b.batt) : kid.loc?.batt ?? null;
    const addr = have ? await revGeo(lat, lon) : '';
    const near = have ? placeFor({ lat, lon }, '') : null;
    const move = mph == null ? 'movement unknown' : mph >= 8 ? `DRIVING / MOVING about ${mph} mph` : 'not moving';
    const lines = [
      `${kid.name} ${kid.adult ? 'needs help' : 'needs you'}${b.note ? ': "' + String(b.note).slice(0, 120) + '"' : ''}.`,
      have ? `${addr || 'Address not found'} (${lat.toFixed(5)}, ${lon.toFixed(5)}${acc ? ', within ' + Math.round(acc) + ' m' : ''}${fresh !== 'now' ? ', last fix ' + fresh : ''}).` : 'No location available from the phone.',
      near ? `At/near your saved place: ${near.name}.` : '',
      `${move}.${batt != null ? ' Phone battery ' + batt + '%.' : ''}`,
      kid.phone ? `Call ${kid.name}: ${kid.phone}.` : '',
      'Jarvis did NOT call 911. If you do, the address above is what to tell them.'
    ].filter(Boolean).join(' ');
    const link = have ? `https://maps.google.com/?q=${lat},${lon}` : undefined;
    (state.family.helpLog ||= []).push({ at: now, who: kid.name, lat: have ? lat : null, lon: have ? lon : null, mph, test }); state.family.helpLog = state.family.helpLog.slice(-20); saveState();
    broadcast({ type: 'activity', text: (test ? 'HELP TEST: ' : 'HELP: ') + lines });
    if (clients.size) { remember('jarvis', lines); broadcast({ type: 'say', text: (test ? 'Test. ' : 'Sir, ') + lines.slice(0, 300), speak: true }); }
    const err = test ? await push(`TEST: ${kid.name} help button`, lines, link, true) : await push(`HELP: ${kid.name}`, lines, link, true, true);
    console.log(`help ${test ? 'test ' : ''}from ${kid.name}: ${err || 'alert sent'}`);
  } catch (e) { console.warn('help failed: ' + e.message); try { await push(`HELP: ${kid.name}`, `${kid.name} pressed help but Jarvis hit an error (${String(e.message).slice(0, 80)}). Call them now.`, undefined, true, true); } catch {} }
});
// Nearby Bluetooth device NAMES (his own phone scans for ~9 s; no addresses, no connecting). Phones do not broadcast phone numbers, so names are all there is.
handlers.bluetooth_nearby = async () => {
  const r = await deviceAction('bt_scan', {}, 25000);
  let d = {}; try { d = JSON.parse(r.detail); } catch { d = { ok: false, detail: r.detail }; }
  if (!d.ok) return `Could not scan: ${d.detail || 'the phone did not answer'}. Tell him plainly.`;
  const list = (d.devices || []).sort((a, b) => b.rssi - a.rssi);
  state.btNearby = { at: new Date().toISOString(), names: list.slice(0, 30).map(x => x.name) }; saveState();
  const close = x => x.rssi >= -60 ? 'very close' : x.rssi >= -75 ? 'close' : 'far';
  return list.length ? `Bluetooth devices heard around his phone (${list.length} named, ${d.unnamed || 0} unnamed): ` + list.slice(0, 30).map(x => `${x.name} (${close(x)})`).join('; ') + '. Names only: Bluetooth cannot reveal phone numbers or owners. Read the closest few.' : `No named Bluetooth devices heard (${d.unnamed || 0} unnamed ones).`;
};
const famRows = () => Object.entries(state.family.kids).map(([id, k]) => ({ id, name: k.name, sharing: k.sharing !== false, at: k.loc?.at || null, ago: k.loc ? famAgo(k.loc.at) : 'no fix yet', lat: k.loc?.lat ?? null, lon: k.loc?.lon ?? null, place: k.place || null, since: k.since ? famAgo(k.since) : null, mph: k.loc?.mph ?? null, batt: k.loc?.batt ?? null, acc: k.loc?.acc ?? null }));
handlers.family_add = async ({ name, adult } = {}) => {
  const id = famKey(name); if (!id) return 'Need a name.';
  const k = (state.family.kids[id] ||= { name: String(name).trim().slice(0, 30), token: crypto.randomBytes(12).toString('hex') });
  k.adult = !!adult; saveState();
  const base = (publicBase() || '').replace(/\/+$/, '') || 'https://YOUR-JARVIS-URL';
  return `${k.name} added. Setup for ${k.name}'s iPhone: install OwnTracks (App Store, free), Settings > Connection > Mode "HTTP", URL ${base}/api/ot?k=${k.token} , leave user/password empty, allow Location "Always", turn Move mode on. HELP button: the same token works at ${base}/api/help?k=${k.token} (an iPhone Shortcut named "Get Dad" posts there; ask me for the steps). Send him that URL and steps. ${adult ? 'He is an adult: make sure he agrees to share before he sets it up.' : ''}`;
};
handlers.family_where = async ({ name } = {}) => {
  const rows = famRows(); if (!rows.length) return 'Nobody is set up yet. Use family_add.';
  const pick = name ? rows.filter(r => r.id === famKey(name) || r.name.toLowerCase().includes(String(name).toLowerCase())) : rows;
  if (!pick.length) return `No family member called ${name}.`;
  return pick.map(r => !r.sharing ? `${r.name}: sharing is off.` : r.lat == null ? `${r.name}: no location yet (OwnTracks not reporting).` : `${r.name}: ${r.place ? 'at ' + r.place + (r.since ? ' since ' + r.since : '') : 'out and about (' + r.lat + ', ' + r.lon + ')'}${r.mph > 3 ? ', moving about ' + r.mph + ' mph' : ''}, last fix ${r.ago}${r.batt != null ? ', phone battery ' + r.batt + '%' : ''}.`).join('\n') + '\nSay it briefly. If a fix is old, say so rather than guessing.';
};
handlers.family_set = async ({ name, notify, remove, phone } = {}) => {
  const k = state.family.kids[famKey(name)]; if (!k) return `No family member called ${name}.`;
  if (remove) { delete state.family.kids[famKey(name)]; saveState(); return `${k.name} removed.`; }
  if (phone !== undefined) { k.phone = String(phone).replace(/[^0-9+]/g, '').slice(0, 16); saveState(); return `${k.name}'s number saved for HELP alerts.`; }
  if (notify !== undefined) k.notify = !!notify; saveState(); return `${k.name}: arrive/leave alerts ${k.notify === false ? 'off' : 'on'}.`;
};
app.use((req, res, next) => {
  if (authed(req) || PUBLIC_FILES.test(req.path)) return next();
  // Claude can run and read the model test remotely with BENCH_TOKEN (set in Railway); only the bench and talk-model routes accept it.
  const BT = String(process.env.BENCH_TOKEN || '');
  if (BT.length >= 16 && /^\/api\/(bench|talk-model)$/.test(req.path) && String(req.query.token || req.headers['x-bench-token'] || '') === BT) return next();
  if (/^\/api\/(loc|say-next|signal)/.test(req.path)) { diag.lock++; diag.lockAt = Date.now(); }
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'locked' });
  res.status(401).send(loginPage('', (req.path === '/chart' || (req.path === '/' && req.query.buy)) ? safeNext(req.originalUrl) : ''));
});
app.get('/chart', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'chart.html')));
app.get('/api/chart', async (req, res) => {
  try {
    const y = chart.ySymbol(req.query.s); if (!y) return res.status(400).json({ error: 'Unknown symbol.' });
    const tf = ['5m', '15m', '1h', '1d', '1w'].includes(req.query.tf) ? req.query.tf : '1d';
    const b = await chart.bars(y, tf), px = b[b.length - 1].c;
    res.json({ symbol: y, tf, bars: b.slice(-120), price: px, ...chart.levels(b, px) });
  } catch (e) { res.status(502).json({ error: String(e.message || e).slice(0, 200) }); }
});
app.use(express.static(path.join(__dirname, 'public'), { setHeaders: (res, p) => { if (/\.(html|js|css)$/i.test(p)) res.setHeader('Cache-Control', 'no-cache'); } }));   // always revalidate: the app must never run an old script

app.get('/api/config', (_req, res) => {
  res.json({
    name: process.env.JARVIS_NAME || 'JARVIS',
    wakeWord: (process.env.WAKE_WORD || 'jarvis').toLowerCase(),
    userTitle: process.env.USER_TITLE || 'sir',
    wakeThreshold: process.env.WAKE_THRESHOLD || '0.6',   // on-device "Hey Jarvis" score needed while music plays (Android app only)
    elevenlabs: Boolean(process.env.FISH_API_KEY || process.env.ELEVENLABS_API_KEY),
    voiceProvider: process.env.FISH_API_KEY ? 'FISH AUDIO' : 'ELEVENLABS'
  });
});

// Photo analysis: the HUD camera button posts a JPEG (data URL) here; the answer is spoken and shown as the "image_analysis" panel.
app.post('/api/photo', express.json({ limit: '12mb' }), async (req, res) => {
  const question = String(req.body?.question || '').trim().slice(0, 500);
  const cmd = question ? `look at this photo: ${question}` : 'look at this photo';
  const fail = (code, msg) => {
    recordFailure(cmd, msg);
    broadcast({ type: 'log', role: 'system', text: 'Photo analysis failed: ' + msg });
    broadcast({ type: 'say', text: msg, speak: true });
    res.status(code).json({ error: msg });
  };
  const ce = String(req.body?.clientError || '').trim().slice(0, 300);
  if (ce) return fail(400, ce.replace(/\.?$/, ', sir.'));
  const img = parseDataUrl(req.body?.image);
  if (!img) return fail(400, 'I did not receive a usable photo, sir. Please try again.');
  if (img.bytes > MAX_IMAGE_BYTES) return fail(413, 'That photo is too large to send, sir. Try again.');
  const block = overBudget('talk'); if (block) return fail(429, block);
  broadcast({ type: 'state', state: 'thinking' });
  broadcast({ type: 'log', role: 'user', text: question ? `[photo] ${question}` : '[photo]' });
  try {
    const r = await analyzePhoto({ image: req.body.image, question });
    const s2 = addSpend(r.cost, 'talk');
    state.panels.image_analysis = { id: 'image_analysis', title: r.title, body: r.details || r.spoken, updatedAt: new Date().toISOString() };
    saveState();
    broadcast({ type: 'panels', panels: state.panels });
    broadcast({ type: 'spend', turn: r.cost, today: s2.usd, limit: DAILY_BUDGET });
    remember('user', '[sent a photo]' + (question ? ' ' + question : '')); remember('jarvis', r.spoken);
    broadcast({ type: 'say', text: r.spoken, speak: true });
    res.json({ ok: true, spoken: r.spoken, title: r.title });
  } catch (e) {
    fail(502, /^[A-Z]/.test(e.message) ? e.message.replace(/\.?$/, ', sir.') : 'The photo analysis failed, sir.');
  }
});
// ---------- Batch upload analysis (batch.js): the ANALYZE UPLOADS button. Separate from the SOCIAL button and /media: nothing here ever becomes a post. ----------
const anyClient = () => [...clients].some(c => c.readyState === 1);
async function startBatch(id) {
  const b = batch.load(id); if (!b) return 'No such batch.';
  if (!b.items.length && !(b.clientFailed || []).length) return 'That batch has no files.';
  const block = overBudget('talk'); if (block) { broadcast({ type: 'say', text: block, speak: true, fresh: true }); return block; }
  const n = b.items.length + (b.clientFailed || []).length;
  broadcast({ type: 'state', state: 'thinking' });
  broadcast({ type: 'log', role: 'user', text: `[batch upload] ${n} file${n > 1 ? 's' : ''}${b.instruction ? ': ' + b.instruction : ''}` });
  remember('user', `[sent ${n} files for analysis]${b.instruction ? ' ' + b.instruction : ''}`);
  if (n > 1) broadcast({ type: 'say', text: `Going through all ${n} files, sir. Each one gets its own answer.`, speak: true, fresh: true });
  (async () => {
    try {
      const { results } = await batch.run(id, {
        progress: t => broadcast({ type: 'activity', text: t }),
        spend: v => { const s2 = addSpend(v, 'talk'); broadcast({ type: 'spend', turn: v, today: s2.usd, limit: DAILY_BUDGET }); },
        blocked: () => overBudget('talk')
      });
      const blocks = batch.blocks(results), line = batch.spoken(results, 'sir');
      state.panels.batch_analysis = { id: 'batch_analysis', title: `Upload analysis · ${results.length} file${results.length > 1 ? 's' : ''}`, body: blocks.join('\n\n'), updatedAt: new Date().toISOString() };
      saveState(); broadcast({ type: 'panels', panels: state.panels });
      for (const t of blocks) broadcast({ type: 'log', role: 'jarvis', text: t.replace(/\*\*/g, '') });
      for (const r of results) remember('jarvis', `[${r.name}] ${r.ok ? r.answer : 'failed: ' + r.error}`);
      for (const r of results.filter(r => !r.ok)) recordFailure(`analyze upload ${r.name}`, r.error);
      broadcast({ type: 'say', text: line, speak: true, fresh: true });
      if (!anyClient()) push('Upload analysis ready', line).catch(() => {});
    } catch (e) {
      const m = `The upload analysis failed, sir: ${e.message}`; recordFailure('analyze uploads', e.message);
      broadcast({ type: 'say', text: m, speak: true, fresh: true });
    }
  })();
  return `Analyzing ${n} file${n > 1 ? 's' : ''}.`;
}
app.post('/api/batch/file', async (req, res) => {
  try { const item = await batch.saveFile(req, String(req.query.batch || ''), String(req.query.name || '')); res.json({ ok: true, item }); }
  catch (e) { console.warn('  batch upload failed: ' + e.message); if (!res.headersSent) res.status(e.code || 400).json({ error: e.message }); }
});
// The queue from the HUD: overall instruction, a question per file, files that never made it up; run = analyze now, else wait for "analyze these uploads".
app.post('/api/batch/queue', async (req, res) => {
  const id = String(req.body?.batch || ''); let b = batch.load(id);
  const failed = (Array.isArray(req.body?.clientFailed) ? req.body.clientFailed : []).slice(0, 20).map(f => ({ name: String(f?.name || 'file').slice(0, 80), reason: String(f?.reason || 'it did not upload').slice(0, 200) }));
  if (!b && failed.length && /^[a-z0-9]{6,24}$/.test(id)) b = batch.save({ id, created: Date.now(), status: 'uploading', instruction: '', items: [] });
  if (!b) return res.status(404).json({ error: 'No files arrived for that batch.' });
  if (b.status === 'running' || b.status === 'done') return res.status(409).json({ error: 'That batch was already analyzed.' });
  b.instruction = String(req.body?.instruction || '').trim().slice(0, 1000);
  const qs = Array.isArray(req.body?.items) ? req.body.items : [];
  for (const it of b.items) { const q = qs.find(x => x && x.file === it.file); if (q) it.question = String(q.question || '').trim().slice(0, 600); }
  b.clientFailed = failed; b.status = 'queued'; batch.save(b);
  if (req.body?.run) return res.json({ ok: true, started: await startBatch(b.id) });
  broadcast({ type: 'activity', text: `${b.items.length} upload${b.items.length === 1 ? '' : 's'} queued. Say "analyze these uploads" when ready.` });
  res.json({ ok: true, queued: b.items.length });
});
app.post('/api/batch/run', async (req, res) => {
  const b = req.body?.batch ? batch.load(String(req.body.batch)) : batch.latestQueued();
  if (!b || b.status !== 'queued') return res.json({ none: true });
  res.json({ ok: true, started: await startBatch(b.id) });
});
// Voice: "analyze these uploads", "check my uploads", "what do you make of the files I sent" (the phone app also handles it before it gets here).
const BATCH_VOICE = /\b(analy[sz]e (these|the|my|those) (uploads?|files)|check (my|the|these) (uploads|files)|what do you (make|think) of (the|these|those|my) (files|uploads)|(look at|go through) (the|my|these) (uploads|files)( i sent)?|batch upload)\b/i;
async function batchAnswer(t) {
  if (!BATCH_VOICE.test(t)) return false;
  const q = batch.latestQueued();
  if (q) { remember('user', t); await startBatch(q.id); return true; }
  const last = batch.latest();
  if (last?.status === 'running') { broadcast({ type: 'say', text: 'Still working through them, sir. Each file gets its own answer when it is done.', speak: true, fresh: true }); return true; }
  if (last?.status === 'done' && last.results && Date.now() - (last.doneAt || 0) < 3 * 3600e3) {
    state.panels.batch_analysis = { id: 'batch_analysis', title: `Upload analysis · ${last.results.length} file${last.results.length > 1 ? 's' : ''}`, body: batch.blocks(last.results).join('\n\n'), updatedAt: new Date().toISOString() };
    saveState(); broadcast({ type: 'panels', panels: state.panels });
    broadcast({ type: 'say', text: batch.spoken(last.results, 'sir'), speak: true, fresh: true }); return true;
  }
  broadcast({ type: 'say', text: 'Nothing is waiting to be analyzed, sir. Tap the uploads button and pick the files.', speak: true, fresh: true });
  broadcast({ type: 'batch_pick' });
  return true;
}
Object.assign(handlers, {
  uploads_analyze: async () => {
    const q = batch.latestQueued(); if (q) return (await startBatch(q.id)) + ' Results arrive per file on their own; tell him in one short line that you are on it.';
    const last = batch.latest(); if (last?.status === 'running') return 'Already analyzing; results arrive per file on their own.';
    if (last?.status === 'done' && last.results) return 'No new uploads. Last batch results, per file:\n' + batch.blocks(last.results).join('\n\n').replace(/\*\*/g, '').slice(0, 3500);
    broadcast({ type: 'batch_pick' }); return 'Nothing uploaded for analysis. Tell him to tap the uploads button (ANALYZE UPLOADS) and pick the files.';
  }
});
setInterval(() => { try { batch.cleanup(); } catch {} }, 6 * 3600e3);

// Plain text ask (used by the safe-mode page)
app.post('/api/ask', async (req, res) => {
  const t = String(req.body?.text || '').trim().slice(0, 4000);
  if (!t) return res.status(400).json({ error: 'empty' });
  res.json({ reply: await ask(t, { spoken: false }) });
});
// Owner-facing calendar check (PIN protected like everything else): open /api/calendar-check on the phone.
app.get('/api/calendar-check', async (_req, res) => {
  const r = await cal.check();
  const lines = [
    'JARVIS CALENDAR CHECK', '',
    `Robot email (share each calendar with this): ${r.robotEmail || 'unknown'}`,
    `Calendars in Railway (GOOGLE_CALENDAR_ID): ${r.configured.join(', ') || 'NOT SET'}`, '',
    ...r.perCalendar.map(p => p.works ? `  OK   ${p.id}: ${p.events} events (14 days back to 30 ahead)` : `  FAIL ${p.id}: ${p.error}`),
    '', `Calendars the robot has in its list (${r.visibleCalendars.length}):`,
    ...r.visibleCalendars.map(c => `  - ${c.name}  |  id: ${c.id}  |  access: ${c.access}`),
    '', `Jarvis's clock says now: ${r.today} (${process.env.TZ || 'America/New_York'})`,
    ...(r.sample.length ? ['Latest events seen:', ...r.sample.map(x => '  ' + x)] : []),
    ...(r.problem ? ['', 'PROBLEM: ' + r.problem] : [])
  ];
  res.type('text/plain').send(lines.join('\n'));
});
// ---------- Places box (/places): places + the reminder / mention / question bucket ----------
app.get('/places', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'places.html')));
app.get('/family', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'family.html')));
app.get('/api/family', (_req, res) => res.json({ people: famRows(), places: state.places.map(p => ({ name: p.name, lat: p.lat, lon: p.lon, radius: p.radius || 150 })) }));
const placesView = () => {
  const here = currentPlace();
  return { places: state.places.map(p => ({ name: p.name, kind: p.kind, radius: p.radius || 150, lat: p.lat, lon: p.lon, address: p.address })),
    here: here ? here.name : null, located: !!state.location, items: state.reminders, shop: { days: SHOP_DAYS, from: SHOP_FROM, to: SHOP_TO } };
};
app.get('/api/places', (_req, res) => res.json(placesView()));
app.post('/api/places', async (req, res) => {
  const b = req.body || {}, name = String(b.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Give the place a name.' });
  let lat = Number(b.lat), lon = Number(b.lon), address;
  if (b.address) {
    try {
      const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q: b.address, format: 'json', limit: '1', countrycodes: 'us' }),
        { headers: { 'User-Agent': 'Jarvis-2.0 personal assistant (github.com/Elliot-H/Jarvis-2.0)' }, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(`lookup service answered ${r.status}`);
      const j = await r.json();
      if (!j[0]) return res.status(404).json({ error: 'Could not find that address. Try adding the town and state.' });
      lat = Number(j[0].lat); lon = Number(j[0].lon); address = j[0].display_name;
    } catch (e) { return res.status(502).json({ error: 'Address lookup failed: ' + e.message }); }
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).json({ error: 'No position: allow location on this page, or type an address.' });
  const key = placeKey(name), old = state.places.find(p => placeKey(p.name) === key);
  const radius = Number(b.radius) > 0 ? Math.min(5000, Number(b.radius)) : old?.radius || (key === 'shop' ? SHOP_RADIUS : 150);
  state.places = state.places.filter(p => placeKey(p.name) !== key);
  state.places.push({ name, lat: +lat.toFixed(5), lon: +lon.toFixed(5), radius, address,
    kind: b.home || key === 'home' ? 'home' : key === 'shop' ? 'work' : 'place' });
  if (!b.address) state.lastPlace = key;
  saveState(); res.json({ ok: true, address, ...placesView() });
});
app.patch('/api/places/:name', (req, res) => {
  const p = state.places.find(x => placeKey(x.name) === placeKey(req.params.name));
  if (!p) return res.status(404).json({ error: 'No such place.' });
  if (Number(req.body?.radius) > 0) p.radius = Math.min(5000, Number(req.body.radius));
  saveState(); res.json(placesView());
});
app.delete('/api/places/:name', (req, res) => {
  const key = placeKey(req.params.name);
  state.places = state.places.filter(p => placeKey(p.name) !== key);
  saveState(); res.json(placesView());
});
app.post('/api/items', (req, res) => {
  const it = cleanItem(req.body || {});
  if (!it.text) return res.status(400).json({ error: 'Write what Jarvis should say.' });
  const i = state.reminders.findIndex(r => r.id === it.id);
  if (i >= 0) state.reminders[i] = { ...it, lastShown: state.reminders[i].lastShown }; else state.reminders.push(it);
  saveState(); res.json(placesView());
});
app.delete('/api/items/:id', (req, res) => { state.reminders = state.reminders.filter(r => r.id !== req.params.id); saveState(); res.json(placesView()); });
// Background position reports from the Android app (every ~100 m moved, at most once a minute).
app.post('/api/loc', (req, res) => {
  diag.locAt = Date.now(); diag.locN++;
  const lat = Number(req.body?.lat), lon = Number(req.body?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return res.status(400).end();
  const moved = !state.location || Math.abs(state.location.lat - lat) > .5 || Math.abs(state.location.lon - lon) > .5;
  state.location = { lat: +lat.toFixed(4), lon: +lon.toFixed(4), at: new Date().toISOString(), tz: moved ? undefined : state.location?.tz, bg: true };
  if (moved) state.weather = undefined;
  driveFix(lat, lon, Number(req.body?.speed));
  saveState(); onMove(); presDrift();
  res.json({ ok: true, at: state.at || null });
});
// The phone reports a clue (Bluetooth device connected/disconnected). Same cookie auth as /api/loc.
app.post('/api/signal', async (req, res) => { try { res.json(await onSignal(req.body || {})); } catch (e) { console.warn('signal failed: ' + e.message); res.status(500).json({ ok: false }); } });
// The phone app's background service asks for a line to speak: text plus a Jarvis-voice clip when Fish works (the app falls back to the phone's own voice).
app.get('/api/say-next', async (_req, res) => {
  diag.pollAt = Date.now();
  const it = sayQ.find(x => !x.taken && Date.now() - x.at < 85000); if (!it) return res.json({});
  it.taken = true; setTimeout(() => { const i = sayQ.indexOf(it); if (i >= 0) sayQ.splice(i, 1); }, 120000);
  let clip = ''; try { if (await sayClipFile(it.text)) clip = `/api/say-clip/${it.id}.mp3`; } catch {}
  if (it.ask) { const h = (state.held || []).find(x => x.q && x.text === it.text); if (h) { h.spoken = Date.now(); saveState(); } }   // spoken aloud already: opening the app must not ask it again
  console.log(`  speaking on the phone${it.ask ? ' (question, then opens the app to listen)' : ''}: ${it.text}`); res.json({ id: it.id, text: it.text, clip, ask: !!it.ask });
});
app.get('/api/say-clip/:id.mp3', (req, res) => { const it = sayQ.find(x => x.id === req.params.id); const f = it && alertFile(it.text); if (!f || !fs.existsSync(f)) return res.status(404).end(); res.type('audio/mpeg').sendFile(f); });
app.get('/followups', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'followups.html')));
app.get('/api/followups', (req, res) => res.json({ items: state.followups.slice().reverse(), reviewLink: state.reviewLink || '', template: state.followupTemplate || '',
  days: FOLLOWUP_DAYS, outboxUrl: `${req.protocol}://${req.get('host')}/api/outbox?token=${state.outboxToken}`, sentBase: `${req.protocol}://${req.get('host')}/api/outbox/`, token: state.outboxToken }));
app.post('/api/followups', async (req, res) => {
  const b = req.body || {};
  try {
    if (b.action === 'settings') { state.reviewLink = String(b.reviewLink || '').trim().slice(0, 300) || undefined; state.followupTemplate = String(b.template || '').trim().slice(0, 500) || undefined; saveState(); }
    else if (b.action === 'draft') { const n = await draftFollowups(); saveState(); return res.json({ drafted: n }); }
    else if (b.action === 'add') await handlers.followup_add({ customer: String(b.customer || '').trim().slice(0, 40), text: b.text });
    else {
      const f = state.followups.find(x => x.id === b.id); if (!f) return res.status(404).json({ error: 'Not found' });
      if (b.text) f.text = String(b.text).slice(0, 600);
      if (b.action === 'approve') { f.status = 'approved'; f.approvedAt = Date.now(); }
      if (b.action === 'skip') f.status = 'skipped';
      if (b.action === 'retry') f.status = 'approved';
      saveState();
    }
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/depart-log', (_req, res) => res.json(state.departLog || []));
app.get('/api/stop-orders', async (_req, res) => { try { res.json(await trade.stopOrders()); } catch (e) { res.status(502).json({ error: trade.stopError(e) }); } });   // read-only; placing/amending/cancelling only via stop_propose + stop_confirm
app.get('/api/logs', (_req, res) => res.type('text/plain').send(logs.tail(300)));

// Safe mode: a bare page with no fancy code, so Jarvis can still be reached (and asked to
// fix or roll back) even if the main screen breaks.
app.get('/safe', (_req, res) => res.send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Jarvis · Safe mode</title>
<style>body{margin:0;background:#02060c;color:#cfefff;font:16px system-ui,sans-serif;padding:16px}h1{color:#ffb547;font-size:18px;letter-spacing:.2em}
#log{white-space:pre-wrap;line-height:1.45;margin:12px 0 90px}.u{color:#8fb3c4}.j{color:#8af3ff;margin-bottom:12px}
form{position:fixed;left:0;right:0;bottom:0;display:flex;gap:8px;padding:12px;background:#02060c;border-top:1px solid #3fe0ff55}
input{flex:1;font-size:16px;padding:12px;background:#041422;color:#cfefff;border:1px solid #3fe0ff55}button{padding:0 16px;background:#3fe0ff;color:#001018;border:0;font-weight:700}
a{color:#3fe0ff}</style></head><body><h1>JARVIS · SAFE MODE</h1>
<p>Plain backup screen. Try: "roll back your last change" or "check your logs and fix the main screen". <a href="/">Back to main screen</a></p>
<div id="log"></div><form id="f"><input id="t" placeholder="Type to Jarvis…" autocomplete="off"><button>SEND</button></form>
<script>
f.onsubmit=async e=>{e.preventDefault();const v=t.value.trim();if(!v)return;t.value='';
log.insertAdjacentHTML('beforeend','<div class="u"></div><div class="j">…</div>');const u=log.children[log.children.length-2],j=log.lastChild;u.textContent='You: '+v;
try{const r=await fetch('/api/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:v})});const d=await r.json();j.textContent='Jarvis: '+(d.reply||d.error)}catch(err){j.textContent='Error: '+err}
scrollTo(0,document.body.scrollHeight)};
</script></body></html>`));

// ---------- model test bench (/bench) ----------
const BENCH_BUDGET = Number(process.env.BENCH_BUDGET_USD || 1);
let bench = { running: false, progress: null, report: null, error: null };
try { bench.report = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'bench-latest.json'), 'utf8')); } catch {}
app.get('/api/bench', (_req, res) => res.json({
  running: bench.running, progress: bench.progress && { done: bench.progress.done, total: bench.progress.total, spent: bench.progress.spent },
  error: bench.error, report: bench.report, text: bench.report ? renderText(bench.report) : '',
  current: BRAIN === 'openrouter' ? talkModel() : `claude ${CHAT_MODEL}`, budget: BENCH_BUDGET
}));
app.post('/api/bench', (req, res) => {
  if (bench.running) return res.status(409).json({ error: 'already running' });
  if (!TALK.apiKey) return res.status(400).json({ error: 'Add OPENROUTER_API_KEY in Railway first.' });
  const blocked = overBudget('chat');
  if (blocked) return res.status(402).json({ error: blocked });
  const left = Math.max(0, MONTHLY_BUDGET - spendMonth().usd);
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(x => typeof x === 'string').slice(0, 12) : undefined;
  bench = { running: true, progress: { done: 0, total: 0, spent: 0 }, report: bench.report, error: null };
  let counted = 0;
  console.log(`model test started (cap $${Math.min(BENCH_BUDGET, left).toFixed(2)})`);
  runBench({ cfg: TALK, persona: readText('persona.md'), ids, budgetUsd: Math.min(BENCH_BUDGET, left),
    onProgress: p => { bench.progress = p; if (p.spent > counted) { addSpend(p.spent - counted, 'tests'); counted = p.spent; } } })
    .then(report => {
      bench.report = report;
      fs.writeFileSync(path.join(DATA_DIR, 'bench-latest.json'), JSON.stringify(report, null, 2));
      console.log(renderText(report));
    })
    .catch(e => { bench.error = String(e.message || e); console.error('model test failed', e); })
    .finally(() => { bench.running = false; });
  res.json({ started: true });
});
app.post('/api/talk-model', (req, res) => {
  const id = String(req.body?.id || '').trim();
  if (!/^[\w.-]+\/[\w.:-]+$/.test(id) && id !== '') return res.status(400).json({ error: 'bad model id' });
  state.talkModel = id || null; saveState();
  console.log(`talk model set to ${talkModel()}`);
  res.json({ model: talkModel() });
});
app.get('/bench', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'bench.html')));

// ElevenLabs text-to-speech proxy (keeps the key on the server)
// Last ElevenLabs result, in plain English, so the screen can say why the real voice isn't playing
let voiceStatus = { ok: null, reason: '', at: null };
function explainVoiceError(status, body) {
  const b = String(body || '');
  if (/unusual_activity|unusual activity/i.test(b)) return 'ElevenLabs blocked its FREE plan from the cloud server. Their paid Starter plan (about $5 a month) fixes it.';
  if (/quota_exceeded|quota/i.test(b)) return 'The ElevenLabs monthly character allowance is used up.';
  if (/voice_not_found|voice.*not.*found/i.test(b)) return 'The ElevenLabs voice ID is wrong or not in your account.';
  if (/paid_plan|subscription|upgrade/i.test(b)) return 'That ElevenLabs voice needs a paid ElevenLabs plan.';
  if (status === 401) return 'The ElevenLabs API key is wrong or was deleted.';
  return `ElevenLabs error ${status}: ${b.slice(0, 160)}`;
}
app.get('/api/brain-status', async (_req, res) => { try { res.json(await keyStatus(TALK)); } catch (e) { res.status(500).json({ error: String(e.message || e) }); } });
app.get('/api/voice-status', (_req, res) => res.json({ configured: Boolean(process.env.FISH_API_KEY || process.env.ELEVENLABS_API_KEY), ...voiceStatus }));

// Fish Audio: community "JARVIS" voice model. Used first when FISH_API_KEY is set.
function explainFishError(status, body) {
  const b = String(body || '');
  if (status === 401) return 'The Fish Audio API key is wrong or was deleted.';
  if (status === 402 || /balance|credit|payment/i.test(b)) return 'Fish Audio is out of credit. Add a few dollars at fish.audio.';
  if (status === 404 || /reference|model.*not.*found/i.test(b)) return 'The Fish Audio voice ID (FISH_VOICE_ID) was not found.';
  if (status === 429) return 'Fish Audio is rate limiting requests. Try again in a moment.';
  return `Fish Audio error ${status}: ${b.slice(0, 160)}`;
}
// Fish request with a model fallback: the chosen model (FISH_MODEL, default s1) first, then Fish's free
// model if the first one fails for anything but a bad key. Returns { r } on success or { status, body }.
const FISH_VOICE = () => process.env.FISH_VOICE_ID || 'b841fc010afe43efa1b9fb702832988d'; // community "JARVIS 1"
async function fishFetch(text, ms = 30000) {
  const models = [...new Set([process.env.FISH_MODEL || 's1', process.env.FISH_FALLBACK_MODEL || 's2.1-pro-free'])];
  let last = { status: 0, body: '' };
  for (const model of models) {
    try {
      const r = await fetch(process.env.FISH_API_URL || 'https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.FISH_API_KEY}`, 'Content-Type': 'application/json', model },
        body: JSON.stringify({ text, reference_id: FISH_VOICE(), format: 'mp3', mp3_bitrate: 128, latency: 'balanced', normalize: true }),
        signal: AbortSignal.timeout(ms)
      });
      if (r.ok) { if (model !== models[0]) console.warn(`Fish ${models[0]} failed (${last.status}); spoke with ${model}`); return { r, model }; }
      last = { status: r.status, body: await r.text() };
      console.error('Fish Audio error', model, r.status, last.body.slice(0, 300));
      if (r.status === 401) break;
    } catch (e) { last = { status: 0, body: 'Could not reach Fish Audio: ' + String(e.message || e).slice(0, 120) }; }
  }
  return last;
}
// Voice clips for the next sentence chunks are made ahead while the current one plays, so long replies have no gap between chunks.
const ttsCache = new Map();
function ttsAhead(text) {
  let e = ttsCache.get(text);
  if (!e) {
    e = { at: Date.now(), p: (async () => { const o = await fishFetch(text); if (!o.r) return { fail: o }; return { buf: Buffer.from(await o.r.arrayBuffer()), model: o.model }; })().catch(err => ({ fail: { body: String(err.message || err) } })) };
    ttsCache.set(text, e);
    for (const [k, v] of ttsCache) if (Date.now() - v.at > 300e3 || ttsCache.size > 40) ttsCache.delete(k);
  }
  return e.p.then(r => { if (r.fail) ttsCache.delete(text); return r; });
}
// Voice contingency: when Fish fails (error, timeout, empty audio) the chunk is voiced by ElevenLabs if configured, otherwise the
// app uses the phone voice. The first backup chunk carries a spoken explanation; Fish is probed in the background and, once back,
// the next primary chunk carries a one-line "restored". Clients get {type:'voice', mode} for the HUD chip.
const voiceDown = { since: 0, nextProbe: 0, said: false, restored: false };
const BACKUP_SAY = 'Sir, my primary voice service is down. I am switching to my backup voice.';
const RESTORED_SAY = 'Sir, my primary voice is restored.';
function voiceMode(m, reason) { broadcast({ type: 'voice', mode: m, reason: reason || '' }); }
function markFishDown(reason) {
  if (!voiceDown.since) { voiceDown.since = Date.now(); voiceDown.said = false; voiceDown.restored = false; voiceMode('backup', reason); }
  voiceDown.nextProbe = Date.now() + 45e3;
}
async function probeFish() {
  voiceDown.nextProbe = Date.now() + 45e3;
  const o = await fishFetch('Check.', 8000).catch(() => ({}));
  if (o.r) { await o.r.arrayBuffer().catch(() => {}); voiceDown.since = 0; voiceDown.restored = true; voiceStatus = { ok: true, reason: '', model: o.model, at: new Date().toISOString() }; voiceMode('primary'); }
}
async function fishBuf(text) {
  const o = await fishFetch(text, 15000);
  if (!o.r) return { fail: o.status ? explainFishError(o.status, o.body) : o.body };
  const buf = Buffer.from(await o.r.arrayBuffer());
  if (buf.length < 800) return { fail: 'Fish Audio returned empty audio.' };
  return { buf, model: o.model };
}
// Streams Fish audio to the client as it is made. Holds back until 800 bytes arrive so an empty/failed clip can still fall back to the backup voice.
async function fishStream(text, res) {
  const o = await fishFetch(text, 15000);
  if (!o.r) return { fail: o.status ? explainFishError(o.status, o.body) : o.body };
  const rd = o.r.body.getReader(), head = []; let n = 0;
  try {
    while (n < 800) { const { done, value } = await rd.read(); if (done) break; head.push(value); n += value.length; }
    if (n < 800) return { fail: 'Fish Audio returned empty audio.' };
    res.setHeader('Content-Type', 'audio/mpeg'); res.setHeader('X-Voice', 'primary');
    for (const c of head) res.write(c);
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (!res.write(value)) await new Promise(r => res.once('drain', r)); }
    res.end();
    return { streamed: true, model: o.model };
  } catch (e) {
    try { rd.cancel(); } catch {}
    if (res.headersSent) { try { res.end(); } catch {} return { streamed: true, model: o.model }; }   // cut off mid-clip: end what was sent
    return { fail: 'Fish Audio stream failed: ' + String(e.message || e).slice(0, 120) };
  }
}
async function elBuf(text) {
  const key = process.env.ELEVENLABS_API_KEY; if (!key) return null;
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${process.env.ELEVENLABS_VOICE_ID || 'onwK4e9ZLuTAKqWW03F9'}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5', voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.15 } }),
      signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) { console.error('ElevenLabs backup error', r.status, (await r.text()).slice(0, 200)); return null; }
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length < 800 ? null : buf;
  } catch (e) { console.error('ElevenLabs backup failed', String(e.message || e)); return null; }
}
app.get('/api/voice-announce', (_req, res) => { const first = voiceDown.since && !voiceDown.said; if (first) voiceDown.said = true; res.json({ down: !!voiceDown.since, say: first ? BACKUP_SAY : '' }); });
async function fishTts(text, res, prefetch) {
  const down = () => voiceDown.since && Date.now() < voiceDown.nextProbe;
  if (prefetch) { if (!down()) await ttsAhead(text); return res.status(204).end(); }
  const send = (buf, m, model) => { voiceStatus = { ok: m === 'primary', reason: m === 'primary' ? '' : (voiceStatus.reason || ''), model, at: new Date().toISOString() }; res.setHeader('Content-Type', 'audio/mpeg'); res.setHeader('X-Voice', m); return res.end(buf); };
  if (voiceDown.since && Date.now() >= voiceDown.nextProbe) probeFish().catch(() => {});
  if (!down()) {
    let r = null;
    if (!voiceDown.restored && ttsCache.has(text)) { const c = await ttsAhead(text); if (c.buf) r = c; }
    if (!r) {   // not made ahead: stream it, so the phone starts playing on the first audio instead of waiting for the whole clip
      const say = voiceDown.restored; r = await fishStream(say ? RESTORED_SAY + ' ' + text : text, res);
      if (r.streamed) { if (say) voiceDown.restored = false; if (voiceDown.since) { voiceDown.since = 0; voiceMode('primary'); } voiceStatus = { ok: true, reason: '', model: r.model, at: new Date().toISOString() }; return; }
      if (res.headersSent) return res.end();
    }
    if (r.buf) { if (voiceDown.since) { voiceDown.since = 0; voiceMode('primary'); } return send(r.buf, 'primary', r.model); }
    voiceStatus = { ok: false, reason: r.fail, at: new Date().toISOString() };
    markFishDown(r.fail);
  }
  // Primary is down: back up this chunk with ElevenLabs; the first one explains the switch out loud.
  const lead = !voiceDown.said ? BACKUP_SAY + ' ' : '';
  const b = await elBuf((lead + text).slice(0, 2500));
  if (b) { if (lead) voiceDown.said = true; return send(b, 'backup', 'elevenlabs'); }
  res.status(502).end();   // the app voices this chunk and the rest of the reply with the phone's own speech
}
// Jarvis's own voice check: a real 1-word Fish request, so he can say exactly why the voice is off.
handlers.voice_check = async () => {
  if (!process.env.FISH_API_KEY) return 'FISH_API_KEY is missing from Railway Variables, so the phone voice is used. Only the user can add it (fish.audio/app/api-keys, then Railway Variables).';
  const out = await fishFetch('Check.');
  if (out.r) { await out.r.arrayBuffer().catch(() => {}); voiceStatus = { ok: true, reason: '', model: out.model, at: new Date().toISOString() }; return `Fish Audio JARVIS voice works (model ${out.model}). If the user still hears the phone voice, tell him to fully close and reopen the app.`; }
  const why = out.status ? explainFishError(out.status, out.body) : out.body;
  voiceStatus = { ok: false, reason: why, at: new Date().toISOString() };
  return `The JARVIS voice is failing: ${why} This is an account problem you cannot fix in code; tell the user exactly this.`;
};

// Jarvis notification clip for the phone (ntfy custom sound). Made once with the Fish JARVIS voice, then cached.
const ALERT_LINE = () => process.env.ALERT_LINE || `Pardon the interruption, ${process.env.USER_TITLE || 'sir'}. You have a new alert. I'm sure you're busy, but you asked me to alert you to any important news.`;
// The cache file name includes a hash of the line, so changing the wording always makes a fresh clip.
const alertFile = line => path.join(DATA_DIR, `alert-sound-${crypto.createHash('sha1').update(line).digest('hex').slice(0, 8)}.mp3`);
app.get('/api/alert-sound.mp3', async (req, res) => {
  try {
    const line = String(req.query.text || ALERT_LINE()).slice(0, 200);
    const file = alertFile(line);
    if (req.query.remake !== undefined || !fs.existsSync(file)) {
      if (!process.env.FISH_API_KEY) return res.status(503).type('text/plain').send('FISH_API_KEY is not set in Railway.');
      const out = await fishFetch(line);
      if (!out.r) return res.status(502).type('text/plain').send('Could not make the clip: ' + (out.status ? explainFishError(out.status, out.body) : out.body));
      fs.writeFileSync(file, Buffer.from(await out.r.arrayBuffer()));
    }
    res.setHeader('Content-Disposition', 'attachment; filename="jarvis-alert.mp3"');
    res.type('audio/mpeg').sendFile(file);
  } catch (e) { res.status(500).type('text/plain').send(String(e.message || e)); }
});

// Filler lines: an instant acknowledgement when a command lands, and "still working" updates during long jobs.
// Made once with the Fish JARVIS voice, cached on disk, and preloaded by the app so they play with no delay.
const FILLERS = () => {
  const t = process.env.USER_TITLE || 'sir';
  return {
    wake: { generic: [`Yes, ${t}?`] }, // instant answer to "Hey Jarvis" so he knows Jarvis is listening
    ack: {
      generic: [`Right away, ${t}.`, 'Give me just one moment.', 'Okay, let me find out.', 'Give me just a minute.', "I'm working on it right now.",
        'Just one second, please.', `On it, ${t}.`, 'Certainly. One moment.', 'Let me take a look.', `Very good, ${t}. Give me a second.`],
      calendar: ['Let me check your calendar.', `Pulling up your schedule, ${t}.`, 'One moment, checking the calendar.'],
      weather: ['Let me check the forecast.', 'One moment, checking the weather.', `Checking the sky for you, ${t}.`],
      crypto: ['Let me check the markets.', `Scanning the market now, ${t}.`, 'One moment, checking the coins.'],
      lookup: ['Let me look that up.', `Searching for that now, ${t}.`, 'One moment, I will find out.'],
      music: [`Getting the music going, ${t}.`, 'Starting your tunes now.', 'Let me get that playing for you.', `Music coming up, ${t}.`],
      action: [`Certainly, ${t}. Making that change.`, 'On it. Taking care of that now.', 'One moment while I handle that.']
    },
    progress: {
      generic: ["Okay, I've found the data.", 'Got it. Just pulling it together now.', `I have what I need, ${t}. One more moment.`,
        'Found it. Putting it together now.', 'Okay, this is coming together.', 'Good, I have it. Just organizing it.'],
      calendar: ['Okay, I have your appointments. Just organizing them.', 'Got the schedule. One moment.'],
      weather: ['Got the forecast. Just putting it together.', 'I have the weather. One moment.'],
      crypto: ['Okay, I have the numbers. Just reading them.', 'Got the market data. One moment.'],
      lookup: ['Okay, I found something. Reading it now.', 'I have a few results. Picking the best one.'],
      music: ['Connecting the speaker and lining up the music.', 'Almost there, getting the music started.'],
      action: ['Almost done with that.', 'That is going through. One moment.']
    },
    still: {
      generic: ["Still working on it, ${t}.", 'This is taking a little longer than expected. Bear with me.', 'Almost there.',
        "Still digging. Thank you for your patience.", "I'm still on it. Just a bit longer.",
        'Nearly done. One more moment.', 'Bear with me, this one takes a minute.', 'Still gathering everything, one moment.'].map(l => l.replace('${t}', t))
    }
  };
};
app.get('/api/fillers', (req, res) => {
  const f = FILLERS(); const out = {};
  for (const k of Object.keys(f)) { out[k] = {}; for (const g of Object.keys(f[k])) out[k][g] = f[k][g].map((_, i) => `/api/filler/${k}/${g}/${i}.mp3`); }
  res.json(out);
});
app.get('/api/filler/:kind/:group/:n.mp3', async (req, res) => {
  try {
    const line = FILLERS()[req.params.kind]?.[req.params.group]?.[Number(req.params.n)];
    if (!line) return res.status(404).end();
    const file = path.join(DATA_DIR, `filler-${crypto.createHash('sha1').update(line).digest('hex').slice(0, 10)}.mp3`);
    if (!fs.existsSync(file)) {
      if (!process.env.FISH_API_KEY) return res.status(204).end();
      const out = await fishFetch(line);
      if (!out.r) return res.status(502).end();
      fs.writeFileSync(file, Buffer.from(await out.r.arrayBuffer()));
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('audio/mpeg').sendFile(file);
  } catch { res.status(500).end(); }
});

// Instant acknowledgement that repeats the gist of what he just said ("Connecting the speaker and getting your tunes going, sir.").
// A tiny, cheap model call plus the JARVIS voice; the page plays it while the real answer is still being worked out.
let ackDay = '', ackCount = 0;
app.post('/api/ack', async (req, res) => {
  try {
    const text = String(req.body?.text || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!text || !process.env.FISH_API_KEY || !TALK.apiKey || overBudget('talk')) return res.status(204).end();
    const day = new Date().toISOString().slice(0, 10);
    if (ackDay !== day) { ackDay = day; ackCount = 0; }
    if (++ackCount > Number(process.env.ACK_DAILY_MAX || 400)) return res.status(204).end();
    const t = process.env.USER_TITLE || 'sir';
    const r = await talk({
      cfg: { ...TALK, model: process.env.ACK_MODEL || talkModel(), reasoning: 'none' },
      system: `You are JARVIS. The user has just made a request and you are about to start on it. Say ONE short spoken acknowledgement, 6 to 14 words, that repeats the gist of what he asked in your own words, in a calm British butler tone, ending with "${t}" where it fits. Examples: "Connecting the speaker and getting your tunes going, ${t}." / "Checking tomorrow's forecast for Harrington now." / "Looking up Kicker twelve inch subs for you, ${t}." Rules: do not answer the request, do not state results, do not promise an outcome, do not ask a question, no links, plain words only. If the message is only chit-chat or a thank-you, reply with exactly: NONE`,
      prompt: text, tools: [], webSearch: false, maxTokens: 60, budgetUsd: 0.01, maxRounds: 1,
      run: async () => 'Done.'
    });
    addSpend(r.cost, 'talk');
    const line = String(r.text || '').replace(/["\n]/g, ' ').trim();
    if (r.error || !line || /^none\b/i.test(line) || line.split(/\s+/).length > 22) return res.status(204).end();
    const out = await fishFetch(line);
    if (!out.r) return res.status(502).end();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Ack-Text', encodeURIComponent(line));
    const ackBuf = Buffer.from(await out.r.arrayBuffer()), ackId = crypto.randomBytes(6).toString('hex');
    ackClips.set(ackId, ackBuf); setTimeout(() => ackClips.delete(ackId), 120000); // the phone app replays it by URL on its own audio route
    res.setHeader('X-Ack-Id', ackId); res.setHeader('Access-Control-Expose-Headers', 'X-Ack-Id, X-Ack-Text');
    res.type('audio/mpeg').send(ackBuf);
  } catch { res.status(500).end(); }
});
const ackClips = new Map();
app.get('/api/ack-clip/:id.mp3', (req, res) => { const b = ackClips.get(req.params.id); if (!b) return res.status(404).end(); res.setHeader('Cache-Control', 'no-store'); res.type('audio/mpeg').send(b); });

app.all('/api/tts', async (req, res) => {
  const key = process.env.ELEVENLABS_API_KEY;
  const text = silentActive() || muteActive() ? '' : String(req.body?.text || req.query?.text || '').slice(0, 2500);
  if (process.env.FISH_API_KEY && text) return fishTts(text, res, req.query?.prefetch === '1');
  if (!key || !text) return res.status(204).end();
  const voice = process.env.ELEVENLABS_VOICE_ID || 'onwK4e9ZLuTAKqWW03F9'; // "Daniel" – calm, polished British male
  try {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/stream?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5',
        voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.15 }
      })
    });
    if (!r.ok) {
      const body = await r.text();
      voiceStatus = { ok: false, reason: explainVoiceError(r.status, body), at: new Date().toISOString() };
      console.error('ElevenLabs error', r.status, body.slice(0, 300));
      return res.status(502).end();
    }
    voiceStatus = { ok: true, reason: '', at: new Date().toISOString() };
    res.setHeader('Content-Type', 'audio/mpeg');
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (e) {
    console.error('TTS failed', e);
    voiceStatus = { ok: false, reason: 'Could not reach ElevenLabs: ' + String(e.message || e).slice(0, 120), at: new Date().toISOString() };
    res.status(502).end();
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, verifyClient: ({ req }) => authed(req) || LIGHTS.isNode(req) });
const shellyWss = new WebSocketServer({ noServer: true });
// One upgrade dispatcher: /ws is the HUD and the Pi node; /shelly/<JARVIS_NODE_TOKEN> is a Shelly plug connecting out (no headers possible, so the token is in the path).
server.on('upgrade', (req, socket, head) => {
  const p = String(req.url || '').split('?')[0];
  if (p === '/ws') wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  else if (p.startsWith('/shelly/') && LIGHTS.shellyTokenOk(req.url)) shellyWss.handleUpgrade(req, socket, head, ws => LIGHTS.attachShelly(ws));
  else { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); }
});

const BUILD_ID = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.RAILWAY_DEPLOYMENT_ID || String(Date.now())).slice(0, 12);
wss.on('connection', (ws, req) => {
  if (LIGHTS.isNode(req)) return LIGHTS.attach(ws);   // Jarvis Node (Pi lights/clapper): its own protocol, never a HUD screen
  clients.add(ws);
  try { ws.send(JSON.stringify({ type: 'build', id: BUILD_ID })); } catch {}
  ws.send(JSON.stringify({ type: 'silent', on: silentActive(), until: silentUntil() }));
  ws.send(JSON.stringify({ type: 'mute', on: muteActive() }));
  if (freshBoot) setTimeout(() => { if (freshBoot) { freshBoot = false; lastBackup = ''; saveState(); } }, 8000);   // no restore came: phone has no backup, start fresh
  if (state.backupStamp) ws.send(JSON.stringify({ type: 'backup', data: { ...backupOf(), stamp: state.backupStamp } }));
  ws.send(JSON.stringify({ type: 'stats', stats: state.stats }));
  ws.send(JSON.stringify({ type: 'panels', panels: state.panels }));
  if (watch.holdings) ws.send(JSON.stringify(holdingsOut()));
  if (elisSwing20.lastHud()) ws.send(JSON.stringify(elisSwing20.lastHud()));   // Elis: his own $3,000 book (Prime swing rule)
  ws.send(JSON.stringify(watchlistMsg()));
  ws.send(JSON.stringify({ type: 'state', state: busy ? 'thinking' : 'idle' }));
  ws.on('close', () => { clients.delete(ws); deviceClients.delete(ws); });
  ws.on('message', async raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'mute_off' && muteActive()) { const n = state.mute.heard || 0; setMute(false); const r = `I'm back, sir.${n ? ` I logged ${n} message${n === 1 ? '' : 's'} while silent.` : ''}`; remember('jarvis', r); broadcast({ type: 'say', text: r, speak: true }); return; }   // the Owner tapped the mic: that always ends mute mode
    if (msg.type === 'ping') { try { ws.send('{"type":"pong"}'); } catch {} return; }
    if (msg.type === 'restore' && msg.data && (freshBoot || Number(msg.data.stamp) > (state.backupStamp || 0))) {
      freshBoot = false;
      const keep = { watchlist: state.watchlist || [], sigWatch: state.sigWatch || [], coinIds: state.coinIds || {} };   // adds made on the server since the phone last synced (alert taps while the app was closed)
      for (const k of BACKUP_KEYS) if (msg.data[k] !== undefined) state[k] = msg.data[k];
      state.watchlist = [...new Set([...(state.watchlist || []), ...keep.watchlist])].slice(-25);
      state.sigWatch = [...(state.sigWatch || []), ...keep.sigWatch.filter(w => !(state.sigWatch || []).some(x => x.symbol === w.symbol))].slice(-20);
      state.coinIds = { ...keep.coinIds, ...(state.coinIds || {}) }; for (const [k2, v] of Object.entries(state.coinIds)) crypto_.learnCoin(k2, v);
      state.backupStamp = Number(msg.data.stamp); lastBackup = JSON.stringify(backupOf());
      try { writeStateFile(); } catch {}
      state.watchlist = [...new Set((state.watchlist || []).map(i => (i === 'night' || i === 'midnight') ? 'midnight-3' : i))]; console.log('  restored memory from the phone backup'); ensureSeedPlaces(); broadcast(watchlistMsg(true));
    }
    if (msg.type === 'silent_on') {   // the HUD caught "stop listening" / "go silent" itself and already shut its mic: turn silent mode on everywhere
      if (!silentActive()) setSilent(true); else broadcast({ type: 'silent', on: true, until: silentUntil() });
      const tx = String(msg.text || '').slice(0, 200); if (tx) { broadcast({ type: 'log', role: 'user', text: tx }); remember('user', tx); }
      remember('jarvis', SILENT_ON_REPLY); broadcast({ type: 'say', text: SILENT_ON_REPLY, speak: false });
    }
    if (msg.type === 'silent_off' && state.silent) { setSilent(false); const r = 'Silent mode off. Voice and phone alerts are back on, sir.'; remember('jarvis', r); broadcast({ type: 'say', text: r, speak: true }); }
    if (msg.type === 'hello' && msg.device) { deviceClients.add(ws); setTimeout(() => obdNudge().catch(() => {}), 2000); } // phone app (re)connected: look for the dongle right away
    if (msg.type === 'device_result' && devWait.has(msg.id)) { const f = devWait.get(msg.id); devWait.delete(msg.id); f({ ok: !!msg.ok, detail: String(msg.detail || '') }); }
    if (msg.type === 'ask' && msg.text?.trim() && (() => {   // the same words twice within 8 s are one command (the phone's recognizer can send a sentence twice)
      const k = msg.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), now = Date.now();
      if (msg.rid) { seenRid.forEach((t, r) => now - t > 120000 && seenRid.delete(r)); if (seenRid.has(msg.rid)) { console.log('resent command already handled: ' + msg.rid); return false; } seenRid.set(msg.rid, now); }
      if (k && recentAsk.k === k && now - recentAsk.t < 8000 && !msg.rid) { console.log('duplicate command dropped: ' + k.slice(0, 60)); return false; }
      recentAsk = { k, t: now }; return true;
    })()) {
      // Any shortcut handler that throws or hangs must never swallow what he said: log it and hand the words to the brain.
      const tx = msg.text.trim(), lim = p => Promise.race([Promise.resolve(p), new Promise((_, rej) => setTimeout(() => rej(new Error('handler timed out')), 15000))]);
      let handled = false;
      try { handled = muteAnswer(tx) || silentAnswer(tx) || await lim(panelAnswer(tx)) || holdAnswer(tx) || quietAnswer(tx) || await lim(lightAnswer(tx)) || await lim(shopAnswer(tx)) || await lim(bucketAnswer(tx)) || await lim(batchAnswer(tx)); }
      catch (e) { console.error('answer shortcut failed, sending to the brain:', e?.stack || e); try { state.pendingQ = null; saveState(); } catch {} handled = false; }
      if (!handled) ask(tx);
    }
    if (msg.type === 'location' && Number.isFinite(msg.lat) && Number.isFinite(msg.lon)) {
      const moved = !state.location || Math.abs(state.location.lat - msg.lat) > .5 || Math.abs(state.location.lon - msg.lon) > .5;
      state.location = { lat: +msg.lat.toFixed(3), lon: +msg.lon.toFixed(3), at: new Date().toISOString(), tz: moved ? undefined : state.location?.tz };
      if (moved) state.weather = undefined; // new place: report its weather fresh
      driveFix(msg.lat, msg.lon, NaN);
      saveState(); onMove();
    }
    if (msg.type === 'mic_muted') { const r = 'Microphone muted.'; remember('jarvis', r); broadcast({ type: 'say', text: r, speak: true }); }
    if (msg.type === 'wake') briefing('wake', msg.memo);
    if (msg.type === 'resume') setTimeout(speakHeld, 400);   // app came back to the front: ask the held question
    if (msg.type === 'interrupt' && current) { try { await current.interrupt(); } catch {} }
    if (msg.type === 'new_session') {
      state.sessionId = null; state.workSessionId = null; state.history = []; saveState();
      broadcast({ type: 'log', role: 'system', text: 'New conversation started.' });
    }
    if (msg.type === 'voice_activity') uiState.voiceAt = Date.now();
    if (msg.type === 'state') { uiState.s = String(msg.state); uiState.at = Date.now(); } if (msg.type === 'state') broadcast({ type: 'state', state: msg.state }); // listening/speaking echoed to all screens
    if (msg.type === 'latency') console.log(`latency: pause ${msg.wait} ms · brain ${msg.brain} ms · voice ${msg.voice} ms · total ${msg.total} ms`);
    if (msg.type === 'client_error') console.warn('screen:', String(msg.text || '').slice(0, 1000));
  });
});

// ---------- music: Spotify + the phone (Android app) ----------
// Device actions go to the Android app over the websocket (open Spotify, connect the Bluetooth speaker through Tasker)
// and the app reports back, so Jarvis only says "connected" when it really is.
const deviceClients = new Set(); const devWait = new Map();
function deviceAction(action, args = {}, timeout = 20000) {
  if (!deviceClients.size) return Promise.resolve({ ok: false, detail: 'The Jarvis Android app is not open on the phone, so I cannot reach the phone itself.' });
  const id = Math.random().toString(36).slice(2, 9);
  return new Promise(res => {
    const t = setTimeout(() => { devWait.delete(id); res({ ok: false, detail: 'The phone did not answer in time.' }); }, timeout);
    devWait.set(id, r => { clearTimeout(t); res(r); });
    for (const c of deviceClients) if (c.readyState === 1) c.send(JSON.stringify({ type: 'device', id, action, ...args }));
  });
}
// ---------- room lights + clapper through a Jarvis Node on a Pi (lights.js, jarvis-node/) ----------
const LIGHTS = lightsMod.make({ state, saveState, broadcast, remember });
Object.assign(handlers, LIGHTS.handlers);
const lightAnswer = text => LIGHTS.answer(text);
// Plug setup page (behind the PIN): ready-made links that point a Shelly plug at Jarvis. Open it, then join the plug's own Wi-Fi and tap the links.
app.get('/plug-setup', (req, res) => {
  const host = req.get('host'), ws = `wss://${host}/shelly/${LIGHTS.nodeToken()}`, cfg = ca => `http://192.168.33.1/rpc/Ws.SetConfig?config=${encodeURIComponent(JSON.stringify({ enable: true, server: ws, ssl_ca: ca }))}`;
  const html = fs.readFileSync(path.join(__dirname, 'config', 'plug-setup.html'), 'utf8').split('{{WS}}').join(ws).split('{{CFG_CA}}').join(cfg('ca.pem')).split('{{CFG_ANY}}').join(cfg('*'));
  res.type('html').send(html);
});
// ---------- vehicles: Bluetooth OBD dongles read by the phone when it is near (A17) ----------
// state.vehicles [{name, dongle (paired BT name or address), last:{...scan}, lastTry, alerts:{key: time}}]. While the Jarvis app is
// open (foreground or background), it tries each vehicle every OBD_EVERY_MIN minutes; out of range just fails quietly.
// After each good scan: new trouble codes, a low resting battery (R8 sitting) and low fuel become one short remark.
state.vehicles ||= [];
const OBD_EVERY = Number(process.env.OBD_EVERY_MIN || 20) * 60e3;
const OBD_WATCH = Number(process.env.OBD_WATCH_MIN || 1) * 60e3, DEPART_GAP = Number(process.env.DEPART_GAP_MIN || 30) * 60e3; // parked + in range: look every 2 min so engine start is caught fast
const vFind = name => state.vehicles.find(v => norm(v.name) === norm(name)) || (state.vehicles.length === 1 && !name ? state.vehicles[0] : null)
  || state.vehicles.find(v => norm(v.name).includes(norm(name || '#')) || norm(name || '#').includes(norm(v.name)));
// Fuel-range awareness (A35): with a fresh "heading_to" destination and a live fuel reading, compare phone-GPS distance to the destination
// against the range left (fuel % x FUEL_TANK_GAL x FUEL_MPG, minus a reserve). Straight-line miles x ROAD_FACTOR approximates road miles.
// Needs GOOGLE_PLACES_KEY for an unsaved destination and for the nearest gas station; without it the verdict is still spoken.
const FUEL_TANK_GAL = Number(process.env.FUEL_TANK_GAL || 31), FUEL_MPG = Number(process.env.FUEL_MPG || 15), FUEL_RESERVE_GAL = Number(process.env.FUEL_RESERVE_GAL || 2), ROAD_FACTOR = 1.25;
async function placesFind(query, L, radius) {
  const key = process.env.GOOGLE_PLACES_KEY; if (!key) return null;
  try {
    const r = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', signal: AbortSignal.timeout(6000),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.location' },
      body: JSON.stringify({ textQuery: query, maxResultCount: 1, locationBias: { circle: { center: { latitude: L.lat, longitude: L.lon }, radius } } }) });
    const p = r.ok && ((await r.json()).places || [])[0]; return p?.location ? { lat: p.location.latitude, lon: p.location.longitude } : null;
  } catch { return null; }
}
async function geocodeDest(name, L) { // saved place coords, else Google Places (if keyed), else OpenStreetMap Nominatim (no key)
  const g = await placesFind(name, L, 50000); if (g) return g;
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q: name, format: 'json', limit: '1', countrycodes: 'us', viewbox: [L.lon - 1, L.lat + 1, L.lon + 1, L.lat - 1].join(','), bounded: '0' }), { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'Jarvis-personal-assistant/2.0' } });
    const p = r.ok && (await r.json())[0]; return p ? { lat: +p.lat, lon: +p.lon } : null;
  } catch { return null; }
}
async function drivingMiles(a, b) { // real road distance from OSRM (no key); falls back to straight line x ROAD_FACTOR
  try {
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`, { signal: AbortSignal.timeout(7000) });
    const m = r.ok && (await r.json()).routes?.[0]?.distance; if (m > 0) return { miles: m / 1609.34, source: 'road route' };
  } catch {}
  return { miles: km(a, b) * 0.621 * ROAD_FACTOR, source: 'straight-line estimate' };
}
// Structured calculation: {ok, why} or {ok, destName, toGoMiles, rangeMiles, marginMiles, verdict:'good'|'tight'|'short', gasMiles?, source, mpg, tankGal}.
async function fuelRange(v, d, destName) {
  const h = headingFresh(), L = state.location, name = destName || h?.name;
  if (!name) return { ok: false, why: 'no destination yet (ask where he is headed)' };
  if (d?.fuelPct == null) return { ok: false, why: 'no fuel reading from the vehicle' };
  if (!L || Date.now() - Date.parse(L.at) > 10 * 60e3) return { ok: false, why: 'no fresh phone location' };
  const pl = findPlace(name), dest = pl && Number.isFinite(pl.lat) ? pl : await geocodeDest(name, L);
  if (!dest) return { ok: false, why: `could not locate ${name}` };
  const tankGal = v.tankGal || FUEL_TANK_GAL, mpg = v.mpg || FUEL_MPG;
  const { miles, source } = await drivingMiles(L, dest);
  const rangeMiles = Math.max(0, (d.fuelPct / 100 * tankGal - FUEL_RESERVE_GAL) * mpg), marginMiles = rangeMiles - miles;
  const verdict = rangeMiles >= miles * 1.3 ? 'good' : rangeMiles >= miles ? 'tight' : 'short';
  const out = { ok: true, destName: pl?.name || name, toGoMiles: Math.round(miles), rangeMiles: Math.round(rangeMiles), marginMiles: Math.round(marginMiles), verdict, source, mpg, tankGal };
  if (verdict === 'short') { const gas = await placesFind('gas station', L, 20000); if (gas) out.gasMiles = Math.max(1, Math.round((await drivingMiles(L, gas)).miles)); }
  return out;
}
function fuelRangeText(r) {
  const n = r.destName, go = r.toGoMiles, rg = r.rangeMiles, m = Math.abs(r.marginMiles);
  if (r.verdict === 'good') return `Fuel looks good for the ${go} miles to ${n}, sir. About ${rg} miles of range, ${m} to spare.`;
  if (r.verdict === 'tight') return `Fuel will be tight for the ${go} miles to ${n}, sir. About ${rg} miles of range, only ${m} to spare.`;
  return `Fuel does not look good for the ${go} miles to ${n}, sir. About ${rg} miles of range, ${m} short. ${r.gasMiles ? `Nearest gas station is about ${r.gasMiles} miles away, so hit it.` : 'Hit a gas station.'}`;
}
async function fuelRangeLine(v, d) { const r = await fuelRange(v, d); return r.ok && r.toGoMiles >= 1 ? fuelRangeText(r) : ''; }
async function obdScan(v, why = 'auto') {
  v.lastTry = Date.now(); saveState();
  // Background watch = quick engine check (new app build); a full diagnostic read only on request or every OBD_EVERY while the dongle is up. Older app builds ignore `fast`.
  const fast = why === 'auto' && !state.shutdown?.active && !(v.last?.rpm && (!v.lastFull || Date.now() - v.lastFull > OBD_EVERY)); // engine start is read fast; the full read follows once it is already running
  const r = await deviceAction('obd_scan', { dongle: v.dongle, fast }, fast ? 20000 : 45000);
  let d = {}; try { d = JSON.parse(r.detail); } catch { d = { ok: false, detail: r.detail }; }
  if (!d.ok) { v.reachable = false; if (v.lastRun && !v.sawOff) { v.sawOff = true; dlog('vehicle-unreachable', { vehicle: v.name, detail: String(d.detail || d.code || '').slice(0, 100) }); } // dongle loses power with the key: counts as shutdown
    if (why !== 'auto' || Date.now() - (v.failNote || 0) > 30 * 60e3) { v.failNote = Date.now(); console.log(`obd ${v.name}: ${d.detail || d.code || 'no answer'}`); } return { ok: false, why: d.detail || d.code || 'no answer', code: d.code || '' }; }
  if (!v.reachable) dlog('dongle-seen', { vehicle: v.name, rpm: d.rpm ?? null, volts: d.volts ?? null, why }); // dongle just came into range (or first read)
  v.reachable = true; v.lastOk = Date.now();
  if (d.speedKph > 0) driveSignal('obd', d.speedKph * 0.621);
  const prev = v.last || {}; d.at = new Date().toISOString(); v.alerts ||= {};
  if (d.fast) { d = { ...prev, ...d, fast: undefined, rpm: d.rpm || 0, speedKph: d.speedKph, runSec: d.runSec }; } else v.lastFull = Date.now(); // quick read keeps the last full diagnostic fields
  v.last = d;
  const now = Date.now(), lines = [], once = (k, h) => { if (v.alerts[k] && now - v.alerts[k] < h * 3600e3) return false; v.alerts[k] = now; return true; };
  const fresh = (d.dtcs || []).filter(c => !(prev.dtcs || []).includes(c));
  const allCodes = [...new Set([...(d.dtcs || []), ...(d.pending || [])])];
  if (fresh.length) { lines.push(d.mil ? codesAsk(v, fresh, `the ${v.name}'s`) : `Sir, the ${v.name} has ${fresh.length > 1 ? 'new trouble codes' : 'a new trouble code'}. Would you like to know ${fresh.length > 1 ? 'what they are' : 'what it is'}, or should we revisit this later?`); if (why === 'auto') armCodesAsk(v, fresh); }
  else if (d.mil && !prev.mil) { lines.push(codesAsk(v, allCodes, `the ${v.name}'s`)); if (why === 'auto') armCodesAsk(v, allCodes); }
  const off = !d.rpm;
  if (state.shutdown?.active) { state.shutdown.dongleSeen = true; if (!off) shutdownSeen(v); } // "shut the shop down": the dongle answered; a running engine ends the hunt (departure question follows below)
  // Battery trend: resting readings only (engine off and not run for 2 h, so no surface charge from driving)
  if (!off && why === 'auto') { // vehicle came alive: first departure trigger, once per drive
    // A new start = never seen running, OR seen off/unreachable since it last ran (key off, then restart even a minute later), OR a long gap.
    // runSec (OBD run time since engine start) lower than the time since we last saw it running = key cycled between two scans.
    const restarted = d.runSec != null && prev.runSec != null && prev.rpm && v.lastRun && d.runSec + 20 < (now - v.lastRun) / 1000 + prev.runSec;
    const newStart = !v.lastRun || v.sawOff || restarted || now - v.lastRun > DEPART_GAP, recent = v.lastDepart && now - v.lastDepart < ((v.sawOff || restarted) ? 45e3 : 3 * 60e3); // no double ask from one start, but a real key-off/restart (Oct 2) counts after 45 s
    dlog('vehicle-start', { vehicle: v.name, rpm: d.rpm, runSec: d.runSec ?? null, restarted: !!restarted, volts: d.volts, newStart, sawOff: !!v.sawOff, minSinceRun: v.lastRun ? Math.round((now - v.lastRun) / 60e3) : null, fired: newStart && !recent, at: state.at ?? null });
    if (newStart && !recent && (v.sawOff || restarted) && state.at && state.trip) { dlog('trip-reset', { vehicle: v.name, at: state.at }); state.trip = null; state.departed = null; if (['depart', 'checklist', 'vscan'].includes(state.pendingQ?.type)) state.pendingQ = null; } // key cycled while still parked at a saved place: he has not left, so the whole departure sequence starts over
    if (newStart && !recent) { v.lastDepart = now; state.vscan = { vehicle: v.name, at: now, offered: false }; const dl = vehicleDeparture(v); lines.unshift(dl); engineStartOffer(v, dl ? 40e3 : 3e3); } // vehicle ask fires on its own within ~40 s, any place
  }
  if (off) { if (v.lastRun) v.sawOff = true; } else { v.lastRun = now; v.sawOff = false; }
  if (off && d.volts && (!v.lastRun || now - v.lastRun > 2 * 3600e3)) {
    v.volts = [...(v.volts || []).filter(x => now - x.t < 14 * 86400e3), { t: now, v: d.volts }].slice(-200);
    const drop = voltDropPerDay(v.volts);
    if (drop != null && drop >= Number(process.env.OBD_DRAIN_V_DAY || 0.08) && once('drain', 72))
      lines.push(`The ${v.name} is losing about ${drop.toFixed(2)} volts a day while it sits, sir. Something is drawing power; worth a parasitic draw test.`);
  }
  const freshPending = (d.pending || []).filter(c => !(prev.pending || []).includes(c) && !(d.dtcs || []).includes(c));
  if (freshPending.length) { lines.push(`Early warning on the ${v.name}, sir: ${freshPending.length > 1 ? 'there are pending codes' : 'there is a pending code'}, though the light isn't on yet. Would you like to know ${freshPending.length > 1 ? 'what they are' : 'what it is'}, or should we revisit this later?`); if (why === 'auto') armCodesAsk(v, freshPending); }
  if (off && d.volts && d.volts < Number(process.env.OBD_LOW_VOLTS || 12.2) && once('volts', 24)) lines.push(`The ${v.name}'s battery is resting at ${d.volts.toFixed(1)} volts, sir. Might be worth putting the tender on it.`);
  let rangeLine = ''; const hd = headingFresh(); // fuel-range check once per destination per 30 min while a live scan shows fuel
  if (why === 'auto' && hd && d.fuelPct != null && once('range:' + norm(hd.name), 0.5)) { try { rangeLine = await fuelRangeLine(v, d); } catch (e) { console.warn('fuel range', e.message); } }
  if (rangeLine) lines.push(rangeLine); else if (hd) delete v.alerts['range:' + norm(hd.name)]; // nothing said (no fix/destination yet): try again next scan
  if (d.fuelPct != null && d.fuelPct <= 15 && once('fuel', 12) && !/does not look good/.test(rangeLine)) lines.push(`The ${v.name} is down to about ${d.fuelPct} percent fuel.`);
  saveState();
  if (lines.length && why === 'auto') { const dq = lines.some(l => /headed somewhere|Where are you headed/.test(l)); deliver(lines.join(' '), v.name, dq, dq ? 'depart' : ''); }
  return { ok: true, data: d, news: lines, newCodes: fresh };
}
// The truck's dongle shows in the phone's Bluetooth list as "OBDII". Seeded once; after that the vehicle list is the user's.
// Not connected yet (or last try failed) -> retry every OBD_RETRY_MIN so it connects as soon as it is in range; once connected, read
// every OBD_EVERY_MIN. Alerts only for something new or concerning (see obdScan).
const OBD_RETRY = Number(process.env.OBD_RETRY_MIN || 0.75) * 60e3; // always-on: hunt for the dongle about every 45 s whenever the phone app is connected, any place, any hour
const HUNT_GAP = Number(process.env.HUNT_GAP_SEC || 30) * 1e3;
if (!state.seededTruck) { state.seededTruck = true; if (!state.vehicles.length) state.vehicles.push({ name: 'truck', dongle: 'OBDII' }); }
let obdNote = 0;
async function obdTick() {
  if (!deviceClients.size) { if (state.vehicles.length && Date.now() - obdNote > 30 * 60e3) { obdNote = Date.now(); console.log('obd: skipped, the Jarvis phone app is not connected as a device (engine start cannot be seen until it reconnects)'); dlog('obd-skipped', { why: 'phone app not connected as a device' }); } return; } // always-on watch: a busy brain no longer pauses it (the scan runs on the phone)
  for (const v of state.vehicles) {
    const gap = state.shutdown?.active ? HUNT_GAP : v.lastOk && v.lastOk >= (v.lastTry || 0) ? OBD_WATCH : OBD_RETRY; // "shut the shop down" hunt: look every 30 s
    if (v.scanning) continue;
    if (!v.lastTry || Date.now() - v.lastTry > gap) { v.scanning = true; try { await obdScan(v); } catch (e) { console.warn('obd', e.message); } finally { v.scanning = false; } }
  }
}
let obdNudgeAt = 0;
async function obdNudge() { // read every saved dongle right now instead of waiting for the poll timer; the read succeeding is the gate (phone in Bluetooth range), so a truck started by someone else with the phone away triggers nothing
  if (Date.now() - obdNudgeAt < 20e3 || !deviceClients.size) return; obdNudgeAt = Date.now();
  for (const v of state.vehicles) if (!v.scanning) v.lastTry = 0;
  await obdTick();
}
if (!process.env.JARVIS_SMOKE) setInterval(obdTick, 15_000);
// Least-squares slope of resting voltage over at least 2 days of readings, as volts lost per day (positive = draining).
function voltDropPerDay(pts) {
  if (!pts || pts.length < 3 || pts[pts.length - 1].t - pts[0].t < 2 * 86400e3) return null;
  const xs = pts.map(p => p.t / 86400e3), ys = pts.map(p => p.v), n = pts.length;
  const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  const num = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0), den = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  return den ? -num / den : null;
}
const vSummary = (v, live = false, codes = false) => { const d = v.last; if (!d) return `${v.name}: never read yet (dongle "${v.dongle}").`;
  return (live ? 'LIVE reading, just taken. ' : `STORED SNAPSHOT from ${storedDate(v)}, NOT live: the dongle was not reached just now. Say plainly it is a stored reading from that date and never present it as current. `) + `${v.name} (read ${d.at.slice(0, 16).replace('T', ' ')} UTC): battery ${d.volts ?? '?'} V${d.rpm ? ` (engine running, ${d.rpm} rpm)` : ' (engine off)'}, check engine light ${d.mil ? 'ON' : 'off'}, ${codes ? `, codes: ${(d.dtcs || []).join(', ') || 'none'}` : (d.dtcs || []).length ? `, ${d.dtcs.length} trouble code${d.dtcs.length > 1 ? 's' : ''} stored (codes WITHHELD)` : ', no trouble codes'}${d.fuelPct != null ? `, fuel ${d.fuelPct}%` : ''}${d.coolantC != null ? `, coolant ${d.coolantC} C` : ''}${d.kmSinceClear != null ? `, ${Math.round(d.kmSinceClear * 0.621)} miles since codes were last cleared` : ''}${d.vin ? `, VIN ${d.vin}` : ''}.`
  + ((d.pending || []).length ? (codes ? ` Pending codes (light not on yet): ${d.pending.join(', ')}.` : ` ${d.pending.length} pending code${d.pending.length > 1 ? 's' : ''} (light not on yet; codes WITHHELD).`) : '')
  + (!codes && ((d.dtcs || []).length || (d.pending || []).length) ? ' RULE: do NOT state any code number or its meaning. Say only that the check engine light is on / there are codes, then ASK: "Sir, your check engine light is on. There are several codes — would you like to know what they are, or should we revisit this later?" Read the codes (call this tool again with codes:true) only if he says yes or explicitly asks for them.' : '')
  + (d.readiness?.ready ? ` Emissions monitors not ready: ${(d.readiness.notReady || []).join(', ') || 'none'} (ready: ${d.readiness.ready.join(', ') || 'none'}). Inspection: ${d.mil ? 'would FAIL, check engine light is on' : (d.readiness.notReady || []).length <= 1 ? 'should pass on monitors (most states allow one not-ready)' : 'likely rejected until more monitors finish; drive a mixed highway/town cycle'}.` : '')
  + (d.trims ? ` Fuel trims (%; + = adding fuel/lean, - = rich): ${Object.entries(d.trims).map(([k, x]) => `${k} ${x}`).join(', ')}.` : '')
  + (codes && d.freezeFrame ? ` Freeze frame for ${d.freezeFrame.code}: ${Object.entries(d.freezeFrame).filter(([k]) => k !== 'code').map(([k, x]) => `${k} ${x}`).join(', ')}.` : '')
  + (voltDropPerDay(v.volts) != null ? ` Resting battery trend: ${(-voltDropPerDay(v.volts)).toFixed(2)} V/day over ${Math.round((v.volts[v.volts.length - 1].t - v.volts[0].t) / 86400e3)} days.` : ''); };
Object.assign(handlers, {
  vehicle_add: async ({ name, dongle }) => {
    state.vehicles = state.vehicles.filter(v => norm(v.name) !== norm(name));
    state.vehicles.push({ name, dongle }); saveState();
    return `Saved the ${name} with OBD dongle "${dongle}". The phone will read it whenever it is in range (every ${OBD_EVERY / 60e3} min while the app runs). Ask "scan the ${name}" to try now.`;
  },
  vehicle_specs: async ({ name, tank_gallons, mpg }) => {
    const v = vFind(name); if (!v) return 'Which vehicle?';
    if (tank_gallons > 0 && tank_gallons < 200) v.tankGal = tank_gallons; if (mpg > 0 && mpg < 100) v.mpg = mpg; saveState();
    return `${v.name}: tank ${v.tankGal || FUEL_TANK_GAL} gallons, ${v.mpg || FUEL_MPG} mpg${v.tankGal && v.mpg ? '' : ' (default guess for the unset one)'}. Used for the fuel-range calculation.`;
  },
  fuel_range: async ({ name, destination }) => {
    const v = vFind(name); if (!v) return state.vehicles.length ? `Which one? ${state.vehicles.map(x => x.name).join(', ')}.` : 'No vehicles set up yet.';
    if (!isLive(v)) await obdScan(v, 'asked').catch(() => {});
    const r = await fuelRange(v, v.last || {}, destination);
    if (!r.ok) return `Cannot work out fuel range: ${r.why}. Say so plainly.${isLive(v) ? '' : ' The fuel figure, if any, is a stored reading, not live.'}`;
    return `${isLive(v) ? 'LIVE' : 'STORED (not live, say so)'} fuel reading. ${fuelRangeText(r)} Basis: ${r.source}, ${r.tankGal} gal tank at ${r.mpg} mpg, 2 gal reserve held back.`;
  },
  vehicle_remove: async ({ name }) => { const n = state.vehicles.length; state.vehicles = state.vehicles.filter(v => norm(v.name) !== norm(name)); saveState(); return n === state.vehicles.length ? 'No vehicle by that name.' : 'Removed.'; },
  vehicle_scan: async ({ name, codes }) => {
    const v = vFind(name); if (!v) return state.vehicles.length ? `Which one? ${state.vehicles.map(x => x.name).join(', ')}.` : 'No vehicles set up yet. Pair the OBD dongle with the phone, then use vehicle_add (bluetooth_paired lists the paired names).';
    const r = await obdScan(v, 'asked');
    const rl = r.ok && headingFresh() ? await fuelRangeLine(v, v.last || {}).catch(() => '') : '';
    return r.ok ? vSummary(v, true, !!codes) + (rl ? ' Fuel range: ' + rl : '') + (r.news.length ? ' New: ' + r.news.join(' ') : '') + (codes ? ' He asked for the codes: state them and explain in plain words (likely causes, how urgent).' : '') : `Could not read the ${v.name}: ${unreachWhy(r)}.${v.last ? ' ' + vSummary(v, false, !!codes) : ''} Say out loud that the dongle cannot be reached and why; any numbers above are stored, never live.`;
  },
  vehicle_status: async ({ name, codes }) => { const vs = name ? [vFind(name)].filter(Boolean) : state.vehicles; return vs.length ? vs.map(v => vSummary(v, isLive(v), !!codes)).join('\n') : 'No vehicles set up yet.'; },
  vehicle_clear_codes: async ({ name }) => {
    const v = vFind(name); if (!v) return 'Which vehicle?';
    const r = await deviceAction('obd_clear', { dongle: v.dongle }, 30000);
    let d = {}; try { d = JSON.parse(r.detail); } catch {}
    if (d.cleared) { if (v.last) { v.last.dtcs = []; v.last.mil = false; } saveState(); return `Codes cleared on the ${v.name}. The check engine light should go out (it comes back if the fault is still there).`; }
    return `Could not clear codes on the ${v.name}: ${d.detail || 'the car did not confirm'}. The engine usually needs to be off with the key on.`;
  }
});
const spoRef = () => state.spotifyRefresh || process.env.SPOTIFY_REFRESH_TOKEN || '';
const spoFail = e => String(e.message || e) === 'NO_DEVICE'
  ? 'Spotify has no player to use. Spotify must be open on the phone.'
  : 'Spotify problem: ' + String(e.message || e);
async function spoVerify(r) {   // read back Spotify's own state, 4 tries
  for (let i = 0; i < 4; i++) {
    await new Promise(x => setTimeout(x, 1500));
    const st = await spo.status(r).catch(() => null);
    if (st && st.playing) return `Playing ${st.track} by ${st.artists} on ${st.device} (volume ${st.volume}%).`;
  }
  return '';
}
async function spotifyReady() {
  const r = spoRef(); const dev = await spo.pickDevice(r, 0);
  if (dev) return dev;
  const opened = await deviceAction('open_app', { package: 'com.spotify.music' }, 8000);
  const d2 = await spo.pickDevice(r, 15000);
  if (!d2) throw new Error(opened.ok ? 'NO_DEVICE' : opened.detail);
  return d2;
}
// Bluetooth speakers he has taught Jarvis: { name (exact Bluetooth name), alias, area, volume }.
state.speakers ||= [];
const DEFAULT_VOLUME = Number(process.env.DEFAULT_VOLUME || 40);   // low by default; a speaker's saved volume wins
for (const x of state.speakers) if (x.volume === 30 || x.volume === 45) delete x.volume;   // the old default was saved onto speakers; let them follow the new one
const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
let pickSpeaker = function (hint) {
  const sp = state.speakers;
  if (!sp.length) return { name: process.env.BT_SPEAKER_NAME || 'Rockville', volume: DEFAULT_VOLUME };   // nothing taught yet: old default
  const h = norm(hint);
  if (h) { const m = sp.find(x => [x.alias, x.area, x.name].some(v => norm(v) && (norm(v).includes(h) || h.includes(norm(v))))); if (m) return m; }
  const here = currentPlace(); // at a saved place whose name matches a speaker's area
  if (here) { const m = sp.find(x => norm(x.area) && (norm(here.name).includes(norm(x.area)) || norm(x.area).includes(norm(here.name)))); if (m) return m; }
  if (sp.length === 1) return sp[0];
  return null;
};
// The shop speaker is the Rockville; a desk headset (Arctis Nova Pro Omni) must never be picked for the shop.
const isHeadset = x => /arctis|nova pro|headset|omni/i.test(`${x?.name} ${x?.alias}`);
{
  const _pick = pickSpeaker;
  pickSpeaker = hint => {
    const m = _pick(hint);
    const shop = /shop/i.test(`${hint || ''} ${currentPlace()?.name || ''} ${m?.area || ''}`);
    if (shop && (!m || isHeadset(m))) { const r = state.speakers.find(x => /rockville/i.test(`${x.name} ${x.alias}`)); if (r) return r; }
    return m;
  };
}
async function connectSpeaker(hint) {
  const sp = pickSpeaker(hint);
  if (!sp) return { ok: false, text: `I know these speakers: ${state.speakers.map(x => x.alias + (x.area ? ' (' + x.area + ')' : '')).join(', ')}. Which one?` };
  const c = await deviceAction('bt_connect', { name: sp.name, task: process.env.TASKER_BT_TASK || 'JarvisBT' }, 25000);
  broadcast({ type: 'activity', text: `Speaker ${c.ok ? 'ok' : 'FAILED'}: ${c.detail}`.slice(0, 600) });
  if (!c.ok) return { ok: false, text: `Could not confirm the ${sp.alias || sp.name}: ${c.detail}` };
  const vol = sp.volume ?? DEFAULT_VOLUME;
  await deviceAction('set_volume', { percent: vol }, 6000);
  return { ok: true, text: `SUCCESS: the ${sp.alias || sp.name} speaker is connected (${c.detail}), volume ${vol}%. Connected only; this does NOT mean music is playing.`, sp };
}
handlers.bluetooth_paired = async () => { const r = await deviceAction('bt_paired', {}, 10000); return r.ok ? 'Paired devices on the phone: ' + r.detail : 'Phone problem: ' + r.detail; };
handlers.speaker_save = async ({ name, alias, area, volume }) => {
  const key = norm(name);
  state.speakers = state.speakers.filter(x => norm(x.name) !== key);
  state.speakers.push({ name, alias: alias || name, area: area || '', volume: volume ?? undefined });
  saveState();
  return `Saved "${alias || name}"${area ? ' for the ' + area : ''}. I will connect it when asked${area ? ' or when he is at ' + area : ''}, at ${volume ?? DEFAULT_VOLUME}% volume.`;
};
handlers.speaker_list = async () => state.speakers.length ? state.speakers.map(x => `${x.alias} = Bluetooth "${x.name}"${x.area ? ', area ' + x.area : ''}, volume ${x.volume ?? DEFAULT_VOLUME}%`).join('\n') : 'No speakers taught yet (default: Rockville).';
handlers.speaker_remove = async ({ alias }) => { const n = state.speakers.length; state.speakers = state.speakers.filter(x => norm(x.alias) !== norm(alias) && norm(x.name) !== norm(alias)); saveState(); return n === state.speakers.length ? 'No such speaker.' : 'Removed.'; };
handlers.bluetooth_disconnect = async ({ device, leave_bluetooth_on } = {}) => {
  const sp = pickSpeaker(device) || state.speakers[0] || { name: process.env.BT_SPEAKER_NAME || 'Rockville' };
  await deviceAction('media_key', { key: 'pause' }, 4000);
  await new Promise(r => setTimeout(r, 400)); await deviceAction('media_key', { key: 'stop' }, 4000).catch(() => {});
  // Spotify keeps a foreground service while playing; once paused it drops it within a few seconds and can then be closed.
  await new Promise(r => setTimeout(r, 4500)); await deviceAction('close_app', { pkg: process.env.MUSIC_APP_PACKAGE || 'com.spotify.music' }, 4000).catch(() => {});   // stop the music first so it does not jump to the phone speaker
  const off = process.env.BT_TURN_OFF === '1' && !leave_bluetooth_on;  // Android blocks Tasker from switching Bluetooth off; disconnect only by default
  const task = off ? (process.env.TASKER_BT_OFF_TASK || 'JarvisBTOff') : (process.env.TASKER_BT_DISCONNECT_TASK || 'JarvisBTOff');
  const c = await deviceAction('bt_disconnect', { name: sp.name, task, off }, 25000);
  // If anything is still playing (on the phone speaker now that the link dropped), keep stopping and closing it, up to 3 times.
  let still = 'unknown';
  for (let n = 0; n < 3; n++) {
    await new Promise(r => setTimeout(r, 1200));
    const m = await deviceAction('music_active', {}, 3000).catch(() => ({ ok: false, detail: 'unknown' }));
    still = m.ok ? m.detail : 'unknown';
    if (still !== 'playing') break;
    await deviceAction('media_key', { key: 'pause' }, 3000).catch(() => {});
    await deviceAction('media_key', { key: 'stop' }, 3000).catch(() => {});
    await new Promise(r => setTimeout(r, 3500));
    await deviceAction('close_app', { pkg: process.env.MUSIC_APP_PACKAGE || 'com.spotify.music' }, 4000).catch(() => {});
  }
  broadcast({ type: 'activity', text: `Music after disconnect: ${still}` });
  broadcast({ type: 'activity', text: `Bluetooth ${c.ok ? 'ok' : 'FAILED'}: ${c.detail}`.slice(0, 600) });
  return c.ok ? `SUCCESS: ${sp.alias || sp.name} disconnected${off ? ' and Bluetooth turned off' : ''}. ${still === 'playing' ? 'BUT music is STILL playing on the phone after 3 tries: say so plainly.' : 'The music is stopped and Spotify closed. Tell the user.'}` : `Could not finish: ${c.detail}`;
};
// ---------- LED strip (A20): BanlanX/SPLED SP63xE over BLE, packets built here, phone writes them ----------
const LED_COLORS = { red: '255,0,0', green: '0,255,0', blue: '0,0,255', white: '255,255,255', 'warm white': '255,170,70', yellow: '255,200,0', orange: '255,90,0', purple: '150,0,255', violet: '150,0,255', pink: '255,40,140', magenta: '255,0,255', cyan: '0,255,255', teal: '0,200,160', aqua: '0,255,200', lime: '120,255,0', gold: '255,160,0', 'ice blue': '120,180,255', indigo: '60,0,255' };
const LED_FX = (() => { try { return JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'ledfx.json'), 'utf8')); } catch { return { spi_dyn: {}, spi_snd: {}, pwm_dyn: {}, pwm_snd: {} }; } })();
const LED_ORDERS = ['RGB', 'RBG', 'GRB', 'GBR', 'BRG', 'BGR'];
const LED_PWM_TYPES = new Set([0x81, 0x83, 0x85, 0x87, 0x8A]); // PWM light types (SP630E); the rest are SPI pixel strips
const ledPkt = (cmd, ...d) => Buffer.from([0x53, cmd, 0, 1, 0, d.length, ...d]).toString('hex');
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v))));
// Send packets and read the controller's own state back (new APK). Old APKs only say "sent": then st is null.
async function ledSend(packets, verify = true) {
  const r = await deviceAction('led', { packets, verify }, 30000);
  let st = null; try { const j = JSON.parse(r.detail); if (j && typeof j === 'object' && 'm' in j) st = j; } catch {}
  if (st) state.ledLast = { ...st, at: Date.now() };
  return { ok: r.ok, detail: r.detail, st };
}
const ledDescribe = st => {
  if (!st) return 'no state reported';
  const modes = { 1: 'static color', 2: 'static white', 3: 'effect', 4: 'white effect', 5: 'sound reactive', 6: 'sound white', 7: 'custom' };
  const order = LED_ORDERS[st.o] || `#${st.o}`;
  return `power ${st.p ? 'on' : 'off'}, mode ${modes[st.m] || st.m}, effect #${st.e}, color ${st.rgb || '?'}, level ${st.lv}, speed ${st.sp}, light type 0x${Number(st.t).toString(16)}, chip order ${order}`;
};
const ledTables = st => {
  const pwm = !!(st && LED_PWM_TYPES.has(st.t));
  return pwm ? { dyn: LED_FX.pwm_dyn, snd: LED_FX.pwm_snd, pwm: true } : { dyn: LED_FX.spi_dyn, snd: LED_FX.spi_snd, pwm: false };
};
const LED_ALIASES = { party: ['rainbow jump', 'seven color strobe'], disco: ['rainbow jump', 'seven color jump'], strobe: ['seven color strobe', 'rainbow stars'], flash: ['seven color strobe', 'rainbow stars'], rainbow: ['rainbow', 'seven color jump'], fire: ['red/yellow fire', 'seven color breath'], gradient: ['rainbow wave', 'seven color gradient'], fade: ['rainbow wave', 'seven color gradient'], breathe: ['breath', 'seven color breath'], pulse: ['breath', 'seven color breath'], heartbeat: ['rainbow stars', 'seven color heartbeat'], comet: ['rainbow comet', 'seven color jump'], twinkle: ['rainbow stars', 'seven color jump'], stars: ['rainbow stars', 'seven color jump'] };
function ledFindEffect(name, tbl, pwm) {
  const q = norm(name).replace(/[^a-z0-9/ ]/g, ' ').trim(); const ents = Object.entries(tbl).map(([k, v]) => [Number(k), v, norm(v)]);
  if (/^#?\d+$/.test(q)) { const n = Number(q.replace('#', '')); const e = ents.find(x => x[0] === n); if (e) return e; }
  let e = ents.find(x => x[2] === q); if (e) return e;
  const al = LED_ALIASES[q]; if (al) { const w = al[pwm ? 1 : 0]; e = ents.find(x => x[2] === w); if (e) return e; }
  e = ents.find(x => x[2].includes(q)); if (e) return e;
  const words = q.split(/\s+/).filter(Boolean); e = ents.find(x => words.every(w => x[2].includes(w)));
  return e || null;
}
handlers.led_color = async ({ color, brightness, power, effect, speed, music }) => {
  if (power === 'off' && !color && !effect && !music) {
    let r = await ledSend([ledPkt(0x50, 0)]);
    if (r.st && r.st.p) r = await ledSend([ledPkt(0x50, 0)]);
    broadcast({ type: 'activity', text: `LED off: ${r.ok ? ledDescribe(r.st) : r.detail}`.slice(0, 300) });
    if (!r.ok) return `LED failed: ${r.detail}`;
    return r.st && r.st.p ? 'FAILED: the controller says it is still on after 2 tries. Say so plainly.' : `SUCCESS: LED off${r.st ? ' (controller confirmed).' : ' (sent; this app version cannot confirm).'}`;
  }
  const lvl = brightness != null ? clamp(brightness * 2.55, 1, 255) : null;
  const pk = [ledPkt(0x50, 1)]; let want = null, label = '', note = '';
  if (music || effect) {
    // current tables: ask the controller first, since SPI and PWM strips have different effect lists
    const cur = await ledSend([]).catch(() => ({ st: null }));
    const T = ledTables(cur.st);
    if (music) {
      const hit = Object.entries(T.snd); const pick = T.pwm ? hit.find(([, v]) => /jump/i.test(v)) : hit.find(([, v]) => /party/i.test(v));
      const e = (effect && ledFindEffect(effect, T.snd, T.pwm)) || (pick ? [Number(pick[0]), pick[1]] : null);
      if (!e) return 'No sound effect table available.';
      pk.push(ledPkt(0x53, 5, e[0])); label = `sound mode "${e[1]}" (uses the controller's own microphone, not the phone)`; want = { m: 5, e: e[0] };
    } else {
      const e = ledFindEffect(effect, T.dyn, T.pwm);
      if (!e) return `No effect called "${effect}". Try rainbow, party, fire, comet, stars, breath, gradient or an effect number; there are ${Object.keys(T.dyn).length}.`;
      pk.push(ledPkt(0x53, 3, e[0])); label = `effect "${e[1]}"`; want = { m: 3, e: e[0] };
      if (/^(strobe|flash|party)$/.test(norm(effect)) && !T.pwm) note = ' Note for the User: this strip type has no true strobe; I used the closest party effect.';
    }
    if (speed != null) pk.push(ledPkt(0x54, clamp(speed, 1, 10)));
  } else if (color) {
    const c = norm(color); let rgb = LED_COLORS[c] || LED_COLORS[Object.keys(LED_COLORS).find(k => c.includes(k)) || ''];
    const hx = String(color).match(/#?([0-9a-f]{6})\b/i);
    if (!rgb && hx) rgb = [0, 2, 4].map(i => parseInt(hx[1].slice(i, i + 2), 16)).join(',');
    if (!rgb) return `Unknown color "${color}". Ask for a common color name or hex.`;
    const [r, g, b] = rgb.split(',').map(Number);
    pk.push(ledPkt(0x53, 1, 1), ledPkt(0x52, r, g, b, lvl ?? 255)); label = `${color}`; want = { m: 1, rgb: `${r},${g},${b}` };
  } else if (lvl != null) { label = `brightness ${brightness}%`; }
  if (lvl != null && (effect || music)) pk.push(ledPkt(0x51, 0, lvl));
  if (lvl != null && !effect && !music && !color) pk.push(ledPkt(0x51, 0, lvl));
  if (speed != null && !effect && !music) pk.push(ledPkt(0x54, clamp(speed, 1, 10)));
  const ok = st => st && st.p && (!want || ((want.m == null || st.m === want.m) && (want.e == null || st.e === want.e) && (!want.rgb || (st.rgb && st.rgb.split(',').every((v, i) => Math.abs(Number(v) - Number(want.rgb.split(',')[i])) <= 12)))));
  let r = await ledSend(pk);
  for (let i = 0; i < 2 && r.ok && r.st && !ok(r.st); i++) r = await ledSend(pk);
  broadcast({ type: 'activity', text: `LED ${label || 'update'}: ${r.ok ? ledDescribe(r.st) : r.detail}`.slice(0, 300) });
  if (!r.ok) return `LED failed: ${r.detail}`;
  if (!r.st) return `SUCCESS (unconfirmed): sent ${label || 'the change'} to the controller; this app version cannot read back. Tell the user to reinstall the latest app for confirmed control.${note}`;
  if (!ok(r.st)) return `FAILED: after 3 tries the controller reports: ${ledDescribe(r.st)}. It did not accept the change. Say that plainly. Possible causes: a nearby RF remote overriding, the SP63XE phone app still connected, or wrong light type. Offer to run the LED test.`;
  return `SUCCESS (controller confirmed): ${label || 'updated'}; ${ledDescribe(r.st)}. If the user sees a different color than that, the chip order is wrong: offer the LED test.${note}`;
};
handlers.led_status = async () => {
  const r = await ledSend([]);
  if (!r.ok) return `LED unreachable: ${r.detail}`;
  return r.st ? `LED controller reports: ${ledDescribe(r.st)}. Level is 0-255, speed 1-10.` : `Reached the controller but this app version cannot read its state (${r.detail}). Reinstall the latest app.`;
};
handlers.led_test = async () => {
  const seq = [['red', '255,0,0'], ['green', '0,255,0'], ['blue', '0,0,255']]; const out = [];
  for (const [n, rgb] of seq) {
    const [r, g, b] = rgb.split(',').map(Number);
    const x = await ledSend([ledPkt(0x50, 1), ledPkt(0x53, 1, 1), ledPkt(0x52, r, g, b, 255)]);
    if (!x.ok) return `LED test stopped at ${n}: ${x.detail}`;
    out.push(`${n}: controller says ${x.st ? x.st.rgb : 'unconfirmed'}`);
    await new Promise(res => setTimeout(res, 3500));
  }
  return `Test done (sent pure red, green, blue, 3 s each; ${out.join('; ')}). Now ask the user what colors he actually SAW in order. If they differ from red, green, blue, call led_setup with seen_red, seen_green, seen_blue. If they match, the order is fine and any earlier red was likely a remote or other app overriding.`;
};
handlers.led_setup = async ({ seen_red, seen_green, seen_blue, chip_order, light_type }) => {
  const cur = await ledSend([]);
  if (!cur.st) return 'Cannot read the controller, so I will not change its setup. Reinstall the latest app first.';
  let order = null;
  if (chip_order) order = LED_ORDERS.indexOf(String(chip_order).toUpperCase());
  else if (seen_red && seen_green && seen_blue) {
    const L = s => ({ red: 'R', green: 'G', blue: 'B' }[norm(s)] || String(s).toUpperCase()[0]);
    const seen = { R: L(seen_red), G: L(seen_green), B: L(seen_blue) }; const c = LED_ORDERS[cur.st.o];
    if (!c || ![seen.R, seen.G, seen.B].every(x => 'RGB'.includes(x)) || new Set(Object.values(seen)).size !== 3) return 'Those colors do not make a valid set. Ask the user again.';
    const n = [...c].map(ch => seen[ch]).join(''); order = LED_ORDERS.indexOf(n);
  }
  const pk = [];
  if (light_type != null) pk.push(ledPkt(0x50, 0), ledPkt(0x6A, 1, Number(light_type) & 0x7F));
  if (order != null && order >= 0) pk.push(ledPkt(0x6B, order));
  if (!pk.length) return 'Nothing to change: give seen colors, a chip_order, or a light_type.';
  pk.push(ledPkt(0x50, 1), ledPkt(0x53, 1, 1), ledPkt(0x52, 255, 0, 0, 255));
  const r = await ledSend(pk);
  broadcast({ type: 'activity', text: `LED setup: ${r.ok ? ledDescribe(r.st) : r.detail}`.slice(0, 300) });
  return r.ok ? `Setup written; now showing red. ${r.st ? 'Controller: ' + ledDescribe(r.st) + '. ' : ''}Ask the user if it is truly red; if not, run led_test again.` : `LED setup failed: ${r.detail}`;
};
// ---------- Awake: "I'm awake" dismisses every pending alarm on the phone ----------
handlers.alarms_off = async () => {
  deviceAction('siren_stop', {}, 4000).catch(() => {});
  const r = await deviceAction('alarms_off', { task: process.env.TASKER_ALARM_TASK || '' }, 10000).catch(e => ({ ok: false, detail: String((e && e.message) || e) }));
  return r.ok ? 'SUCCESS: the rest of the alarms are dismissed for today. Confirm briefly.' : `Could not clear the alarms: ${r.detail}. Say so plainly.`;
};
// ---------- Wake-up call: "Jarvis, where are you?" -> car-alarm siren on the phone at max volume -> "I'm over here." ----------
let wakeCallBusy = false;
handlers.wakeup_call = async ({ seconds }) => {
  if (silentActive()) return 'Silent mode is on, so no wake-up call was made. Say so in one short line.';
  if (wakeCallBusy) return 'A wake-up call is already running. Say nothing.';
  const secs = Math.max(5, Math.min(60, Number(seconds) || 20));
  if (!deviceClients.size) return 'The Jarvis app is not open on the phone, so the siren cannot play. Say so plainly.';
  wakeCallBusy = true;
  try {
    const line = text => { remember('jarvis', text); broadcast({ type: 'say', text, speak: true }); };
    line('Jarvis, where are you?');
    await new Promise(r => setTimeout(r, 4500));
    const r = await deviceAction('siren', { seconds: secs }, (secs + 10) * 1000).catch(e => ({ ok: false, detail: String((e && e.message) || e) }));
    if (!r.ok) return `The siren failed: ${r.detail}. Say so plainly (an app reinstall may be needed).`;
    line("I'm over here.");
    return 'DONE: wake-up call finished and already spoken. Say nothing more.';
  } finally { wakeCallBusy = false; }
};
// ---------- "Shut the shop down" protocol (A25): close Spotify -> drop the speaker -> hunt the vehicle dongle on a real 5-minute timer ----------
// state.shutdown {active, startedAt, deadline, round, dongleSeen}. The timer is a real setTimeout, re-armed from state after a restart.
// Engine start inside the window = normal departure question + bring list (obdScan does that). No start by the deadline = ask: still leaving, or staying?
const SHUTDOWN_MIN = Number(process.env.SHUTDOWN_MIN || 5), SHUTDOWN_ROUNDS = 3;
let shutdownTimer = null;
function shutdownEnd() { clearTimeout(shutdownTimer); shutdownTimer = null; if (state.shutdown) { state.shutdown.active = false; saveState(); } }
function shutdownSeen(v) {
  if (!state.shutdown?.active) return;
  dlog('shutdown-engine-start', { vehicle: v.name, round: state.shutdown.round }); shutdownEnd(); // the departure question itself is raised by obdScan
}
function shutdownArm() {
  clearTimeout(shutdownTimer); const sd = state.shutdown; if (!sd?.active) return;
  shutdownTimer = setTimeout(shutdownFire, Math.max(1000, sd.deadline - Date.now()));
}
function shutdownFire() {
  const sd = state.shutdown; if (!sd?.active) return;
  shutdownEnd();
  dlog('shutdown-timeout', { round: sd.round, dongleSeen: !!sd.dongleSeen });
  state.pendingQ = { type: 'stay', round: sd.round, at: Date.now() }; saveState();
  deliver(sd.round > 1 ? 'Still no sign of the truck, sir. Are you still leaving, or staying at the shop?' : 'Five minutes and no engine start, sir. Do you still plan on leaving, or are you staying at the shop?', 'Jarvis', true);
}
async function stayAnswer(q, text) {
  const t = norm(text).replace(/^(hey )?jarvis /, '');
  const say = reply => { broadcast({ type: 'log', role: 'user', text }); remember('user', text); remember('jarvis', reply); broadcast({ type: 'say', text: reply, speak: true }); return true; };
  if (Date.now() - q.at > 10 * 60e3 || t.split(' ').length > 12) { state.pendingQ = null; saveState(); return false; }
  const NO = /^(no|nope|nah|not now|no thanks|leave it)\b/, YES = /^(yes|yeah|yep|yup|sure|please|do it|go ahead|ok|okay)\b/;
  // Answering the leaving/staying question NEVER starts music (Owner, Nov 16). Music only on an explicit music request, through the normal music gate.
  state.leaveAnsweredAt = Date.now();
  if (q.type === 'stay_music') { state.pendingQ = null; saveState(); return false; } // legacy question from an older build: no auto-start, the brain handles it
  if (/\b(music|tunes|spotify|playlist)\b/.test(t)) { state.pendingQ = null; saveState(); return false; } // he named music himself: the brain + music gate decide
  if (/\b(staying|stay|not leaving|stay put|here)\b/.test(t) || NO.test(t)) {
    state.pendingQ = null; saveState();
    return say('Understood, sir. Staying at the shop.');
  }
  if (DEPART_YES.test(t) || YES.test(t) || /\bleaving\b/.test(t)) { // still leaving: keep hunting for another window
    const round = (q.round || 1) + 1; state.pendingQ = null;
    if (round > SHUTDOWN_ROUNDS) { saveState(); return say('Very good, sir. I will stop watching for the truck. Say the word if you want me to start again.'); }
    state.shutdown = { active: true, startedAt: Date.now(), deadline: Date.now() + SHUTDOWN_MIN * 60e3, round, dongleSeen: false }; saveState(); shutdownArm(); shutdownHunt();
    return say(`Very good, sir. I will keep watching for the truck for another ${SHUTDOWN_MIN} minutes.`);
  }
  return false;
}
let huntLoop = null;
function shutdownHunt() { // first look now, then every HUNT_GAP while the watch is active
  setImmediate(() => obdTick().catch(() => {}));
  clearInterval(huntLoop); huntLoop = setInterval(() => { if (!state.shutdown?.active) { clearInterval(huntLoop); huntLoop = null; return; } obdTick().catch(() => {}); }, HUNT_GAP);
}
let shutdownBusy = false;
handlers.shut_shop_down = async ({ cancel } = {}) => {
  if (cancel) { const was = !!state.shutdown?.active; shutdownEnd(); if (state.pendingQ && /^stay/.test(state.pendingQ.type)) state.pendingQ = null; saveState(); return was ? 'The shutdown watch is cancelled. Confirm briefly.' : 'No shutdown watch was running. Say so.'; }
  if (shutdownBusy) return 'The shutdown protocol is already running. Say nothing more.';
  shutdownBusy = true;
  const notes = [];
  try {
    // STEP 1 + 2: close Spotify (force-stop), then make sure the speaker is unplugged from the phone
    if (!deviceClients.size) notes.push('The Jarvis app is not open on the phone, so Spotify and the speaker could not be touched.');
    else {
      const r1 = String(await handlers.music_control({ action: 'close' }).catch(e => `Could not finish: ${e.message || e}`));
      notes.push(`Step 1 (close Spotify): ${/SUCCESS/.test(r1) ? 'done' : 'FAILED: ' + r1.slice(0, 140)}.`);
      if (/SUCCESS/.test(r1)) notes.push('Step 2 (speaker disconnect): done.');
      else {
        const r2 = String(await handlers.bluetooth_disconnect({}).catch(e => `Could not finish: ${e.message || e}`));
        notes.push(`Step 2 (speaker disconnect): ${/SUCCESS/.test(r2) ? 'done' : 'FAILED: ' + r2.slice(0, 140)}.`);
      }
    }
    // STEP 3 + 4: hunt every saved vehicle on a real timer
    if (!state.vehicles.length) return `${notes.join(' ')} No vehicle is saved, so there is nothing to hunt. Tell the user plainly.`;
    for (const v of state.vehicles) { v.sawOff = true; v.lastDepart = 0; v.lastTry = 0; } // the next running engine counts as a fresh start
    state.shutdown = { active: true, startedAt: Date.now(), deadline: Date.now() + SHUTDOWN_MIN * 60e3, round: 1, dongleSeen: false }; saveState(); shutdownArm();
    dlog('shutdown-start', { vehicles: state.vehicles.map(v => v.name), deadline: new Date(state.shutdown.deadline).toISOString() });
    shutdownHunt();
    notes.push(`Step 3: watching for ${listJoin(state.vehicles.map(v => v.name))}. Step 4: a ${SHUTDOWN_MIN}-minute timer is running; Jarvis will ask by himself if there is no engine start.`);
    return `${notes.join(' ')} Tell the user in one or two short lines what was done, anything that FAILED, and that you are watching for the truck.`;
  } finally { shutdownBusy = false; }
};
// ---------- "We're gonna work out" protocol: gym speaker connects at ~30%, then Spotify's latest playlist ----------
let workoutBusy = false;
handlers.workout_mode = async ({ speaker_name } = {}) => {
  if (workoutBusy) return 'Workout mode is already running. Say nothing more.';
  workoutBusy = true;
  try {
    if (!deviceClients.size) return 'The Jarvis app is not open on the phone, so the gym speaker and Spotify could not be touched. Tell the user plainly.';
    const isGym = x => /gym/i.test(`${x.area} ${x.alias}`);
    let sp = state.speakers.find(isGym);
    if (!sp) {
      if (!speaker_name) {
        const r = await deviceAction('bt_paired', {}, 10000);
        return r.ok ? `No gym speaker is taught yet. Paired Bluetooth devices on the phone: ${r.detail}. Read them to the user and ask which one is the gym speaker; then call workout_mode again with speaker_name set to that exact name.` : `No gym speaker is taught yet and the paired list failed: ${r.detail}. Tell him plainly.`;
      }
      await handlers.speaker_save({ name: speaker_name, alias: 'gym speaker', area: 'gym', volume: 30 });
      sp = state.speakers.find(isGym);
    }
    if (sp.volume == null) { sp.volume = 30; saveState(); }
    turn = { id: turn.id, text: 'start the gym music on spotify', origin: 'user' };   // the music gate wants an explicit music request
    const r = String(await handlers.music_control({ action: 'start', speaker: 'gym' }).catch(e => `Could not finish: ${e.message || e}`));
    return `${r} Tell the user in one short line what happened (gym speaker connected at ${sp.volume}%, Spotify playing his latest playlist) and anything that FAILED. Only claim music if it says SUCCESS.`;
  } finally { workoutBusy = false; }
};
if (state.shutdown?.active) { if (Date.now() - state.shutdown.startedAt > 30 * 60e3) state.shutdown.active = false; else { shutdownArm(); shutdownHunt(); } } // survive a restart
// ---------- Gaming Mode (A32): TV (+soundbar) on -> HDMI to the PlayStation -> console awake -> game launched, every step proven ----------
// Nothing here can reach a TV or PlayStation by itself: Railway is in the cloud, they are on the home/house LAN. A step only counts as done when a LAN
// bridge (GAMING_BRIDGE_URL + GAMING_BRIDGE_TOKEN) answers {ok:true, confirmed:true}. No bridge = each step is reported as NOT DONE with what is missing.
// Bridge contract: POST <GAMING_BRIDGE_URL>/step  {step:'tv_on'|'soundbar_on'|'tv_input'|'ps_wake'|'ps_connect'|'ps_launch', room, screen, input, game, titleId}
//   -> {ok, confirmed, detail}. Typical bridge: a Pi/PC or Home Assistant on the LAN (HDMI-CEC + TV API, playactor/ps5-mqtt for wake and launch).
state.gaming ||= { rooms: {}, defaultRoom: 'house', defaultGame: '', games: {} };
const GM_STEPS = [['tv_on', 'TV on'], ['soundbar_on', 'Soundbar on'], ['tv_input', 'HDMI input to the PlayStation'], ['ps_wake', 'PlayStation awake'], ['ps_connect', 'PlayStation connection'], ['ps_launch', 'Game launch']];
const GM_NEEDS = {
  tv_on: 'a TV control path on the LAN (HDMI-CEC from the bridge, or the TV\'s network API / IR blaster)',
  soundbar_on: 'a soundbar control path (HDMI-ARC/CEC from the bridge, or its IR code)',
  tv_input: 'a TV input switch (HDMI-CEC "active source" or the TV\'s network API) plus the input name set with gaming_config',
  ps_wake: 'a PlayStation wake path on the LAN (HDMI-CEC One Touch Play, or a PS5 library such as playactor/ps5-mqtt with the console\'s PSN login, with Remote Play and "Enable turning on PS5 from network" switched on in the console)',
  ps_connect: 'the same PS5 link (playactor or Remote Play) to confirm the console answers',
  ps_launch: 'the PS5 link with a PlayStation title id for the game (gaming_config game=... title_id=...)'
};
const gmRoom = room => { const k = norm(room || state.gaming.defaultRoom || 'house'); return { key: k, ...(state.gaming.rooms[k] || {}) }; };
function gmPanel(room, game, rows, running) {
  const body = [`Room: ${room.key}${room.screen ? ' · ' + room.screen : ''}${room.input ? ' · ' + room.input : ''}`, `Game: ${game || 'none set'}`, '', ...rows.map(r => `${r.ok ? '✔' : r.skipped ? '–' : '✘'} ${r.label}: ${r.detail}`)].join('\n');
  state.panels.gaming = { id: 'gaming', title: running ? 'GAMING MODE · RUNNING' : 'GAMING MODE', body, updatedAt: new Date().toISOString() };
  saveState(); broadcast({ type: 'panels', panels: state.panels });
}
// No GAMING_BRIDGE_URL: the PHONE is the bridge (ps5.js). It wakes the PS5 over the home Wi-Fi; the TV and its game mode follow the
// console over HDMI-CEC (One-Touch Play, already working at the user's house), so the TV steps are reported as "follows the PS5", not confirmed.
const PS = ps5.make(deviceAction);
const phoneMode = () => !process.env.GAMING_BRIDGE_URL;
async function gmPhone(step, payload) {
  const ps = state.gaming.ps || {};
  if (['tv_on', 'soundbar_on', 'tv_input'].includes(step)) return { skipped: true, ok: false, detail: 'follows the PS5 over the HDMI link (One-Touch Play); the TV cannot report back' };
  if (!ps.registKey) return { ok: false, detail: 'NOT DONE: the phone is not paired with the PS5 yet. Call gaming_pair (one time: PSN login + the Link Device code).' };
  try {
    if (step === 'ps_wake') { const r = await PS.wake(ps); if (r.st?.ip && r.st.ip !== ps.ip) { ps.ip = r.st.ip; saveState(); } gmLast = r.st; return r.ok ? { ok: true, detail: r.already ? 'was already on' : 'woke from rest mode' } : { ok: false, detail: 'FAILED: ' + r.detail }; }
    const st = gmLast || await PS.discover(ps.ip);
    if (step === 'ps_connect') return st?.code === 200 ? { ok: true, detail: `${st['host-name'] || 'PS5'} answering on ${st.ip}${st['running-app-name'] ? ', running ' + st['running-app-name'] : ', on the home screen'}` } : { ok: false, detail: 'FAILED: the PS5 is not answering as awake' };
    if (step === 'ps_launch') {
      const run = st?.['running-app-titleid'] || '';
      if (payload.titleId && run && run.startsWith(payload.titleId.split('_')[0])) return { ok: true, detail: `${st['running-app-name'] || payload.game} is running` };
      return { ok: false, detail: `NOT DONE: a PS5 cannot be told to start a game over the network. It is on the home screen${run ? ' (running ' + (st['running-app-name'] || run) + ')' : ''}; the last game played is highlighted, press X.` };
    }
  } catch (e) { return { ok: false, detail: 'FAILED: ' + e.message }; }
  return { ok: false, detail: 'unknown step' };
}
let gmLast = null;
async function gmBridge(step, payload) {
  const base = process.env.GAMING_BRIDGE_URL;
  if (!base) return gmPhone(step, payload);
  try {
    const r = await fetch(base.replace(/\/$/, '') + '/step', { method: 'POST', signal: AbortSignal.timeout(45000), headers: { 'Content-Type': 'application/json', ...(process.env.GAMING_BRIDGE_TOKEN ? { Authorization: 'Bearer ' + process.env.GAMING_BRIDGE_TOKEN } : {}) }, body: JSON.stringify({ step, ...payload }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, detail: `FAILED: bridge answered HTTP ${r.status}${j.detail ? ': ' + String(j.detail).slice(0, 120) : ''}` };
    if (j.ok && j.confirmed) return { ok: true, detail: String(j.detail || 'confirmed').slice(0, 140) };
    return { ok: false, detail: `FAILED: ${j.ok ? 'sent but not confirmed' : 'refused'}${j.detail ? ': ' + String(j.detail).slice(0, 120) : ''}` };
  } catch (e) { return { ok: false, detail: `FAILED: could not reach the bridge (${e.message})` }; }
}
handlers.gaming_config = async ({ room, screen, input, soundbar, default_room, game, title_id, default_game, show } = {}) => {
  const g = state.gaming, out = [];
  if (room && (screen || input || soundbar !== undefined)) {
    const k = norm(room), cur = g.rooms[k] || {};
    g.rooms[k] = { ...cur, ...(screen ? { screen } : {}), ...(input ? { input } : {}), ...(soundbar !== undefined ? { soundbar: !!soundbar } : {}) };
    out.push(`${k}: ${JSON.stringify(g.rooms[k])}`);
  }
  if (default_room) { g.defaultRoom = norm(default_room); out.push(`default room ${g.defaultRoom}`); }
  if (game) { const n = norm(game); g.games[n] = { name: game, ...(title_id ? { titleId: title_id } : g.games[n]?.titleId ? { titleId: g.games[n].titleId } : {}) }; if (default_game) g.defaultGame = n; out.push(`game ${game}${g.games[n].titleId ? ' (' + g.games[n].titleId + ')' : ' (no title id yet)'}`); }
  else if (typeof default_game === 'string' && default_game) { g.defaultGame = norm(default_game); out.push(`default game ${default_game}`); }
  if (out.length) saveState();
  if (!out.length && !show) return 'Nothing to change. Ask what to set: room screen/input, default room, game with title id, default game.';
  return `${out.length ? 'Saved: ' + out.join('; ') + '. ' : ''}Settings now: default room ${g.defaultRoom}; default game ${g.defaultGame || 'none'}; rooms ${JSON.stringify(g.rooms)}; games ${Object.values(g.games).map(x => x.name + (x.titleId ? '' : ' (no title id)')).join(', ') || 'none'}. Bridge ${process.env.GAMING_BRIDGE_URL ? 'connected' : 'NOT connected'}.`;
};
// One-time pairing (phone <-> PS5): PSN account id from the Sony login (opened inside the Jarvis app), then the 8-digit Link Device code.
handlers.gaming_pair = async ({ pin, account_id, status } = {}) => {
  const g = state.gaming; g.ps ||= {};
  if (account_id) { g.ps.accountId = String(account_id).trim(); saveState(); }
  if (status) { try { const st = await PS.discover(g.ps.ip); return st ? `PS5 ${st['host-name'] || ''} on ${st.ip}: ${st.code === 200 ? 'ON' : 'REST MODE'}${st['running-app-name'] ? ', running ' + st['running-app-name'] : ''}. Paired: ${g.ps.registKey ? 'yes' : 'no'}.` : 'No PS5 answered on the phone\'s Wi-Fi.'; } catch (e) { return 'FAILED: ' + e.message; } }
  if (!g.ps.accountId) {
    broadcast({ type: 'open_url', url: '/api/ps/login' });
    return 'STEP 1 of 2: the PlayStation login page is opening in the Jarvis app. Tell him to sign in with his PSN account (only he can type that password). When it is done, Jarvis comes back by itself; then ask for step 2: open the PS5 Link Device code (Settings, System, Remote Play, Link Device) and read the 8 digits.';
  }
  if (!pin) return `PSN is linked${g.ps.onlineId ? ' as ' + g.ps.onlineId : ''}. STEP 2: ask him to open Settings, System, Remote Play, Link Device on the PS5 and read the 8-digit code (it expires in about 5 minutes).`;
  const code = String(pin).replace(/\D/g, '');
  if (code.length !== 8) return 'That code is not 8 digits. Ask him to read it again.';
  try {
    const r = await PS.register(g.ps.accountId, code);
    if (!r.ok) return 'PAIRING FAILED: ' + r.detail;
    Object.assign(g.ps, { registKey: r.registKey, rpKey: r.rpKey, mac: r.mac, ip: r.ip, hostId: r.hostId, name: r.name, pairedAt: new Date().toISOString() }); saveState();
    dlog('ps5-paired', { name: r.name, ip: r.ip });
    return `PAIRED with ${r.name || 'the PS5'} (${r.ip}). From now on "gaming mode" wakes it from rest mode. Tell him to leave the console in rest mode (not fully off) with "Stay connected to the internet" and "Enable turning on PS5 from network" on.`;
  } catch (e) { return 'PAIRING FAILED: ' + e.message; }
};
app.get('/api/ps/login', (_req, res) => res.redirect(302, ps5.PSN_LOGIN));
app.get('/api/ps/oauth', async (req, res) => {
  const page = (msg) => res.send(`<!doctype html><meta name=viewport content="width=device-width"><body style="background:#000;color:#7df;font:18px system-ui;padding:24px">${msg}<p><a style="color:#7df" href="/?app=1">Back to Jarvis</a></p><script>setTimeout(()=>location.href='/?app=1',2500)</script>`);
  try {
    const a = await ps5.psnAccount(String(req.query.code || ''));
    state.gaming.ps = { ...(state.gaming.ps || {}), ...a }; saveState();
    dlog('psn-linked', { onlineId: a.onlineId });
    page(`PSN linked${a.onlineId ? ' as ' + a.onlineId : ''}. Next: on the PS5 open Settings &gt; System &gt; Remote Play &gt; Link Device and read the code to Jarvis.`);
  } catch (e) { page('PSN login failed: ' + String(e.message).replace(/</g, '')); }
});
let gamingBusy = false;
handlers.gaming_mode = async ({ game, room } = {}) => {
  if (gamingBusy) return 'Gaming mode is already running. Say nothing more.';
  gamingBusy = true;
  try {
    const g = state.gaming, rm = gmRoom(room), gk = norm(game) || g.defaultGame;
    const gm = g.games[gk] || (game ? { name: game } : null);
    const rows = [], say = t => broadcast({ type: 'activity', text: 'Gaming mode: ' + t });
    gmPanel(rm, gm?.name, [], true);
    let blocked = ''; gmLast = null;
    const order = phoneMode() ? ['ps_wake', 'ps_connect', 'tv_on', 'soundbar_on', 'tv_input', 'ps_launch'].map(k => GM_STEPS.find(x => x[0] === k)) : GM_STEPS;
    for (const [step, label] of order) {
      let r;
      if (step === 'soundbar_on' && rm.soundbar === false) r = { skipped: true, detail: 'not used in this room' };
      else if (blocked) r = { skipped: true, detail: `skipped, ${blocked} did not confirm` };
      else if (step === 'tv_input' && !rm.input && !phoneMode()) r = { ok: false, detail: 'NOT DONE: no HDMI input is saved for this room. Say which input the PlayStation is on.' };
      else if (step === 'ps_launch' && !gm) r = phoneMode() ? await gmBridge(step, {}) : { ok: false, detail: 'NOT DONE: no game chosen and no default game saved.' };
      else if (step === 'ps_launch' && !gm.titleId && !phoneMode()) r = { ok: false, detail: `NOT DONE: no PlayStation title id saved for ${gm.name}. Needs gaming_config game and title_id.` };
      else { say(label); r = await gmBridge(step, { room: rm.key, screen: rm.screen, input: rm.input, game: gm?.name, titleId: gm?.titleId }); }
      rows.push({ label, ...r });
      if (!r.ok && !r.skipped && ['tv_on', 'ps_wake', 'ps_connect'].includes(step)) blocked = label;   // soundbar, input and launch failures do not stop the rest
      gmPanel(rm, gm?.name, rows, true);
    }
    gmPanel(rm, gm?.name, rows, false);
    const done = rows.filter(r => r.ok).map(r => r.label), bad = rows.filter(r => !r.ok && !r.skipped);
    dlog('gaming-mode', { room: rm.key, game: gm?.name, rows: rows.map(r => [r.label, !!r.ok]) });
    return `${rows.map(r => `${r.label}: ${r.ok ? 'CONFIRMED, ' : ''}${r.detail}`).join(' | ')}. ${bad.length ? `Not everything worked: ${bad.length} step(s) not done.` : 'All steps confirmed.'} Read it out step by step in a few short lines: what actually turned on (${done.join(', ') || 'nothing'}), and plainly what is missing and what hardware or connection is still needed. Never claim a step worked unless it says CONFIRMED.`;
  } finally { gamingBusy = false; }
};
// ---------- Maintenance mode (A22): voice request -> Claude Code routine on the user's plan -> pushes to GitHub -> Railway redeploys ----------
const MAINT_ID = process.env.MAINT_ROUTINE_ID || 'trig_017yUMN1pQPd3PtArSRC2bzh';
const GH_REPO = () => process.env.GITHUB_REPO || 'Elliot-H/Jarvis-2.0';
handlers.maintenance_request = async ({ request }) => {
  const tok = process.env.MAINT_ROUTINE_TOKEN;
  if (!tok) return 'Maintenance mode is not connected yet: MAINT_ROUTINE_TOKEN is missing in Railway. Tell the user plainly. (use_workshop is the old path and needs Anthropic credit.)';
  if (!String(request || '').trim()) return 'No request given. Ask the user what to change.';
  try {
    const r = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${MAINT_ID}/fire`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${tok}`, 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `Maintenance request (sent ${new Date().toISOString()}):\n${String(request).slice(0, 4000)}` })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return `The maintenance engineer could not be started (HTTP ${r.status}${j?.error?.message ? ': ' + j.error.message : ''}). Tell the user.`;
    state.maintLast = { at: Date.now(), request: String(request).slice(0, 300), session: j.claude_code_session_url || '' }; saveState();
    broadcast({ type: 'activity', text: `Maintenance request sent: ${String(request).slice(0, 120)}${j.claude_code_session_url ? ' · ' + j.claude_code_session_url : ''}` });
    return 'SENT: a Claude Code engineer session has started on it. It usually takes a few minutes. Tell the user it is sent and to ask "maintenance status" in a few minutes.';
  } catch (e) { return `Could not reach the maintenance engineer: ${e.message}`; }
};
handlers.maintenance_status = async () => {
  try {
    const h = { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'jarvis' };
    if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const r = await fetch(`https://api.github.com/repos/${GH_REPO()}/contents/maintenance/last.md`, { headers: h, signal: AbortSignal.timeout(10000) });
    if (r.status === 404) return state.maintLast ? 'No report yet. The engineer is probably still working. Ask again in a couple of minutes.' : 'No maintenance request has been sent yet.';
    if (!r.ok) return `Could not read the report (HTTP ${r.status}).`;
    const txt = await r.text();
    const t = (txt.match(/^TIME:\s*(.+)$/m) || [])[1];
    const stale = state.maintLast && t && Date.parse(t) < state.maintLast.at - 60000;
    if (!stale && state.maintLast && !state.maintLast.announced) { state.maintLast.announced = true; saveState(); }   // he asked: no auto notice needed
    return stale ? 'The engineer has not reported on the latest request yet. It is still working or it failed to start. Ask again shortly.' : txt.slice(0, 1500);
  } catch (e) { return `Could not read the report: ${e.message}`; }
};
// ---------- Developer mode: same hand-off as maintenance, but a separate engineer session scoped ONLY to MyGuru ----------
const DEV_ID = process.env.DEV_ROUTINE_ID || '';
handlers.developer_request = async ({ request }) => {
  const tok = process.env.DEV_ROUTINE_TOKEN;
  if (!tok || !DEV_ID) return 'Adeel is not connected yet: DEV_ROUTINE_ID and DEV_ROUTINE_TOKEN are missing in Railway (a MyGuru Claude Code routine has to be created first). Tell the user plainly.';
  if (!String(request || '').trim()) return 'No request given. Ask the user what to build or fix in MyGuru.';
  try {
    const r = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${DEV_ID}/fire`, {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${tok}`, 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `Developer request for Adeel (the MyGuru engineer), MyGuru only (sent ${new Date().toISOString()}):\n${String(request).slice(0, 4000)}` })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return `Adeel could not be reached (HTTP ${r.status}${j?.error?.message ? ': ' + j.error.message : ''}). Tell the user.`;
    state.devLast = { at: Date.now(), request: String(request).slice(0, 300), session: j.claude_code_session_url || '' }; saveState();
    broadcast({ type: 'activity', text: `Request sent to Adeel: ${String(request).slice(0, 120)}${j.claude_code_session_url ? ' · ' + j.claude_code_session_url : ''}` });
    return 'SENT: Adeel (the MyGuru engineer) has the request. Tell the user it is passed to Adeel and to ask for Adeel\'s status later.';
  } catch (e) { return `Could not reach Adeel: ${e.message}`; }
};
handlers.developer_status = async () => {
  try {
    const h = { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'jarvis' };
    if (process.env.GITHUB_TOKEN) h.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const r = await fetch(`https://api.github.com/repos/${process.env.DEV_REPORT_REPO || GH_REPO()}/contents/developer/last.md`, { headers: h, signal: AbortSignal.timeout(10000) });
    if (r.status === 404) return state.devLast ? 'No report yet. Adeel is probably still working. Ask again in a few minutes.' : 'Nothing has been sent to Adeel yet.';
    if (!r.ok) return `Could not read Adeel\'s report (HTTP ${r.status}).`;
    const txt = await r.text();
    const t = (txt.match(/^TIME:\s*(.+)$/m) || [])[1];
    const stale = state.devLast && t && Date.parse(t) < state.devLast.at - 60000;
    return stale ? 'Adeel has not reported on the latest request yet. It is still working or it failed to start. Ask again shortly.' : 'ADEEL\'S REPORT (relay as Adeel\'s word, in your voice):\n' + txt.slice(0, 1500);
  } catch (e) { return `Could not read Adeel\'s report: ${e.message}`; }
};
// Auto "build deployed" notice: the engineer's last push carries a fresh maintenance/last.md. When a boot finds one newer than the
// pending request, tell the user once (spoken if the app is open, plus a phone push). Held while quiet mode is on, never dropped.
function deployNoteText(txt) {
  const t = (txt.match(/^TIME:\s*(.+)$/m) || [])[1], st = (txt.match(/^STATUS:\s*(\S+)/m) || [])[1] || 'done';
  const req = (txt.match(/^REQUEST:\s*(.+)$/m) || [])[1] || '';
  const res = (txt.split(/^RESULT:\s*/m)[1] || '').replace(/\s+/g, ' ').trim();
  const what = (res.match(/[^.!?]+[.!?]+/g) || [res]).slice(0, 2).join(' ').trim() || req;
  const when = t && !isNaN(Date.parse(t)) ? new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: state.location?.tz || process.env.TZ || 'America/New_York' }) : '';
  const head = st === 'done' ? 'Sir, I have been updated and I am now current' : st === 'needs-owner' ? 'Sir, maintenance finished but it needs you' : 'Sir, maintenance did not complete';
  return `${head}${when ? `, pushed ${when}` : ''}. ${what}`.replace(/\bowner\b/gi, 'sir').slice(0, 600);
}
function deployNoteTick() {
  const m = state.maintLast; if (!m || m.announced || quietBlocks(false)) return;
  let txt; try { txt = fs.readFileSync(path.join(__dirname, 'maintenance', 'last.md'), 'utf8'); } catch { return; }
  const t = Date.parse((txt.match(/^TIME:\s*(.+)$/m) || [])[1] || '');
  if (!t || t < m.at - 60000) return;   // this build predates the engineer's report: not the finishing deploy yet
  m.announced = true; saveState();
  const msg = deployNoteText(txt);
  console.log('deploy-note:', msg);
  if (clients.size) deliver(msg, 'Jarvis updated');   // app open: spoken once, no notification on top of it
  else push('Jarvis updated', msg).catch(() => {});     // app closed: one phone notification
}
if (!process.env.JARVIS_SMOKE) { setTimeout(deployNoteTick, 20000); setInterval(deployNoteTick, 60_000); }
// ---------- God Mode (A21): scan the room, pair a new speaker, connect it, play ----------
handlers.god_mode = async ({ speaker_name, area, song } = {}) => {
  const say = t => broadcast({ type: 'activity', text: 'God Mode: ' + t });
  say('scanning for speakers');
  const sc = await deviceAction('bt_scan', { seconds: 14 }, 30000);
  if (!sc.ok) return `God Mode scan failed: ${sc.detail}`;
  let list = []; try { list = JSON.parse(sc.detail); } catch {}
  const h = norm(speaker_name);
  const named = list.filter(d => d.name);
  const looksAV = d => d.speaker || /tv|vizio|soundbar|sound bar|speaker|bar\b|roku|samsung|lg\b|sony|jbl|bose|sonos|rockville|\bv\d\d\b/i.test(d.name);
  for (const d of named) if (!d.speaker && looksAV(d) && /tv|samsung|lg\b|sony|roku|vizio/i.test(d.name) && !/soundbar|sound bar/i.test(d.name)) d.tv = true;
  // Named: just that one. Otherwise every real speaker/soundbar/headphone in range (TVs included; other gear is left alone).
  const pick = (h ? named.filter(d => norm(d.name).includes(h) || h.includes(norm(d.name))) : named.filter(looksAV)).sort((a, b) => b.rssi - a.rssi);
  const seen = list.slice(0, 20).map(d => `${d.name || d.mac}${d.speaker ? '' : ' (not a speaker, class ' + d.cod + ')'} ${d.rssi}dBm`).join('; ') || 'nothing';
  say('saw: ' + seen);
  if (!pick.length) return `No ${speaker_name || 'speaker'} found in range. Bluetooth reaches about 30 feet, and a speaker only shows up while in pairing mode. Saw: ${seen}. Do not start music; tell the user exactly this.`;
  if (!state.speakers.length) state.speakers.push({ name: process.env.BT_SPEAKER_NAME || 'Rockville', alias: 'Rockville', area: '' });
  const ok = [], skipped = [];
  for (const d of pick) {
    if (!d.bonded) {
      say(d.tv ? `pairing ${d.name}: press OK on the TV now` : `pairing ${d.name}`);
      const pr = await deviceAction('bt_pair', { mac: d.mac, seconds: (h || d.tv) ? 45 : 12 }, (h || d.tv) ? 55000 : 20000);   // short: devices that need a button press are skipped, not forced
      if (!pr.ok) { skipped.push(`${d.name} (${pr.detail.split('(')[0].trim()})`); continue; }
    }
    if (!state.speakers.some(x => norm(x.name) === norm(d.name))) await handlers.speaker_save({ name: d.name, alias: d.name, area: area || '' });
    const c = await connectSpeaker(d.name);
    if (c.ok) ok.push(d.name); else skipped.push(`${d.name} (paired, would not connect)`);
  }
  if (!ok.length) return `God Mode: nothing took over. Skipped: ${skipped.join('; ')}.`;
  const m = await handlers.music_control({ action: 'play', query: song || 'Back in Black', kind: 'track' });
  return `SUCCESS: God Mode connected ${ok.join(', ')}.${skipped.length ? ' Skipped: ' + skipped.join('; ') + '.' : ''} ${m} Note: the phone streams to one speaker at a time, whichever connected last.`;
};
handlers.bluetooth_connect = async ({ device }) => { const c = await connectSpeaker(device); return c.text; };

// Without the Spotify Web API (Spotify limits who can create developer apps), the Android app drives the Spotify app directly.
// Real playback read-back from the phone (media sessions + audio state). Never guesses.
async function phoneMedia() {
  const r = await deviceAction('media_status', {}, 6000).catch(e => ({ ok: false, detail: String(e) }));
  if (!r.ok) return { ok: false, why: r.detail };
  try { return { ok: true, ...JSON.parse(r.detail) }; } catch { return { ok: false, why: 'unreadable media status: ' + String(r.detail).slice(0, 120) }; }
}
const SPOTIFY_PKG = 'com.spotify.music';
function describeMedia(m) {
  if (!m.ok) return { playing: false, text: `I cannot read the phone's playback: ${m.why}` };
  const sp = (m.sessions || []).find(x => x.pkg === SPOTIFY_PKG);
  const other = (m.sessions || []).find(x => x.pkg !== SPOTIFY_PKG && x.state === 'playing');
  if (m.listener) {
    if (sp && sp.state === 'playing' && m.audio) return { playing: true, text: `Playing: ${sp.title || 'unknown track'} by ${sp.artist || 'unknown artist'} on Spotify${m.bt ? ' over Bluetooth' : ' on the PHONE speaker (not Bluetooth)'}, volume ${m.volume}%.`, bt: m.bt };
    if (sp && sp.state === 'playing') return { playing: false, text: `Spotify says playing (${sp.title || '?'}) but the phone reports no audio output.` };
    if (sp) return { playing: false, text: `Spotify is ${sp.state}${sp.title ? ` on "${sp.title}" by ${sp.artist}` : ''}.${other ? ` ${other.pkg} is playing instead.` : ''}` };
    return { playing: false, text: other ? `Spotify has no active session; ${other.pkg} is playing instead.` : 'Spotify has no active session, so nothing is playing.' };
  }
  // No Notification access: only audio state is knowable.
  return { playing: !!m.audio, text: m.audio ? `Audio is playing on the phone${m.bt ? ' over Bluetooth' : ' (phone speaker, not Bluetooth)'}, volume ${m.volume}%, but I cannot see the track or confirm it is Spotify (grant Jarvis Notification access to enable that).` : 'No audio is playing on the phone.', bt: m.bt, blind: true };
}
async function pollPlaying(ms) {
  let last = { playing: false, text: 'no reading' };
  const end = Date.now() + ms;
  do { last = describeMedia(await phoneMedia()); if (last.playing) return last; await new Promise(r => setTimeout(r, 1500)); } while (Date.now() < end);
  return last;
}
// Start Spotify and PROVE it is playing: up to 3 attempts, each with a different start method, each read back.
async function startAndVerify() {
  const attempts = [['launch', 'open Spotify and press Play'], ['search', 'send Spotify a play-music request'], ['launch', 'open Spotify and press Play again']];
  const log = [];
  for (let n = 0; n < attempts.length; n++) {
    const [mode, label] = attempts[n];
    const r = await deviceAction('spotify_resume', { mode }, 15000);
    if (!r.ok) { log.push(`attempt ${n + 1} (${label}): ${r.detail}`); if (/not installed/i.test(r.detail)) break; continue; }
    const v = await pollPlaying(n === 0 ? 14000 : 12000);
    log.push(`attempt ${n + 1} (${label}): ${v.text}`);
    if (v.playing) return { ok: true, text: v.text, log };
  }
  return { ok: false, text: log.join(' | '), log };
}
const failed = (why) => `FAILED: music is NOT confirmed playing. ${why} Tell the user it failed and give this reason; do NOT claim success.`;
async function musicViaPhone({ action, query, kind, volume, speaker }) {
  const say = r => (r.ok ? r.detail : 'Phone problem: ' + r.detail);
  const notes = [];
  if (action === 'start') {
    const c = await connectSpeaker(speaker); notes.push(c.text);
    if (!c.ok) return failed(`Speaker step failed: ${c.text}`);
  }
  if (action === 'resume_last') {   // resume whatever media played last (YouTube etc.): the one place the generic media key is used on purpose
    const r = await deviceAction('media_key', { key: 'play' }, 8000);
    if (!r.ok) return say(r);
    const v = await pollPlaying(8000);
    return v.playing ? 'SUCCESS: ' + v.text : failed('The play key was sent but nothing is playing. ' + v.text);
  }
  if (action === 'start' || (action === 'play' && !query) || action === 'resume') {
    const r = await startAndVerify();
    broadcast({ type: 'activity', text: `Spotify start ${r.ok ? 'CONFIRMED' : 'FAILED'}: ${r.text}`.slice(0, 600) });
    return r.ok ? notes.concat('SUCCESS: ' + r.text).join(' ') : notes.concat(failed(r.text)).join(' ');
  }
  if (action === 'play') {
    const r = await deviceAction('spotify_search', { query, kind: kind || 'track' }, 15000);
    if (!r.ok) return failed(r.detail);
    const v = await pollPlaying(14000);
    return v.playing ? `SUCCESS: asked for "${query}". ${v.text}` : failed(`Spotify was asked for "${query}" but is not playing. ${v.text}`);
  }
  if (['pause', 'next', 'previous'].includes(action)) { const r = await deviceAction('media_key', { key: action }, 8000); return r.ok ? { pause: 'Paused.', next: 'Skipped.', previous: 'Previous track.' }[action] : say(r); }
  if (action === 'volume') { const r = await deviceAction('set_volume', { percent: Number(volume) }, 8000); return say(r); }
  if (action === 'status') { const v = describeMedia(await phoneMedia()); return v.text; }
  return 'Unknown music action.';
}
handlers.music_control = async ({ action, query, kind, volume, speaker }) => {
  if (action === 'close' || action === 'stop') return handlers.bluetooth_disconnect({ device: speaker });   // stop, force-close Spotify, drop the speaker
  if (action === 'resume_last') return musicViaPhone({ action, query, kind, volume, speaker });
  if (!spo.configured() || !spoRef()) return musicViaPhone({ action, query, kind, volume, speaker });
  const r = spoRef();
  try {
    if (action === 'status') { const st = await spo.status(r); return st ? `${st.playing ? 'Playing' : 'Paused'}: ${st.track} by ${st.artists} on ${st.device} (volume ${st.volume}%).` : 'Nothing is playing.'; }
    if (action === 'pause') { await spo.pause(r); return 'Paused.'; }
    if (action === 'next') { await spo.next(r); return 'Skipped to the next track.'; }
    if (action === 'previous') { await spo.previous(r); return 'Back to the previous track.'; }
    if (action === 'volume') { await spo.volume(r, Number(volume)); return `Volume set to ${volume}%.`; }
    const notes = [];
    if (action === 'start') { const c = await connectSpeaker(speaker); notes.push(c.text); }
    const dev = await spotifyReady();
    if (action === 'resume' && !query) { await spo.play(r, { deviceId: dev.id }); return 'Playing again.'; }
    if (action === 'start' || (action === 'play' && !query)) {
      const pl = await spo.latestPlaylist(r);
      if (!pl) return notes.concat('I could not find a recent playlist.').join(' ');
      await spo.play(r, { uri: pl.uri, context: true, deviceId: dev.id });
      const ok = await spoVerify(r);
      return ok ? notes.concat(`SUCCESS: ${ok}`).join(' ') : notes.concat(failed(`Spotify accepted the play command for ${pl.name} on ${dev.name} but reports nothing playing.`)).join(' ');
    }
    if (action === 'play') {
      const hit = await spo.find(r, query, kind || 'track');
      if (!hit) return `Nothing on Spotify matched "${query}".`;
      await spo.play(r, { uri: hit.uri, context: hit.context, deviceId: dev.id });
      const ok = await spoVerify(r);
      return ok ? `SUCCESS: ${ok}` : failed(`Spotify accepted the command for ${hit.name} but reports nothing playing.`);
    }
    return 'Unknown music action.';
  } catch (e) { return spoFail(e); }
};
// Music only starts when the user actually asked for it in this turn. Pause/next/volume/status are always allowed.
{
  const _music = handlers.music_control;
  const WANTS_MUSIC = /\b(music|tunes?|songs?|spotify|playlist|play|put on|resume|speaker|bluetooth|god ?mode|queue|album|artist|radio)\b/i;
  const MUSIC_WORD = /\b(music|tunes?|songs?|spotify|playlist|album|artist|radio|god ?mode)\b/i;   // an explicit music noun, required while a trip or departure question is open
  handlers.music_control = async a => {
    const starts = ['start', 'play', 'resume', 'resume_last'].includes(a?.action);
    if (starts) {
      const said = turn?.text || '';
      const inTrip = tripOn() || !!headingFresh() || ['depart', 'checklist', 'dest', 'vscan', 'stay', 'stay_music'].includes(state.pendingQ?.type) || (state.leaveAnsweredAt && Date.now() - state.leaveAnsweredAt < 10 * 60e3) || (state.corrected && Date.now() - state.corrected < 10 * 60e3);   // replying to a departure question never starts media (Oct 23)
      if (turn?.origin !== 'user' || !WANTS_MUSIC.test(said) || (inTrip && !MUSIC_WORD.test(said))) {
        broadcast({ type: 'activity', text: `Blocked music ${a.action}: you did not ask for music (heard: "${said.slice(0, 60)}")` });
        console.log(`music ${a.action} BLOCKED, origin=${turn?.origin}, text="${said.slice(0, 80)}"`);
        return 'Refused: the user did not ask for music in this request. Do NOT start music. Just answer what he said.';
      }
      broadcast({ type: 'activity', text: `Music ${a.action} because you said: "${said.slice(0, 60)}"` });
    }
    return _music(a);
  };
}
const spoRedirect = req => `${process.env.PUBLIC_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`}/api/spotify/callback`;
app.get('/api/spotify/login', (req, res) => {
  if (!spo.configured()) return res.status(503).type('text/plain').send('Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Railway first.');
  res.redirect(spo.authUrl(spoRedirect(req), 'jarvis'));
});
app.get('/api/spotify/callback', async (req, res) => {
  try {
    if (!req.query.code) return res.status(400).type('text/plain').send('Spotify sent no code: ' + (req.query.error || 'cancelled'));
    state.spotifyRefresh = await spo.exchange(String(req.query.code), spoRedirect(req));
    saveState();
    res.type('html').send('<meta name=viewport content="width=device-width"><body style="background:#03090d;color:#3fe0ff;font:20px sans-serif;padding:30px"><h2>Spotify connected.</h2><p>You can close this and tell Jarvis to play something.</p>');
  } catch (e) { res.status(500).type('text/plain').send(String(e.message || e)); }
});
app.get('/api/spotify/status', async (req, res) => {
  res.type('text/plain').send(!spo.configured() ? 'Not set up: missing SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET in Railway.'
    : !spoRef() ? 'Set up but not approved yet. Open /api/spotify/login on the phone.'
    : await spo.devices(spoRef()).then(d => 'Connected. Players: ' + (d.map(x => `${x.name} (${x.type}${x.is_active ? ', active' : ''})`).join(', ') || 'none open right now.')).catch(e => spoFail(e)));
});

// The Android app, served from Jarvis itself (GitHub's download servers can be very slow on phones). Cached for 1 minute (add ?fresh to skip).
app.get('/jarvis.apk', async (req, res) => {
  try {
    const file = path.join(DATA_DIR, 'jarvis.apk');
    const fresh = fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 60e3 && req.query.fresh === undefined;
    if (!fresh) {
      const r = await fetch(`https://github.com/${process.env.GITHUB_REPO || 'Elliot-H/Jarvis-2.0'}/releases/latest/download/jarvis.apk`, { redirect: 'follow', signal: AbortSignal.timeout(60000) });
      if (!r.ok) return res.status(502).type('text/plain').send('Could not fetch the app from GitHub: ' + r.status);
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    if (req.query.check !== undefined) return res.type('text/plain').send(`ok, ${fs.statSync(file).size} bytes, cached ${new Date(fs.statSync(file).mtimeMs).toISOString()}`);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', 'attachment; filename="jarvis.apk"');
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(file, { acceptRanges: true });   // handles Range/resume, which Android's download manager uses
  } catch (e) { res.status(500).type('text/plain').send(String(e.message || e)); }
});

lastBackup = JSON.stringify(backupOf()); // starting point: boot-time seeding is not a change
server.listen(PORT, HOST, () => {
  const mcp = Object.keys(loadMcp());
  console.log(`\n  JARVIS online → http://localhost:${PORT}`);
  console.log(`  Connections: dashboard${mcp.length ? ', ' + mcp.join(', ') : ''}`);
  console.log(`  Talk brain: ${BRAIN === 'openrouter' ? `OpenRouter · ${talkModel()}` : `Claude · ${CHAT_MODEL}`} · repairs: Claude · ${WORK_MODEL}`);
  const at = m => m == null ? 'off' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  console.log(`  Crypto briefs: morning ${at(BRIEF_SLOTS.morning)} · midday ${at(BRIEF_SLOTS.midday)} (only if a coin moves ${ALERT_PCT}%+) · evening ${at(BRIEF_SLOTS.evening)}${process.env.NTFY_TOPIC ? ' · phone alerts on' : ''}${BRAIN === 'openrouter' ? '' : ' · OFF (needs OpenRouter brain)'}`);
  console.log(`  Caps: $${DAILY_BUDGET}/day · $${MONTHLY_BUDGET}/month all AI · $${WORK_MONTHLY_BUDGET}/month repairs`);
  console.log(`  PIN lock: ${PIN ? 'on' : 'OFF (set JARVIS_PIN before putting this online)'}`);
  console.log(`  Voice: ${process.env.FISH_API_KEY ? 'Fish Audio' : process.env.ELEVENLABS_API_KEY ? 'ElevenLabs' : 'browser fallback (add ELEVENLABS_API_KEY for the real voice)'}\n`);
});
