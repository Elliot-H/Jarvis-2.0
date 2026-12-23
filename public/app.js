/* J.A.R.V.I.S. HUD client
 * - Wake word + push-to-talk via the browser's speech recognition (Chrome / Edge)
 * - Speaks with ElevenLabs through the server, falls back to the browser voice
 * - Reactor visual reacts to state + live audio level
 * URL flags:  ?display=1  → display-only screen (no mic, no voice, no boot) for Pi kiosks / extra monitors
 */
(() => {
  // Inside the Android app: use the phone's own speech engine (WebView has none). Installed here so it is
  // in place before the page looks for SpeechRecognition, whatever the app did or did not inject.
  if (window.AndroidSTT && !window.__sttShim) {
    window.__sttShim = true;
    let cur = null;
    function SR() { this.continuous = false; this.interimResults = false; this.lang = 'en-US'; this.maxAlternatives = 1; this._on = false; }
    SR.prototype.start = function () {
      // A session that never reported back must not block the mic forever.
      if (this._on && Date.now() - this._t < 12000) throw new Error('InvalidStateError');
      if (this._on) { try { window.AndroidSTT.abort(); } catch {} }
      cur = this; this._on = true; this._t = Date.now(); window.AndroidSTT.start(this.lang || 'en-US');
    };
    SR.prototype.stop = function () { window.AndroidSTT.stop(); };
    SR.prototype.abort = function () { window.AndroidSTT.abort(); };
    window.__stt = {
      ev: function (t, d) {
        if (t === 'diag') { window.__sttDiag && window.__sttDiag(d); return; }
        if (t === 'level') { window.__sttLevel && window.__sttLevel(parseFloat(d), 'rms'); return; }   // mic loudness from the phone recognizer (voice gate)
        const r = cur; if (!r) return;
        r._t = Date.now();
        if (t === 'start') r.onstart && r.onstart({});
        else if (t === 'result') {
          const res = [{ transcript: d.text, confidence: 0.9 }]; res.isFinal = !!d.final; res.item = function (i) { return this[i]; };
          const list = [res]; list.item = function (i) { return this[i]; };
          r.onresult && r.onresult({ resultIndex: 0, results: list });
        }
        else if (t === 'error') r.onerror && r.onerror({ error: d });
        else if (t === 'end') { r._on = false; r.onend && r.onend({}); }
      }
    };
    window.SpeechRecognition = SR; window.webkitSpeechRecognition = SR;
  }
})();
(() => {
  const $ = s => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const DISPLAY_ONLY = params.get('display') === '1';
  window.__sttDiag = t => { try { addActivity('Phone mic: ' + t); } catch {} };

  let cfg = { name: 'JARVIS', wakeWord: 'jarvis', userTitle: 'sir', elevenlabs: false };
  let ws, state = 'idle', level = 0, targetLevel = 0;
  let audioCtx, ttsAnalyser, micAnalyser, freq = new Uint8Array(128);
  let speaking = false, currentAudio = null;
  let silentMuted = false, silentUntil = 0;   // the mic is muted because of silent mode (restored when it ends); kept across reloads
  try { silentMuted = localStorage.getItem('jarvis.silentMuted') === '1'; silentUntil = Number(localStorage.getItem('jarvis.silentUntil')) || 0; } catch {}
  const markSilentMute = (on, until) => { silentMuted = !!on; silentUntil = on ? (Number(until) || silentUntil || Date.now() + 8 * 3600e3) : 0; try { if (on) { localStorage.setItem('jarvis.silentMuted', '1'); localStorage.setItem('jarvis.silentUntil', String(silentUntil)); } else { localStorage.removeItem('jarvis.silentMuted'); localStorage.removeItem('jarvis.silentUntil'); } } catch {} };
  let silent = false;   // silent / text-only mode (server-owned): no speech, no filler clips
  let hush = false;   // mute mode (server-owned): no speech, acks or fillers; the mic stays on so "I'm back" can be heard
  let muted = false; try { if (!localStorage.getItem('jarvis.muteFix1')) { localStorage.setItem('jarvis.muteFix1', '1'); localStorage.removeItem('jarvis.muted'); } muted = localStorage.getItem('jarvis.muted') === '1'; } catch {}   // one-time: clear a mute left on by the old full-silence build of silent mode

  // ======================= state =======================
  const LABEL = { idle: 'STANDBY', listening: 'LISTENING', thinking: 'PROCESSING', speaking: 'SPEAKING', offline: 'OFFLINE' };
  function setState(s, { echo = true } = {}) {
    state = s;
    document.body.dataset.state = s;
    $('#coreState').textContent = LABEL[s] || s.toUpperCase();
    const chip = $('#chipState');
    chip.className = 'chip ' + (s === 'offline' ? 'bad' : s === 'thinking' ? 'warn' : 'ok');
    chip.querySelector('span').textContent = LABEL[s] || s;
    $('#micBtn').classList.toggle('on', s === 'listening');
    $('#coreHint').textContent =
      s === 'listening' ? 'Go ahead, ' + cfg.userTitle + '…' :
      s === 'thinking' ? 'Working on it' :
      s === 'speaking' ? 'Click the core or press SPACE to interrupt' :
      `Say "${window.AndroidWake ? 'Hey ' + cap(cfg.wakeWord) : cap(cfg.wakeWord)}" or press SPACE`;
    if (echo && !DISPLAY_ONLY && ws?.readyState === 1 && (s === 'listening' || s === 'speaking' || s === 'idle'))
      ws.send(JSON.stringify({ type: 'state', state: s }));
    if (muted) paintMute();
  }
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

  // ======================= clock =======================
  function tick() {
    const d = new Date();
    $('#clockTime').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    $('#clockDate').textContent = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase();
  }
  setInterval(tick, 1000); tick();

  // ======================= websocket =======================
  let lostMidRequest = false; // a redeploy killed the socket while a request was in flight: its answer will never come
  let reconnectTimer = null;
  function connect() {
    // ONE socket only: send() and onclose both used to call connect(), so a drop left two live sockets and every message arrived (and was sent) twice.
    clearTimeout(reconnectTimer); reconnectTimer = null;
    if (ws && ws.readyState <= 1) return;
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    const me = ws;
    ws.onopen = () => { lastRx = Date.now(); try { if (outSilent) { ws.send(JSON.stringify(outSilent)); outSilent = null; } } catch {} try { drainOutbox(); } catch {} try { if (lostMidRequest && inflight && Date.now() - inflight.t < 60000) { ws.send(JSON.stringify(inflight.o)); lostMidRequest = false; addActivity('Link dropped mid-command; re-sent it automatically.'); inflight = null; } } catch {} try { if (booted && document.visibilityState === 'visible') setTimeout(() => send({ type: 'resume' }), 300); } catch {} if (window.AndroidDevice) ws.send(JSON.stringify({ type: 'hello', device: true })); try { const b = JSON.parse(localStorage.getItem('jarvis.backup') || 'null'); if (b) ws.send(JSON.stringify({ type: 'restore', data: b })); } catch {} chip('#chipLink', 'ok', 'LINK'); try { window.__micKick && window.__micKick(); } catch {} if (state === 'offline') setState('idle', { echo: false }); if (lostMidRequest) { lostMidRequest = false; stopFillers(); addLog('system', 'Connection dropped while I was working on that (server restarting). Please say it again.'); } };
    ws.onclose = () => { if (ws !== me) return; if (state === 'thinking') lostMidRequest = true; chip('#chipLink', 'bad', 'LINK'); setState('offline', { echo: false }); clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connect, 2000); };
    ws.onmessage = e => { if (ws !== me) return; lastRx = Date.now(); const d = JSON.parse(e.data); if (d.type === 'pong') return; if (d.type === 'say' || d.type === 'log' || d.type === 'thinking' || d.type === 'reply') inflight = null; handle(d); };
  }
  // Spoken commands must never be lost to a dropped link: hold them (up to 90s) and deliver the moment the socket is back.
  const outbox = []; let inflight = null, lastRx = Date.now();
  // Heartbeat: a socket that died silently (cell handoff, sleep) looks open, so commands vanished. Ping every 10 s; no traffic for 25 s = drop and reconnect.
  setInterval(() => { try { if (ws?.readyState === 1) { if (Date.now() - lastRx > 25000) { ws.close(); return; } ws.send('{"type":"ping"}'); } } catch {} }, 10000);
  // Do-not-interrupt gate (phone side): an unprompted 'say' (alert, reminder, travel line) never plays while speech is being heard,
  // an utterance is pending, or a reply to the user is still due. It waits here and is released one at a time, 7s after the user stops and Jarvis has finished.
  let replyDue = 0, lastVoice = 0; const heldSays = []; let heldLast = 0;
  // ---- Voice gate (turn-taking, 2026-11-17): acoustic voice detection on top of the recognizer's words. ----
  // Jarvis does not end the turn, and does not start a reply, while the mic still hears the user's voice.
  // Loud = above an adaptive noise floor by a margin AND above a fixed minimum (raised so room noise and breathing pauses do not count).
  // Sources: the phone recognizer's levels (Android app, dB-ish: silence about -2, talking 5+) or the desktop mic meter (0..1).
  const VAD_HANG_MS = 1400;     // this long with no voice = he has finished (end-of-speech silence)
  const VAD_MAX_HOLD_MS = 6000; // never wait more than this extra for the voice to stop (steady noise must not hang a command)
  const vad = { floor: null, lastLoud: 0, lastSample: 0, run: 0 };
  function vadSample(v, kind) {
    if (!Number.isFinite(v)) return;
    const now = Date.now(); vad.lastSample = now;
    if (vad.floor == null || vad.kind !== kind) { vad.floor = v; vad.kind = kind; }
    vad.floor = v < vad.floor ? vad.floor * 0.6 + v * 0.4 : vad.floor + (v - vad.floor) * 0.01;   // falls fast, rises slowly: tracks room noise, not speech
    const loud = kind === 'rms' ? v >= Math.max(4.5, vad.floor + 3) : v >= Math.max(0.16, vad.floor * 2 + 0.05);
    vad.run = loud ? vad.run + 1 : 0;
    if (vad.run >= 2) vad.lastLoud = now;   // two loud samples in a row: a click or bump is not a voice
  }
  window.__sttLevel = vadSample;
  const voiceActive = () => Date.now() - vad.lastSample < 1000 && Date.now() - vad.lastLoud < VAD_HANG_MS;
  const HOLD_MS = 7000;
  const userBusy = () => Date.now() - lastVoice < HOLD_MS || !!pending || !!carry || speaking || (replyDue && Date.now() - replyDue < 4 * 60e3);
  setInterval(() => {
    if (!heldSays.length) return;
    const h0 = heldSays[0], replyOk = h0.reply && !pending && !carry && !speaking && !voiceActive() && Date.now() - lastVoice > 1200;   // a held answer to HIS question goes as soon as he stops
    // Never hold an answer for long: a mic that keeps re-opening (words stuck in pending/carry, steady noise) left replies held forever = Jarvis "not responding" (2026-11-17).
    const overdue = Date.now() - h0.t > (h0.reply ? 4000 : 20000);
    if (!replyOk && !overdue && (userBusy() || Date.now() - heldLast < 6000)) return;
    const h = heldSays.shift(); if (Date.now() - h.t > 2 * 3600e3) return;
    if (h.reply) replyDue = 0;
    heldLast = Date.now(); handle(h.m);
  }, 250);
  let outSilent = null;   // a silent-mode on/off made while the link was down: sent on reconnect, so the server does not switch it back
  function send(o) {
    if (o && (o.type === 'silent_on' || o.type === 'silent_off')) { if (ws?.readyState === 1) { outSilent = null; ws.send(JSON.stringify(o)); } else { outSilent = o; if (!ws || ws.readyState > 1) { try { connect(); } catch {} } } return; }
    if (o && (o.type === 'ask' || o.type === 'wake')) replyDue = Date.now();
    if (o && o.type === 'ask' && !o.rid) { o.rid = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); inflight = { o, t: Date.now() }; }
    if (ws?.readyState === 1) { ws.send(JSON.stringify(o)); return; }
    if (o && o.type === 'ask') {
      outbox.push({ o, t: Date.now() });
      try { addActivity('Link was down; holding your message and sending it as soon as it is back.'); } catch {}
      if (!ws || ws.readyState > 1) { try { connect(); } catch {} }
    }
  }
  function drainOutbox() {
    while (outbox.length && ws?.readyState === 1) { const m = outbox.shift(); if (Date.now() - m.t < 90000) ws.send(JSON.stringify(m.o)); }
  }
  // Report screen errors to the server so Jarvis can read and fix them
  const reportErr = t => { try { send({ type: 'client_error', text: `${t} | ${navigator.userAgent.slice(0, 80)}` }); } catch {} };
  window.addEventListener('error', e => reportErr(`${e.message} @ ${e.filename}:${e.lineno}`));
  window.addEventListener('unhandledrejection', e => reportErr('promise: ' + (e.reason?.stack || e.reason)));
  function chip(sel, cls, txt) { const c = $(sel); c.className = 'chip ' + cls; if (txt) c.querySelector('span').textContent = txt; }

  function handle(m) {
    switch (m.type) {
      case 'open_url': // one-time logins (PSN for the PS5 pairing) open inside the Jarvis app; only same-origin paths
        if (window.AndroidDevice && typeof m.url === 'string' && m.url.startsWith('/api/')) setTimeout(() => { location.href = m.url; }, 1500);
        break;
      case 'state':
        if (m.state === 'thinking') { setState('thinking', { echo: false }); ticker('Processing…'); }
        else if (DISPLAY_ONLY) setState(m.state, { echo: false });
        break;
      case 'build': try { const k = 'jarvis.build', prev = localStorage.getItem(k); localStorage.setItem(k, m.id); if (prev && prev !== m.id && !speaking && state !== 'thinking') location.reload(); } catch {} break;   // a new version shipped: load it
      case 'log': addLog(m.role === 'user' ? 'user' : 'system', m.text); break;
      case 'activity': addActivity(m.text); ticker(m.text); break;
      case 'device':
        if (m.action === 'bt_scan') {   // nearby Bluetooth device names: answered by the app's BtScanBridge
          if (!window.AndroidBtScan) { send({ type: 'device_result', id: m.id, ok: false, detail: JSON.stringify({ ok: false, detail: 'This app build cannot scan Bluetooth yet. Install the newest Jarvis app.' }) }); break; }
          try { window.AndroidBtScan.scan(m.id); } catch (e) { send({ type: 'device_result', id: m.id, ok: false, detail: JSON.stringify({ ok: false, detail: String(e) }) }); }
          break;
        }
        if (m.action === 'obd_scan' || m.action === 'obd_clear') { // vehicle OBD dongle: answered by the app's ObdBridge
          if (!window.AndroidObd) { send({ type: 'device_result', id: m.id, ok: false, detail: 'This app build cannot read OBD dongles yet. Install the newest Jarvis app.' }); break; }
          try { window.AndroidObd[m.action === 'obd_clear' ? 'clearCodes' : (m.fast && window.AndroidObd.scanFast ? 'scanFast' : 'scan')](m.id, String(m.dongle || '')); } catch (e) { send({ type: 'device_result', id: m.id, ok: false, detail: String(e) }); }
          break;
        }
        if (window.AndroidDevice) { try { window.AndroidDevice.run(JSON.stringify(m)); } catch (e) { send({ type: 'device_result', id: m.id, ok: false, detail: String(e) }); } }
        break;
      case 'backup': try { localStorage.setItem('jarvis.backup', JSON.stringify(m.data)); } catch {} break;
      case 'silent': silent = !!m.on; if (silent) { stopFillers(); stopSpeaking(true); }
        // Silent mode = really quiet: mic, recognizer and wake word engine shut (muteMic). Ends by typing "silent mode off", tapping TEXT ONLY or the mic, or after 8 h.
        if (silent) { if (!muted) { if (booted) muteMic(false); else { muted = true; try { localStorage.setItem('jarvis.muted', '1'); } catch {} paintMute(); } } markSilentMute(true, m.until); }
        else if (silentMuted) { markSilentMute(false); if (booted) unmuteMic(); else { muted = false; try { localStorage.removeItem('jarvis.muted'); } catch {} paintMute(); } }
        window.__silent = silent;
        chip('#chipVoice', silent ? 'warn' : (cfg.elevenlabs ? 'ok' : 'warn'), silent ? 'TEXT ONLY' : (cfg.elevenlabs ? (cfg.voiceProvider || 'ELEVENLABS') : 'BASIC VOICE')); break;
      case 'mute': hush = !!m.on; window.__hush = hush; if (hush) { stopFillers(); stopSpeaking(true); caption(''); }
        chip('#chipVoice', hush ? 'bad' : silent ? 'warn' : (cfg.elevenlabs ? 'ok' : 'warn'), hush ? 'SILENT' : silent ? 'TEXT ONLY' : (cfg.elevenlabs ? (cfg.voiceProvider || 'ELEVENLABS') : 'BASIC VOICE'));
        addActivity(hush ? 'Mute mode on. Say "I\'m back" or "silent off" to end it.' : 'Mute mode off.'); break;
      case 'voice':   // server switched between the Fish voice and its backup
        voiceBackup = m.mode === 'backup';
        if (!silent && !hush) chip('#chipVoice', voiceBackup ? 'warn' : 'ok', voiceBackup ? 'BACKUP VOICE' : (cfg.voiceProvider || 'ELEVENLABS'));
        if (voiceBackup && m.reason) addActivity('Voice: ' + m.reason); else if (!voiceBackup) addActivity('Primary voice restored.');
        break;
      case 'listen': if (!muted && !speaking) { manualMicUntil = Date.now() + 20000; goActive({ ms: 20000 }); } break;   // the question was already spoken by the phone service: just open the mic for the answer
      case 'say':
        if (!m.__rel) { if (!DISPLAY_ONLY && (pending || carry || Date.now() - lastVoice < 2500 || voiceActive())) { if (heldSays.length < 25) heldSays.push({ m: { ...m, __rel: 1, __reply: !!replyDue }, t: Date.now(), reply: !!replyDue }); break; } if (replyDue) { replyDue = 0; m.__reply = true; } else if (!DISPLAY_ONLY && userBusy()) { if (heldSays.length < 25) heldSays.push({ m: { ...m, __rel: 1 }, t: Date.now() }); break; } }
        if (m.memo) saveMemo(m.memo);
        { const k = String(m.text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); if (k && !m.__reply && handle.lastSay && handle.lastSay.k === k && Date.now() - handle.lastSay.t < (/\?\s*$/.test(String(m.text || '')) ? 180000 : 20000)) { addActivity('Dropped a duplicate reply.'); break; } handle.lastSay = { k, t: Date.now() }; }
        ticker('');
        if (m.text) addLog('jarvis', m.text);
        if (!lat.done && !lat.reply) lat.reply = Date.now();
        if (m.speak && !silent && !hush && !DISPLAY_ONLY && booted) {
          // An acknowledgement is still playing: have the server make the reply's first voice chunk now, so it is ready when the ack ends.
          if (filler.cur && cfg.elevenlabs) { try { const c0 = speechChunks(stripForSpeech(m.text || ''))[0]; if (c0) fetch('/api/tts?prefetch=1&text=' + encodeURIComponent(c0.trim())).catch(() => {}); } catch {} }
          afterFiller(() => speak(m.text));
        }
        else { stopFillers(); if (!hush) caption(m.text); setState('idle', { echo: false }); if (!DISPLAY_ONLY && booted && !hush) afterReply(m.text); }
        break;
      case 'stats': renderStats(m.stats); break;
      case 'panels': renderPanels(m.panels); break;
      case 'social_preview': showSocialPreview(m.url); break;
      case 'batch_pick': showBatch(); break;   // "analyze these uploads" with nothing queued: open the batch screen (picking files needs a tap)
      case 'holdings': renderHoldings(m); break;
      case 'elis': renderElis(m); break;
      case 'elisHunt': break;
      case 'watchlist': renderWatchlist(m); break;
      case 'connections': renderConns(m.connections); break;
      case 'meta': break;
      case 'spend': {
        const f = n => '$' + (n < 0.01 ? Number(n).toFixed(4) : Number(n).toFixed(2));
        addActivity(`Cost ${f(m.turn)} · today ${f(m.today)} of $${m.limit}`);
        const c = document.querySelector('#chipCost'); if (c) { c.className = 'chip ' + (m.today > m.limit * 0.8 ? 'warn' : 'ok'); c.querySelector('span').textContent = 'TODAY ' + f(m.today); }
        break;
      }
    }
  }

  // ======================= log / activity / caption =======================
  let lastLogged = { kind: '', k: '', t: 0 };
  function addLog(kind, text) {
    { const k = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); if (k && lastLogged.kind === kind && lastLogged.k === k && Date.now() - lastLogged.t < (kind === 'jarvis' ? 20000 : 6000) && kind !== 'system') return; lastLogged = { kind, k, t: Date.now() }; }   // same Jarvis line twice in the log: show it once
    const who = kind === 'user' ? 'YOU' : kind === 'jarvis' ? cfg.name.toUpperCase() : 'SYSTEM';
    const el = document.createElement('div');
    el.className = 'msg ' + kind;
    el.innerHTML = `<span class="who">${who} · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>`;
    el.appendChild(document.createTextNode(text));
    const log = $('#log'); log.appendChild(el);
    while (log.children.length > 80) log.firstChild.remove();
    log.scrollTop = log.scrollHeight;
  }
  function addActivity(text) {
    const li = document.createElement('li');
    li.innerHTML = `<b>${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</b>`;
    li.appendChild(document.createTextNode(text));
    const a = $('#activity'); a.prepend(li);
    while (a.children.length > 30) a.lastChild.remove();
  }
  let tickerT;
  function ticker(t) { clearTimeout(tickerT); $('#ticker').textContent = t ? '▸ ' + t : ''; if (t) tickerT = setTimeout(() => $('#ticker').textContent = '', 12000); }
  let capT, capI;
  function caption(text, { typed = true, pre = '>>' } = {}) {
    clearInterval(capI); clearTimeout(capT);
    const c = $('#caption');
    if (!text) { c.innerHTML = ''; return; }
    c.innerHTML = `<span class="pre">${pre}</span><span class="t"></span>`;
    const t = c.querySelector('.t');
    if (!typed) t.textContent = text;
    else { let i = 0; capI = setInterval(() => { t.textContent = text.slice(0, i += 2); if (i >= text.length) clearInterval(capI); }, 28); }
    capT = setTimeout(() => { if (!speaking) c.innerHTML = ''; }, Math.max(6000, text.length * 90));
  }

  // ======================= stats / panels / conns =======================
  const prevVals = {};
  function renderStats(stats) {
    const box = $('#stats');
    const list = Object.values(stats || {});
    $('#statCount').textContent = list.length;
    if (!list.length) {
      box.innerHTML = `<div class="empty"><div class="empty-ring"></div><p>No feeds online.</p><small>Data appears here when functions are connected.</small></div>`;
      return;
    }
    box.innerHTML = '';
    list.sort((a, b) => (a.group || '').localeCompare(b.group || '')).forEach(s => {
      const el = document.createElement('div');
      el.className = 'stat' + (prevVals[s.id] !== undefined && prevVals[s.id] !== s.value ? ' flash' : '');
      prevVals[s.id] = s.value;
      const dir = s.delta ? (s.delta.trim().startsWith('-') ? 'down' : 'up') : '';
      el.innerHTML = `<div class="g"></div><div class="l"></div><div class="v"><span class="vv"></span>${s.delta ? `<span class="d ${dir}"></span>` : ''}</div>`;
      el.querySelector('.g').textContent = s.group || '';
      el.querySelector('.l').textContent = s.label;
      el.querySelector('.vv').textContent = s.value;
      if (s.delta) el.querySelector('.d').textContent = s.delta;
      if (s.trend?.length > 1) el.appendChild(spark(s.trend));
      el.title = (s.source ? 'Source: ' + s.source + '\n' : '') + 'Updated ' + new Date(s.updatedAt).toLocaleString();
      box.appendChild(el);
    });
  }
  function spark(pts) {
    const w = 120, h = 26, mn = Math.min(...pts), mx = Math.max(...pts), r = mx - mn || 1;
    const d = pts.map((p, i) => `${(i / (pts.length - 1)) * w},${h - 2 - ((p - mn) / r) * (h - 4)}`).join(' ');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('preserveAspectRatio', 'none');
    svg.innerHTML = `<polyline points="0,${h} ${d} ${w},${h}" fill="rgba(63,224,255,.12)" stroke="none"/><polyline points="${d}" fill="none" stroke="#3fe0ff" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
    return svg;
  }
  function renderPanels(panels) {
    const box = $('#panels'); box.innerHTML = '';
    Object.values(panels || {}).forEach(p => {
      const el = document.createElement('div'); el.className = 'panel';
      el.innerHTML = `<h3><span></span><button title="Close">✕</button></h3><div class="pb"></div>`;
      el.querySelector('h3 span').textContent = p.title.toUpperCase();
      el.querySelector('.pb').innerHTML = mdLite(p.body);
      if (/watch|signal|crypto|alert|holding|position|buy/i.test(p.title)) linkTickers(el.querySelector('.pb'));
      el.querySelector('button').onclick = () => el.remove();
      box.appendChild(el);
    });
  }
  const CRYPTO_TK = new Set('BTC ETH SOL XRP ADA DOGE AVAX DOT LINK LTC BNB MATIC TRX SHIB UNI ATOM XLM BCH NEAR APT ARB OP PEPE SUI TON NIGHT'.split(' '));
  const NOTK = new Set('USD USDT RSI MACD SMA ATR EMA BUY SELL HOLD WATCH STOP THE AND FOR NOT NEW ALL ETF CEO IPO API HUD PNL N/A TODAY'.split(' '));
  function linkTickers(root) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [];
    while (w.nextNode()) if (!w.currentNode.parentElement.closest('a')) nodes.push(w.currentNode);
    for (const n of nodes) {
      if (!/\b[A-Z]{2,5}\b/.test(n.nodeValue)) continue;
      const f = document.createDocumentFragment();
      n.nodeValue.split(/\b([A-Z]{2,5})\b/).forEach((t, i) => {
        if (i % 2 && !NOTK.has(t)) { const a = document.createElement('a'); a.className = 'tk'; a.href = '/chart?s=' + t; a.textContent = t; f.appendChild(a); if (CRYPTO_TK.has(t)) { const c = document.createElement('span'); c.className = 'coin'; c.title = 'Crypto: trades 24/7'; c.innerHTML = '&#8383;'; f.appendChild(c); } } else f.appendChild(document.createTextNode(t));
      });
      n.replaceWith(f);
    }
  }
  let holdAt = 0;
  const COIN = '<span class="coin" title="Crypto: trades 24/7">&#8383;</span>';
  const chartA = sym => { const s = String(sym).replace('/USD', ''); return `<a class="tk" href="/chart?s=${encodeURIComponent(sym.includes('/') ? s + '-USD' : s)}">${esc(s)}</a>${/\/USD$/.test(sym) ? COIN : ''}`; };
  const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const isCrypto = p => p.kind === 'crypto' || p.feed === 'crypto' || /\/USD$/.test(p.symbol) || CRYPTO_TK.has(String(p.symbol).replace(/[\/-]?USDT?$/, '').toUpperCase());
  const atag = p => isCrypto(p) ? '<small class="atag cr">CRYPTO</small>' : '<small class="atag st">STOCK</small>';
  function renderHoldings(m) {
    const fr = $('#holdFrame'), box = $('#holdings'); if (!fr || !box) return;
    const list = m.positions || [];
    holdAt = m.at || Date.now();
    if (!list.length) { fr.style.display = 'none'; return; }
    const usd = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const px = n => '$' + (n >= 1 ? n.toFixed(2) : n.toPrecision(3));
    const DUST_MAX = 5;   // HUD only: positions under $5 go in the DUST group (server alert dust threshold is separate)
    const main = list.filter(p => p.value >= DUST_MAX).sort((x, y) => y.value - x.value), dust = list.filter(p => p.value < DUST_MAX).sort((x, y) => y.value - x.value);
    const vcl = { BUY: 'up', WATCH: '', AVOID: 'dn' };
    const spark = pts => { if (!pts || pts.length < 2) return ''; const lo = Math.min(...pts), hi = Math.max(...pts), r = hi - lo || 1; return `<svg class="spk" viewBox="0 0 60 16" preserveAspectRatio="none"><polyline fill="none" stroke="${pts[pts.length - 1] >= pts[0] ? '#4dff9a' : '#ff6b6b'}" stroke-width="1.2" points="${pts.map((v, i) => (i * 60 / (pts.length - 1)).toFixed(1) + ',' + (15 - (v - lo) / r * 14).toFixed(1)).join(' ')}"/></svg>`; };
    const rec = p => `<tr class="rec"><td colspan="4">${spark(p.spark)} <b class="${vcl[p.verdict] || ''}">${p.verdict || '…'}</b> <small>${p.stop ? 'trail stop ' + px(p.stop) : ''}${p.scale && p.scale.next ? ' · next ' + px(p.scale.next) + ' (' + p.scale.nextLabel + ')' : p.scale && p.scale.nextLabel ? ' · ' + p.scale.nextLabel : p.target ? ' · tgt ' + px(p.target) : ''}${p.scale && p.scale.be ? ' · BE+costs ' + px(p.scale.be) : ''}<br>open ${p.pnl >= 0 ? '+' : '-'}$${Math.abs(p.pnl).toFixed(2)} · realised ${(p.realised || 0) >= 0 ? '+' : '-'}$${Math.abs(p.realised || 0).toFixed(2)}</small> <a class="tk" href="/chart?s=${encodeURIComponent(p.symbol.includes('/') ? p.symbol.replace('/USD', '') + '-USD' : p.symbol)}">chart</a> ${p.watch ? '<small class="wtag">WATCH</small>' : `<button class="wbtn" data-s="${esc(p.symbol.replace('/USD', '').replace('/', ''))}" data-k="${esc(p.wk || '')}">+ watch</button>`}</td></tr>`;
    const row = p => `<tr class="${p.pnl >= 0 ? 'up' : 'dn'}"><td>${chartA(p.symbol)} ${atag(p)}${p.watch ? ' <small class="wtag">WATCH</small>' : ''}</td><td>${px(p.price)}<br><small>in ${p.entry != null ? px(p.entry) : '?'}</small></td><td>${usd(p.value)}<br><small>${p.qty != null ? qf(p.qty) + ' @ ' + usd(p.costBasis ?? p.qty * p.entry) : ''}</small></td><td>${p.pnl >= 0 ? '+' : ''}${p.pnlPct.toFixed(2)}%<br><small>${p.pnl >= 0 ? '+' : ''}${usd(p.pnl)}</small></td></tr>` + rec(p);
    const qf = n => Number(n).toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 2 : 6 });
    const tot = main.reduce((a, p) => a + p.value, 0), totPnl = main.reduce((a, p) => a + p.pnl, 0);
    const totCost = main.reduce((a, p) => a + (p.costBasis ?? (p.value - p.pnl)), 0), totPct = totCost > 0 ? (tot - totCost) / totCost * 100 : 0;
    const eqRow = m.equity != null ? `<div class="tot up"><b>FULL PORTFOLIO BALANCE</b> · ${usd(m.equity)} <small>(cash + all positions)</small></div>` : '';
    box.innerHTML = eqRow + `<table><tr><th>TICKER</th><th>PRICE</th><th>VALUE</th><th>P/L</th></tr>${main.map(row).join('')}<tr class="tot ${totPnl >= 0 ? 'up' : 'dn'}"><td>TOTAL</td><td></td><td>${usd(tot)}</td><td>${totPnl >= 0 ? '+' : ''}${totPct.toFixed(2)}%<br><small>${totPnl >= 0 ? '+' : ''}${usd(totPnl)}</small></td></tr><tr class="tot ${totPnl >= 0 ? 'up' : 'dn'}"><td colspan="4"><small>Bought in ${usd(totCost)} · now ${usd(tot)} · overall ${totPnl >= 0 ? '+' : ''}${totPct.toFixed(2)}%</small></td></tr></table>` +
      (dust.length ? `<div class="dust"><div class="dust-h">DUST · ${dust.length} · ${usd(dust.reduce((a, p) => a + p.value, 0))}</div><table>${dust.map(p => `<tr class="${p.pnl >= 0 ? 'up' : 'dn'}"><td>${chartA(p.symbol)} ${atag(p)}</td><td>${px(p.price)}</td><td>${usd(p.value)}</td><td>${p.pnl >= 0 ? '+' : ''}${p.pnlPct.toFixed(1)}%</td></tr>`).join('')}</table></div>` : '');
    box.querySelectorAll('.wbtn').forEach(b => b.onclick = async () => { b.disabled = true; try { const r = await fetch(`/watch-add?s=${encodeURIComponent(b.dataset.s)}&k=${b.dataset.k}`); b.textContent = r.ok ? 'watching' : 'failed'; } catch { b.textContent = 'failed'; b.disabled = false; } });
    fr.style.display = '';
    ageHoldings();
  }
  // Elis panel: lifetime P/L curve + today / lifetime numbers. Peek-only, no talk needed.
  function renderElis(m) {
    const fr = $('#elisFrame'), box = $('#elis'); if (!fr || !box) return;
    const usd = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const sg = n => (n >= 0 ? '+' : '') + usd(n), cl = n => (n > 0 ? 'up' : n < 0 ? 'dn' : '');
    const pts = [0, ...(m.series || []).map(x => x.cum)], W = 240, H = 56;
    let svg = '<div class="elis-empty">No closed trades yet</div>';
    if (pts.length > 1) {
      const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts), r = hi - lo || 1, y = v => (H - 3 - (v - lo) / r * (H - 6)).toFixed(1), x = i => (i * W / (pts.length - 1)).toFixed(1);
      const line = pts.map((v, i) => x(i) + ',' + y(v)).join(' '), col = pts.at(-1) >= 0 ? '#4dff9a' : '#ff6b6b';
      svg = `<svg class="elis-g" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="rgba(120,200,255,.25)" stroke-dasharray="3 3"/><polygon fill="${col}22" points="0,${y(0)} ${line} ${W},${y(0)}"/><polyline fill="none" stroke="${col}" stroke-width="1.6" points="${line}"/></svg>`;
    }
    $('#elisMode').textContent = (m.mode || '').toLowerCase();
    const hb = $('#elisHunt'); if (hb) hb.innerHTML = '';
    box.innerHTML = svg +
      `<div class="elis-n"><span>PORTFOLIO <b class="${cl(m.lifetime)}">${usd(m.equity || 0)}</b></span><span>TODAY <b class="${cl(m.today)}">${sg(m.today || 0)}</b></span></div>` +
      `<div class="elis-n"><span>SINCE START <b class="${cl(m.lifetime)}">${sg(m.lifetime || 0)}</b></span><span>RIGHT <b>${m.closed ? `${m.right}/${m.closed} · ${m.rightPct}%` : '--'}</b></span></div>` +
      `<div class="elis-s"><small>MODEL 1 · started ${usd(m.start || 3000)} · ${(m.open || []).length ? 'holding ' + esc((m.open || []).join(', ')) : 'no open positions'} · ${esc(m.rule || '')}</small></div>` + model2Block(m.m2, usd, sg, cl) + psBlock(m.ps, usd, sg, cl) + totalBlock(m, usd, sg, cl);
    fr.style.display = '';
  }
  function psBlock(q, usd, sg, cl) {   // Elis Perfect Storm (+25% plan): own paper book, mini P/L line
    if (!q) return '';
    const pts = [0, ...(q.series || []).map(x => x.cum)], W = 240, H = 34; let g = '';
    if (pts.length > 1) { const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts), r = hi - lo || 1, y = v => (H - 2 - (v - lo) / r * (H - 4)).toFixed(1), x = i => (i * W / (pts.length - 1)).toFixed(1);
      const col = pts.at(-1) >= 0 ? '#4dff9a' : '#ff6b6b'; g = `<svg class="elis-g" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="rgba(120,200,255,.25)" stroke-dasharray="3 3"/><polyline fill="none" stroke="${col}" stroke-width="1.6" points="${pts.map((v, i) => x(i) + ',' + y(v)).join(' ')}"/></svg>`; }
    return `<div class="elis-n hunt-h"><span>PERFECT STORM · +25%</span><span>${q.on ? 'paper' : 'off'}</span></div>` + g
      + `<div class="elis-n"><span>PORTFOLIO <b class="${cl(q.lifetime)}">${usd(q.equity || 0)}</b></span><span>SINCE START <b class="${cl(q.lifetime)}">${sg(q.lifetime || 0)}</b></span></div>`
      + `<div class="elis-n"><span>RIGHT <b>${q.closed ? `${q.wins}/${q.closed}` : '--'}</b></span><span><small>${(q.open || []).length ? 'holding ' + esc(q.open.join(', ')) : 'no open positions'}</small></span></div>`;
  }
  function totalBlock(m, usd, sg, cl) {   // all Elis books together
    const books = [m, m.m2, m.ps].filter(b => b && Number.isFinite(b.equity)); if (books.length < 2) return '';
    const eq = books.reduce((a, b) => a + b.equity, 0), st = books.reduce((a, b) => a + (b.start || 3000), 0), d = eq - st;
    return `<div class="elis-n hunt-h"><span>ALL BOOKS <b class="${cl(d)}">${usd(eq)}</b></span><span>SINCE START <b class="${cl(d)}">${sg(d)} (${(d / st * 100).toFixed(1)}%)</b></span></div>`;
  }
  function model2Block(q, usd, sg, cl) {   // Elis Model 2 (2x hunter): own paper book, mini P/L line
    if (!q) return '';
    const pts = [0, ...(q.series || []).map(x => x.cum)], W = 240, H = 34;
    let g = '';
    if (pts.length > 1) { const lo = Math.min(0, ...pts), hi = Math.max(0, ...pts), r = hi - lo || 1, y = v => (H - 2 - (v - lo) / r * (H - 4)).toFixed(1), x = i => (i * W / (pts.length - 1)).toFixed(1);
      const col = pts.at(-1) >= 0 ? '#4dff9a' : '#ff6b6b'; g = `<svg class="elis-g" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="rgba(120,200,255,.25)" stroke-dasharray="3 3"/><polyline fill="none" stroke="${col}" stroke-width="1.6" points="${pts.map((v, i) => x(i) + ',' + y(v)).join(' ')}"/></svg>`; }
    return `<div class="elis-n hunt-h"><span>MODEL 2 · 2X HUNTER</span><span>${q.on ? 'paper' : 'off'}</span></div>` + g
      + `<div class="elis-n"><span>PORTFOLIO <b class="${cl(q.lifetime)}">${usd(q.equity || 0)}</b></span><span>SINCE START <b class="${cl(q.lifetime)}">${sg(q.lifetime || 0)}</b></span></div>`
      + `<div class="elis-n"><span>2X HITS <b>${q.doubles || 0}</b></span><span>CLOSED <b>${q.closed ? `${q.closed} · avg ${q.avgPct}%` : '--'}</b></span></div>`
      + `<div class="elis-s"><small>${(q.open || []).length ? 'holding ' + esc(q.open.join(', ')) : 'no open positions'} · ${esc(q.verdict || '')}</small></div>`;
  }
  function renderHunt(m) {   // rolling accuracy of Elis's endless test loop (goal 70%)
    const box = $('#elisHunt'); if (!box) return;
    const g = m.target || 70, pct = v => (v == null ? '--' : v.toFixed(1) + '%'), col = v => (v == null ? '' : v >= g ? 'up' : v >= 60 ? 'mid' : 'dn');
    const hist = (m.bestHist || []).map(x => x.avg).filter(v => v != null), rec = m.recent || [], W = 240, H = 40, lo = 45, hi = 80, y = v => (H - 2 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo) * (H - 4)).toFixed(1);
    const line = (a, c, w) => a.length > 1 ? `<polyline fill="none" stroke="${c}" stroke-width="${w}" points="${a.map((v, i) => (i * W / (a.length - 1)).toFixed(1) + ',' + y(v)).join(' ')}"/>` : '';
    const svg = `<svg class="elis-g hunt-g" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${y(g)}" y2="${y(g)}" stroke="#4dff9a" stroke-opacity=".55" stroke-dasharray="4 3"/><line x1="0" x2="${W}" y1="${y(50)}" y2="${y(50)}" stroke="rgba(120,200,255,.25)" stroke-dasharray="2 3"/>${line(rec, 'rgba(120,200,255,.55)', 1)}${line(hist, '#3fe0ff', 1.8)}</svg>`;
    const yrs = (m.years || []).length;
    box.innerHTML = `<div class="elis-n hunt-h"><span>ACCURACY HUNT</span><span>GOAL <b class="up">${g}%</b></span></div>`
      + `<div class="hunt-big ${col(m.bestAvg)}">${pct(m.bestAvg)}<small> ${esc((m.labels && m.labels.big) || 'formula avg on unseen years')}${m.bestMin != null ? ' · ' + esc((m.labels && m.labels.small) || 'worst') + ' ' + pct(m.bestMin) : ''}</small></div>`
      + svg
      + `<div class="elis-n"><span>${esc((m.labels && m.labels.last) || 'LAST TEST')} <b class="${col(m.lastAcc)}">${pct(m.lastAcc)}</b></span><span>${esc((m.labels && m.labels.tested) || 'TESTED')} <b>${(m.tested || 0).toLocaleString()}</b></span><span>YEARS <b>${yrs}</b></span></div>`
      + (m.formula ? `<div class="elis-s"><small>FORMULA ${esc(m.formula)}</small></div>` : '')
      + (m.daily ? `<div class="elis-n"><span>DAILY TOP ${m.daily.k} <b class="${col(m.daily.acc)}">${pct(m.daily.acc)}</b></span><span>LAST 24 MO <b class="${col(m.daily.acc24)}">${pct(m.daily.acc24)}</b></span><span><small>${esc(m.daily.target)}</small></span></div>` : '')
      + (m.ml ? `<div class="elis-n"><span>ML ALL <b class="${col(m.ml.all)}">${pct(m.ml.all)}</b></span><span>MOST CERTAIN 10% <b class="${col(m.ml.top10)}">${pct(m.ml.top10)}</b></span><span>2025 EXAM <b class="${col(m.ml.exam10)}">${pct(m.ml.exam10)}</b></span></div>` : '')
      + `<div class="elis-s"><small>${m.proven ? 'PROVEN · ' : ''}${esc(m.phase || '')}${m.phase && m.phase.startsWith('collecting') && m.collect ? ' · ' + esc(m.collect) : ''}</small></div>`;
    const fr = $('#elisFrame'); if (fr) fr.style.display = '';
  }
  function renderWatchlist(m) {
    const fr = $('#watchFrame'), box = $('#watchlist'); if (!fr || !box) return;
    const list = m.list || [];
    fr.style.display = '';
    if (!list.length) { box.innerHTML = '<small>Nothing on the watch list yet.</small>'; return; }
    const px = n => '$' + (n >= 1 ? n.toFixed(2) : n.toPrecision(3));
    const vc = { BUY: 'up', HOLD: 'up', WATCH: '', AVOID: 'dn' };
    const spk = pts => { if (!pts || pts.length < 2) return ''; const lo = Math.min(...pts), hi = Math.max(...pts), r = hi - lo || 1; return `<svg class="spk" viewBox="0 0 60 16" preserveAspectRatio="none"><polyline fill="none" stroke="${pts[pts.length - 1] >= pts[0] ? '#4dff9a' : '#ff6b6b'}" stroke-width="1.2" points="${pts.map((v, i) => (i * 60 / (pts.length - 1)).toFixed(1) + ',' + (15 - (v - lo) / r * 14).toFixed(1)).join(' ')}"/></svg>`; };
    const dp = w => w.dayPct == null ? '' : `<br><small class="${w.dayPct >= 0 ? 'up' : 'dn'}">${w.dayPct >= 0 ? '+' : ''}${w.dayPct.toFixed(2)}% day</small>`;
    box.innerHTML = `<table>${list.map(w => `<tr class="${vc[w.verdict] || ''}"><td>${w.kind === 'crypto' ? esc(w.symbol) : chartA(w.symbol)} <small class="wtag">${w.kind === 'crypto' || w.feed === 'crypto' ? 'CRYPTO' : 'STOCK'}</small>${w.auto ? ' <small>auto</small>' : ''}<br>${spk(w.spark)}</td><td>${w.price != null ? px(w.price) : ''}${dp(w)}</td><td>${w.verdict ? '<b>' + w.verdict + '</b>' : ''}<br><small>${w.note ? esc(w.note) + ' ' : ''}${w.entry ? 'in ' + px(w.entry) : ''}${w.stop ? (w.trail ? ' · trail ' : ' · stop ') + px(w.stop) : ''}${w.scale && w.scale.next ? ' · next ' + px(w.scale.next) + ' (' + w.scale.nextLabel + ')' : w.target ? ' · tgt ' + px(w.target) : ''}</small></td></tr>${w.call ? `<tr class="${vc[w.call.action === 'SELL' ? 'AVOID' : w.call.action] || ''}"><td colspan="3"><small><b>${esc(w.call.action)}</b> · ${esc(w.call.trend)} · ${esc(w.call.conf)} confidence<br>${esc(w.call.why)}</small></td></tr>` : ''}${w.rec ? `<tr><td colspan="3"><small><b>JARVIS RECOMMENDATION</b> · ${esc(w.rec.title)}<br>${w.rec.lv && w.rec.lv.entry ? 'Entry ' + px(w.rec.lv.entry) : ''}${w.rec.lv && w.rec.lv.stop ? ' · Trailing stop ' + px(w.rec.lv.stop) : ''}${w.rec.lv && w.rec.lv.target ? ' · Next level ' + px(w.rec.lv.target) : ''}<br>${esc(w.rec.body).replace(/\n/g, '<br>')}</small></td></tr>` : ''}`).join('')}</table>`;
    fr.style.display = '';
  }
  function ageHoldings() { const e = $('#holdAge'); if (e && holdAt) { const s = Math.max(0, Math.round((Date.now() - holdAt) / 1000)); e.textContent = s < 5 ? 'live' : s + 's ago'; } }
  setInterval(ageHoldings, 5000);
  function mdLite(s) {
    const esc = t => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    let html = '', inList = false;
    for (const line of s.split('\n')) {
      const b = line.match(/^\s*[-*•]\s+(.*)/);
      if (b) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${bold(esc(b[1]))}</li>`; continue; }
      if (inList) { html += '</ul>'; inList = false; }
      html += line.trim() ? `<p>${bold(esc(line))}</p>` : '<br>';
    }
    return html + (inList ? '</ul>' : '');
  }
  const bold = t => t.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  function renderConns(list) {
    const ul = $('#connections'); ul.innerHTML = '';
    list.forEach(c => {
      const li = document.createElement('li');
      const cls = c.status === 'connected' ? 'ok' : c.status === 'pending' ? 'pend' : 'bad';
      li.innerHTML = `<b class="dot ${cls}"></b><span></span><em>${c.status === 'connected' ? 'online' : c.status}</em>`;
      li.querySelector('span').textContent = c.name;
      ul.appendChild(li);
    });
  }

  // ======================= audio =======================
  function ensureAudio() {
    if (audioCtx) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    ttsAnalyser = audioCtx.createAnalyser(); ttsAnalyser.fftSize = 256; ttsAnalyser.smoothingTimeConstant = .75;
    ttsAnalyser.connect(audioCtx.destination);
  }
  // App dings are off by default (they piled up as the mic cycled). Add ?chime=1 to the address to bring them back.
  const CHIMES = params.get('chime') === '1';
  function chime(up = true) {
    if (!CHIMES || !audioCtx) return;
    const t = audioCtx.currentTime, o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(up ? 660 : 880, t); o.frequency.exponentialRampToValueAtTime(up ? 1320 : 440, t + .14);
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.18, t + .02); g.gain.exponentialRampToValueAtTime(.0001, t + .22);
    o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + .25);
  }
  const MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  let micStream = null;
  function stopMicMeter() { try { micStream && micStream.getTracks().forEach(t => t.stop()); } catch {} micStream = null; micAnalyser = null; }
  async function startMicMeter() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (muted) { stream.getTracks().forEach(t => t.stop()); return false; }
      if (MOBILE) {
        // Phones only let ONE thing use the mic. Keep it free for speech recognition.
        stream.getTracks().forEach(t => t.stop());
        chip('#chipMic', 'ok', 'MIC');
        return true;
      }
      micStream = stream;
      const src = audioCtx.createMediaStreamSource(stream);
      micAnalyser = audioCtx.createAnalyser(); micAnalyser.fftSize = 256; micAnalyser.smoothingTimeConstant = .8;
      src.connect(micAnalyser);
      { const fq = new Uint8Array(micAnalyser.frequencyBinCount), an = micAnalyser; const iv = setInterval(() => { if (micAnalyser !== an) return clearInterval(iv); an.getByteFrequencyData(fq); let s = 0; for (let i = 2; i < 60; i++) s += fq[i]; vadSample(Math.min(1, s / (58 * 150)), 'meter'); }, 100); }
      chip('#chipMic', 'ok', 'MIC');
      return true;
    } catch (e) { chip('#chipMic', 'bad', 'MIC DENIED'); return false; }
  }

  // In the Android app Jarvis's voice is played natively (no audio focus, so Spotify keeps playing; and on the phone's own
  // speaker while a Bluetooth speaker is playing music). PhoneClip looks enough like an Audio element for the code below.
  const PHONE_AUDIO = !!window.AndroidPhoneAudio;
  let clipSeq = 0; const clips = {};
  window.__btscan = (id, json) => { let r = {}; try { r = JSON.parse(json); } catch {} send({ type: 'device_result', id, ok: !!r.ok, detail: json }); };
  window.__obd = (id, json) => { let r = {}; try { r = JSON.parse(json); } catch {} send({ type: 'device_result', id, ok: !!r.ok, detail: json }); };
  window.__phoneClip = (id, ev) => {
    ev = String(ev || '');
    if (ev.startsWith('info:')) { addActivity('Voice: ' + ev.slice(5)); return; }
    const c = clips[id]; if (!c) return;
    if (ev.startsWith('error')) { addActivity('Voice: phone player failed (' + (ev.slice(6) || 'unknown') + '), using the app player'); return c._webFallback(); }
    c._fire('onended');
  };
  class PhoneClip {
    constructor(src) { this.src = src; this.id = 'c' + (++clipSeq) + Date.now().toString(36); this.phone = true; this.stopped = false; clips[this.id] = this; }
    _fire(n) { delete clips[this.id]; if (this.stopped) return; try { this[n] && this[n](); } catch {} }
    // The page player plays out loud for sure (it may pause Spotify for a moment, which beats silence).
    _webFallback() {
      if (this.stopped || this.fellBack) return this._fire('onerror');
      let bt = false; try { bt = window.AndroidPhoneAudio.btActive(); } catch {}
      if (bt) { addActivity('Voice: skipped this clip rather than play it on the Bluetooth speaker'); return this._fire('onerror'); }
      this.fellBack = true;
      const a = new Audio(this.src); this.web = a;
      a.onended = () => this._fire('onended'); a.onerror = () => this._fire('onerror');
      a.play().catch(() => this._fire('onerror'));
    }
    async play() {
      // Newer app builds stream the voice straight from the server: playback starts as the first audio arrives.
      // (blob: and data: clips can't be streamed by URL; they take the older hand-over path below)
      if (window.AndroidPhoneAudio.playUrl && !/^(blob|data):/.test(this.src)) { window.AndroidPhoneAudio.playUrl(this.id, new URL(this.src, location.href).href); return; }
      try {
        const r = await fetch(this.src);
        if (r.status !== 200) throw new Error('no audio');
        const b = await r.blob();
        if (this.stopped) return;
        if (b.size < 500) throw new Error('empty audio');
        const b64 = await new Promise(res => { const f = new FileReader(); f.onloadend = () => res(String(f.result).split(',')[1] || ''); f.readAsDataURL(b); });
        if (this.stopped) return;
        window.AndroidPhoneAudio.play(this.id, b64);
      } catch (e) { this._fire('onerror'); throw e; }
    }
    pause() {
      if (this.stopped) return;
      this.stopped = true; delete clips[this.id];
      try { window.AndroidPhoneAudio.stop(this.id); } catch {}
      try { this.web && this.web.pause(); } catch {}
      if (this.onpause) { try { this.onpause(); } catch {} }
    }
  }
  const newClip = src => PHONE_AUDIO ? new PhoneClip(src) : new Audio(src);

  // ======================= speech out =======================
  function stripForSpeech(t) {
    return t.replace(/```[\s\S]*?```/g, ' ').replace(/[*_#`>]/g, '').replace(/https?:\/\/\S+/g, 'the link').replace(/\n+/g, '. ').trim();
  }
  // Long replies are voiced in short sentence chunks played back to back: short request URLs, audio starts fast, nothing is cut off.
  function speechChunks(clean) {
    const chunks = [];
    for (const piece of clean.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [clean]) {
      const last = chunks.length - 1;
      if (last >= 0 && chunks[last].length + piece.length <= (last === 0 ? 110 : 350)) chunks[last] += piece; else chunks.push(piece);   // short first chunk: voice starts sooner
    }
    return chunks;
  }
  // Latency trace for one command: end of speech -> sent -> reply text -> voice starts. Shown in Activity and logged on the server.
  const lat = { end: 0, sent: 0, reply: 0, done: true };
  function latVoice() {
    if (lat.done || !lat.sent) return; lat.done = true;
    const now = Date.now(), s = ms => (ms / 1000).toFixed(1) + 's';
    const o = { wait: lat.end ? lat.sent - lat.end : 0, brain: lat.reply ? lat.reply - lat.sent : 0, voice: lat.reply ? now - lat.reply : 0, total: now - (lat.end || lat.sent) };
    addActivity(`Latency: pause ${s(o.wait)} · brain ${s(o.brain)} · voice ${s(o.voice)} · total ${s(o.total)}`);
    try { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'latency', ...o })); } catch {}
  }
  function speak(text) {
    if (silent || hush) { if (!hush) caption(text); setState('idle', { echo: false }); return; }
    if (pending || carry) { if (heldSays.length < 25) heldSays.push({ m: { type: 'say', text, speak: true, __rel: 1 }, t: Date.now() }); return; }   // never talk over a command in progress
    stopSpeaking(false);
    const clean = stripForSpeech(text || '');
    if (!clean) { setState('idle'); resumeListening(); return; }
    speaking = true; pauseListening(); setState('speaking');
    caption(clean);
    const done = () => { if (!speaking) return; speaking = false; currentAudio = null; fakeLevel = false; setState('idle'); afterReply(clean); };

    const chunks = speechChunks(clean);
    if (cfg.elevenlabs) {
      ensureAudio();
      const ahead = new Set();
      const playChunk = i => {
        if (!speaking) return;
        if (i >= chunks.length) return done();
        const a = newClip(); a.crossOrigin = 'anonymous';
        a.src = '/api/tts?text=' + encodeURIComponent(chunks[i].trim());
        // Make the next chunk's voice now (server keeps it), so it is ready the moment this one ends: no gap in long replies.
        for (const j of [i + 1, i + 2]) if (j < chunks.length && !ahead.has(j)) { ahead.add(j); fetch('/api/tts?prefetch=1&text=' + encodeURIComponent(chunks[j].trim())).catch(() => {}); }
        currentAudio = a;
        if (a.phone) fakeLevel = true; else { try { audioCtx.createMediaElementSource(a).connect(ttsAnalyser); } catch {} }
        a.onended = () => playChunk(i + 1);
        if (i === 0) a.onplaying = latVoice;
        let fell = false;
        const fallback = why => { if (fell) return; fell = true; if (currentAudio === a) currentAudio = null; if (why === 'error') voiceProblem(); phoneVoiceNotice().then(n => browserSpeak(n + chunks.slice(i).join(' '), done)); };
        a.onerror = () => fallback('error');
        a.play().then(() => { if (i === 0 && a.phone) latVoice(); }).catch(e => fallback(e?.name === 'NotAllowedError' ? 'blocked' : 'error'));
      };
      playChunk(0);
    } else browserSpeak(clean, done);
  }
  function browserSpeak(text, done) {
    if (!('speechSynthesis' in window)) return done();
    const u = new SpeechSynthesisUtterance(text);
    const vs = speechSynthesis.getVoices();
    u.voice = vs.find(v => /en-GB/i.test(v.lang) && /male|daniel|george|arthur|ryan/i.test(v.name))
      || vs.find(v => /en-GB/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
    u.rate = 1.02; u.pitch = .9;
    // Chrome often drops 'end' (garbage-collected utterance, or a silent stop), which left the mic off.
    // Keep a reference and poll speechSynthesis as a backup so done() always runs.
    // Only treat speech as finished after it has really started (phones take ~1s to begin),
    // otherwise the mic would open while Jarvis is still talking and cut him off.
    let finished = false, started = false;
    const finish = () => { if (finished) return; finished = true; clearInterval(poll); clearTimeout(cap); fakeLevel = false; if (curUtt === u) curUtt = null; done(); };
    u.onstart = () => { started = true; };
    u.onend = finish; u.onerror = finish;
    curUtt = u; fakeLevel = true;
    speechSynthesis.speak(u);
    const poll = setInterval(() => {
      if (speechSynthesis.speaking) started = true;
      else if (started && !speechSynthesis.pending) finish();
    }, 400);
    const cap = setTimeout(finish, Math.max(5000, text.length * 110));
  }
  let fakeLevel = false, curUtt = null, voiceWarned = false, voiceBackup = false;
  // Phone-voice last resort: say once per outage why the voice changed (the server marks it said, so the backup voice never repeats it).
  async function phoneVoiceNotice() {
    try { const a = await (await fetch('/api/voice-announce')).json(); return a.say ? a.say + ' ' : ''; } catch { return ''; }
  }
  async function voiceProblem() {
    try {
      const v = await (await fetch('/api/voice-status')).json();
      chip('#chipVoice', 'warn', 'BACKUP VOICE');
      if (v.reason && !voiceWarned) { voiceWarned = true; addLog('system', 'Using the phone voice because: ' + v.reason); addActivity('Voice: ' + v.reason); }
    } catch {}
  }
  function stopSpeaking(resume = true) {
    if (currentAudio) { currentAudio.pause(); currentAudio.src = ''; currentAudio = null; }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    fakeLevel = false;
    if (speaking) { speaking = false; if (resume) { setState('idle'); resumeListening(); } }
  }

  // The Android app reports back how a phone action went (connect speaker, open Spotify).
  window.__deviceResult = (id, ok, detail) => send({ type: 'device_result', id, ok, detail });

  // What the greeting needs to remember lives on the phone (the server's disk is wiped on every deploy).
  function readMemo() { try { return JSON.parse(localStorage.getItem('jarvis.memo') || 'null') || {}; } catch { return {}; } }
  function saveMemo(m) { try { localStorage.setItem('jarvis.memo', JSON.stringify(m)); } catch {} }

  // ======================= filler lines (ack + "still working") =======================
  // Short Jarvis clips: one plays the instant a command is sent, more play if the job runs long.
  const filler = { wake: {}, ack: {}, progress: {}, still: {}, cur: null, curAt: 0, timer: null, lastIdx: {} };
  async function loadFillers() {
    try {
      const list = await (await fetch('/api/fillers')).json();
      const jobs = [];
      for (const kind of Object.keys(list)) for (const g of Object.keys(list[kind])) for (const u of list[kind][g]) jobs.push({ kind, g, u });
      // generic lines first, then the topic ones, a few at a time so the server isn't flooded
      jobs.sort((x, y) => (x.g === 'generic' ? 0 : 1) - (y.g === 'generic' ? 0 : 1));
      let i = 0;
      const worker = async () => {
        while (i < jobs.length) {
          const { kind, g, u } = jobs[i++];
          try { const r = await fetch(u); if (r.ok && r.status === 200) { const b = await r.blob(); if (b.size > 500) ((filler[kind][g] ||= []).push(PHONE_AUDIO ? u : URL.createObjectURL(b))); } } catch {}
        }
      };
      await Promise.all([worker(), worker(), worker()]);
    } catch {}
  }
  // What kind of command is this? Chat and remarks get NO filler; requests get lines that fit the topic.
  const REQUEST = /(\?\s*$|^(what|whats|what's|how|when|where|who|why|which|can|could|will|would|do|does|is|are|tell|give|show|find|check|look|search|read|list|add|create|schedule|set|change|update|move|reschedule|cancel|remind|send|call|open|get|pull|calculate|convert|translate|remember|brief|learn|save|remove|delete|put|make|start|play)\b|\b(can you|could you|would you|i need|i want|tell me|let me know|go ahead and)\b)/i;
  const TOPICS = [
    ['music', /\b(music|tunes|songs?|spotify|playlist|speaker|bluetooth|volume|pause|resume|skip|play)\b/i],
    ['action', /\b(add|create|change|move|reschedule|cancel|remind|save|remove|delete|update|book)\b/i],
    ['calendar', /\b(calendar|appointments?|schedule|jobs?|booked|meetings?|agenda|colou?rs?)\b|what'?s on\b/i],
    ['weather', /\b(weather|forecast|rain|raining|snow|temperature|jacket|umbrella|humid|windy)\b/i],
    ['crypto', /\b(crypto|bitcoin|btc|eth|ethereum|coins?|market|markets|solana)\b/i],
    ['lookup', /\b(search|look up|find out|who is|how much|cost|price|news|score|hours|near me|parts?|fit)\b/i]
  ];
  const CHAT = /^(thanks|thank you|thx|good|great|nice|cool|ok|okay|perfect|awesome|excellent|i appreciate|appreciate|that (was|is|works|worked)|you('?re| are) (right|welcome)|never ?mind|sounds good|got it|yes|no|yeah|yep|nope|hello|hi|hey|alright|all right|understood|fair enough|makes sense|wow|lol|haha)\b/i;
  function fillerTopic(text) {
    const t = String(text || '').trim();
    const words = t.split(/\s+/).filter(Boolean).length;
    const request = REQUEST.test(t);
    for (const [g, re] of TOPICS) if (re.test(t) && (request || words > 3)) return g;
    return null;   // no topic match: stay quiet. A canned line that does not fit what he said feels wrong; the real answer is the acknowledgement.
  }
  function pickFiller(kind, group) {
    const l = (filler[kind][group] && filler[kind][group].length ? filler[kind][group] : filler[kind].generic) || [];
    if (!l.length) return null;
    const key = kind + group;
    let i = Math.floor(Math.random() * l.length);
    if (l.length > 1 && i === filler.lastIdx[key]) i = (i + 1) % l.length;
    filler.lastIdx[key] = i; return l[i];
  }
  function playFiller(kind, group) {
    if (silent || hush || DISPLAY_ONLY || !booted || speaking) return;
    if (filler.cur) { if (Date.now() - filler.curAt < 6000) return; filler.cur = null; }   // a clip the phone paused must never block the next one
    const url = pickFiller(kind, group); if (!url) return;
    const a = newClip(url); filler.cur = a; filler.curAt = Date.now();
    const end = () => { if (filler.cur === a) filler.cur = null; };
    a.onended = end; a.onerror = end; a.onpause = end;
    setTimeout(end, 7000);
    a.play().catch(end);
  }
  // Spoken acknowledgement that repeats what he asked. Falls back to a topic line if it is slow or unavailable.
  let ackSeq = 0;
  async function playAck(text, group) {
    const my = ++ackSeq;
    const fallback = () => { if (my === ackSeq && state === 'thinking' && group) playFiller('ack', group); };
    try {
      const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 2200);   // a late ack only delays the real answer (it waits for the ack to finish)
      const r = await fetch('/api/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: ctl.signal });
      clearTimeout(to);
      if (r.status !== 200) return fallback();
      const blob = await r.blob(); if (blob.size < 500) return fallback();
      if (my !== ackSeq || state !== 'thinking' || speaking || filler.cur) return;   // the real answer beat it
      const ackId = r.headers.get('X-Ack-Id');
      const a = newClip(PHONE_AUDIO && ackId ? '/api/ack-clip/' + ackId + '.mp3' : URL.createObjectURL(blob)); filler.cur = a; filler.curAt = Date.now();
      const end = () => { if (filler.cur === a) filler.cur = null; };
      a.onended = end; a.onerror = end; a.onpause = end; setTimeout(end, 9000);
      a.play().catch(end);
    } catch { fallback(); }
  }
  function stopFillers() {
    ackSeq++;
    clearTimeout(filler.timer); filler.timer = null;
  }
  function startFillers(text) {
    stopFillers();
    const g = fillerTopic(text);
    const words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
    const wantAck = !silent && !hush && !DISPLAY_ONLY && booted && (g || (REQUEST.test(text) || (words > 3 && !CHAT.test(text))));
    addActivity('Ack: ' + (wantAck ? 'echoing your request' : 'none (chit-chat)'));
    if (wantAck) playAck(text, g);
    if (!g) return;                                   // no topic: no progress lines either
    // ~4s after the ack: a progress line that fits the topic
    const prog = (tries = 0) => {
      filler.timer = setTimeout(() => {
        if (state !== 'thinking') return;
        if (filler.cur && tries < 6) return prog(tries + 1);
        playFiller('progress', g); later();
      }, tries ? 500 : 4000);
    };
    // only for long jobs: a generic "still working" line after ~30s, then every 25s
    const later = () => {
      filler.timer = setTimeout(function again() {
        if (state !== 'thinking') return;
        playFiller('still', 'generic');
        filler.timer = setTimeout(again, 25000);
      }, 26000);
    };
    prog();
  }
  // Called before the real reply: let a filler that is mid-sentence finish (max 3s) so nothing is cut off.
  function afterFiller(fn) {
    stopFillers();
    const a = filler.cur; if (!a) return fn();
    let done = false; const go = () => { if (done) return; done = true; fn(); };
    const prev = a.onended; a.onended = () => { prev && prev(); go(); }; a.onerror = a.onended;
    setTimeout(() => { if (!done) { try { a.pause(); } catch {} } go(); }, 5000);   // never talk over the acknowledgement
  }

  // ======================= speech in (wake word) =======================
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  // Hard mute: "stop listening" shuts the recognizer, the wake engine and the mic meter. Only a manual tap (mic button, core, SPACE) lifts it; kept across reloads.
  const MUTE_RE = /\b(no mic,? no talk(ing)?|no talk(ing)?,? no mic|stop listening|stop the mic(rophone)?|mute (the |my |your )?(mic(rophone)?|listening)|turn (off|the) (the )?mic(rophone)?( off)?|go deaf|deaf mode|(go|enter|turn on|activate) deaf( mode)?|mic(rophone)? (off|mute|muted)|stop hearing( me)?|(please )?don'?t listen|shut (off|down) (the )?mic(rophone)?)\b/i;
  function paintMute() {
    document.body.dataset.muted = muted ? '1' : '';
    if (muted) { chip('#chipMic', 'bad', 'MIC MUTED'); $('#coreState').textContent = 'MUTED'; $('#coreHint').textContent = 'Mic is off. Tap the mic button to wake ' + cfg.userTitle; }
    $('#micBtn').classList.toggle('muted', muted);
  }
  function muteMic(speak = true) {
    muted = true; try { localStorage.setItem('jarvis.muted', '1'); } catch {}
    recWanted = false; mode = 'passive'; manualMicUntil = 0; pending = null; carry = ''; lastHeard = '';
    clearTimeout(activeTimer); clearTimeout(uttTimer); stopMicMeter();
    try { rec && rec.abort(); } catch {}
    try { window.AndroidWake && window.AndroidWake.stop(); } catch {} wakeOn = false;
    setState('idle'); paintMute(); addActivity('Microphone muted by voice. Tap the mic button to wake it.');
    if (speak) send({ type: 'mic_muted' });
  }
  function unmuteMic() {
    if (silentMuted) { markSilentMute(false); send({ type: 'silent_off' }); }   // waking the mic by hand also ends silent mode
    muted = false; try { localStorage.removeItem('jarvis.muted'); } catch {}
    paintMute(); chip('#chipMic', 'ok', 'MIC'); setState('idle'); addActivity('Microphone on.');
    micNotBefore = 0; recBackoff = 0; startMicMeter(); if (rec) { recWanted = true; manualMicUntil = Date.now() + 15000; goActive(); }
  }
  let recT0 = 0, blipN = 0, rec, recOn = false, recWanted = false, mode = 'passive', activeTimer, recErrs = [], lastRecErr = '', lastRecErrAt = 0, recBackoff = 0, recThrottled = false, micNotBefore = 0, lastMicStart = 0;
  // Every mic start goes through here so a cooldown is honoured no matter who asks (the phone's recognizer refuses
  // requests that come too fast, and hammering it makes it refuse for longer).
  // While music is playing the speech recognizer keeps pausing it (Android hands the recognizer audio focus), so the always-on
  // listening stands down and the mic button becomes push-to-talk. Questions from Jarvis still open the mic. Add ?musicmic=on to keep listening anyway.
  const MUSIC_QUIET = params.get('musicmic') !== 'on';
  let manualMicUntil = 0, musicHeld = false;
  const musicPlaying = () => { try { return MUSIC_QUIET && !!window.AndroidPhoneAudio && window.AndroidPhoneAudio.musicActive(); } catch { return false; } };
  // The on-device wake word does the passive listening (no mic ding every second); the recognizer only opens after "Hey Jarvis" or the mic button. ?wake=speech goes back to recognizer-only listening.
  let APP_T0 = Date.now();
  const WAKE_FIRST = !!window.AndroidWake && params.get('wake') !== 'speech';
  function startMic() {
    const now = Date.now();
    if (muted || !rec || now < micNotBefore || now - lastMicStart < 600) return;
    // Two recorders on the mic at once leave the recognizer deaf: the wake word engine must be off while the recognizer listens.
    // 2026-11-17: also hold the recognizer back during the first 20 s after the app opens, before the wake engine has come up. Otherwise the recognizer starts first, ends on silence every few seconds and restarts (beep, beep, beep), and the wake engine never gets a quiet 8 s to start: an endless open/close loop.
    if (WAKE_FIRST && !wakeErrShown && mode === 'passive' && now > manualMicUntil && (wakeEver || now - APP_T0 < 20000)) return;
    // The wake engine releases the mic on its own thread, a moment after stop(): wait for its 'stopped' report, or the recognizer opens against a still-held mic and hears nothing.
    if (window.AndroidWake && (wakeOn || wakeHalting)) {
      if (wakeOn) { try { window.AndroidWake.stop(); } catch {} wakeOn = false; wakeHalting = true; clearTimeout(wakeHaltTimer); wakeHaltTimer = setTimeout(() => { wakeHalting = false; startMic(); }, 2500); }
      return;
    }
    if (now > manualMicUntil && musicPlaying()) {
      if (!musicHeld) { musicHeld = true; chip('#chipMic', 'warn', 'MIC: TAP TO TALK'); addActivity('Phone audio is in use by another app (music or video): hands-free listening is paused so it does not cut out. Tap the mic button to talk.'); }
      return;
    }
    if (musicHeld) { musicHeld = false; chip('#chipMic', 'ok', 'MIC'); }
    lastMicStart = now; try { rec.start(); } catch {}
  }
  // While music plays the recognizer stays off (it pauses Spotify). An on-device wake word (Porcupine, no audio focus) listens instead.
  let wakeOn = false, wakeErrShown = false, wakeEver = false;
  let wakeHalting = false, wakeHaltTimer = 0;
  window.__wake = (type, data) => {
    if (muted) { if (type === 'started') { try { window.AndroidWake.stop(); } catch {} } wakeOn = false; return; }
    if (type === 'started') {
      // Late start (models take a moment to load): if the recognizer is being used right now, the wake engine must not hold the mic.
      if (recOn || mode === 'active' || Date.now() < manualMicUntil) { try { window.AndroidWake.stop(); } catch {} wakeOn = false; return; }
      wakeOn = true; wakeEver = true; if (WAKE_FIRST) { try { rec && rec.abort(); } catch {} } addActivity('Wake word "Hey Jarvis" is listening (app ' + data + ').'); }
    else if (type === 'stopped') { wakeOn = false; if (wakeHalting) { wakeHalting = false; clearTimeout(wakeHaltTimer); setTimeout(() => { if (recWanted && !recOn) startMic(); }, 200); } }
    else if (type === 'error') { wakeOn = false; if (!wakeErrShown) { wakeErrShown = true; addActivity('Wake word engine: ' + data + ' (back to speech listening)'); } setTimeout(() => { if (recWanted && !recOn) startMic(); }, 500); }
    else if (type === 'near') addActivity('Wake word almost (' + data + ')');
    else if (type === 'hit') { if (speaking) return; addActivity('Heard "Jarvis" (' + data + ')'); manualMicUntil = Date.now() + 15000; answerWake(); }
  };
  function syncWake() {
    if (!window.AndroidWake || !booted) return;
    try {
      if (muted) { if (wakeOn) window.AndroidWake.stop(); return; }
      // Never open the wake engine's own recorder while the recognizer is starting or has just started: two recorders on the mic at once leave the recognizer deaf (the first minute after the app opens).
      const want = (WAKE_FIRST || musicPlaying()) && mode !== 'active' && !recOn && Date.now() > manualMicUntil && Date.now() - lastMicStart > (wakeEver ? 8000 : 1500);
      if (want && !wakeOn && !wakeErrShown) window.AndroidWake.start(String(cfg.wakeThreshold || '0.5'));
      else if (!want && wakeOn) window.AndroidWake.stop();
    } catch {}
  }
  setInterval(syncWake, 1200);
  // Pick listening back up by itself once the music stops.
  setInterval(() => { if (rec && recWanted && !recOn && musicHeld && !musicPlaying()) startMic(); }, 4000);
  const WAKE_VARIANTS = () => {
    const w = cfg.wakeWord;
    return w === 'jarvis' ? ['jarvis', 'jervis', 'javis', 'jarvas', 'jarvus', 'jarves', 'jarvi', 'harvis', 'jarvice', 'charvis', 'jarvie', 'jervas'] : [w];
  };
  const WAKE_UP = /^(wake up|wakey|daddy'?s home|i'?m home|i'?m back|good (morning|afternoon|evening)|you (up|there|awake))\b/i;

  function initRecognition() {
    if (!SR) { chip('#chipMic', 'bad', 'NO SPEECH API'); caption('Voice input needs Chrome or Edge. You can still type.', { typed: false, pre: '!!' }); return; }
    rec = new SR();
    rec.continuous = true; rec.interimResults = true; rec.lang = params.get('lang') || 'en-US';
    rec.onstart = () => { recOn = true; recT0 = Date.now(); if (confirmPending && mode === 'active') { confirmPending = false; chime(true); addActivity('Listening, ' + cfg.userTitle + '. Go ahead.'); } };   // after "Hey Jarvis": a tick the moment the mic is really open
    rec.onend = () => {
      recOn = false;
      { const dur = Date.now() - recT0; if (mode === 'active') addActivity('Mic session ended after ' + (dur / 1000).toFixed(1) + 's' + (lastRecErr && Date.now() - lastRecErrAt < 1500 ? ' (' + lastRecErr + ')' : '') + (pending || carry ? ', words heard' : ', nothing heard') + (recWanted ? ', re-opening' : '') + '.'); }
      // The browser ends a listening session by itself after a short silence. If we still want the mic,
      // do NOT send the command yet: keep the words so far and let the pause timer decide.
      if (pending && !pending.wakeOnly && (recWanted || speaking || wakeAnswering)) carry = lastHeard;   // keep the words; the pause timer decides when he is done
      else if (pending) endOfTurn();
      uttStart = 0; lastLen = 0;
      // Android's recognizer refuses restarts that come too fast (error 10). Back off, then ease back down.
      if (!recThrottled && recBackoff) recBackoff = recBackoff < 1000 ? 0 : Math.round(recBackoff / 2);
      recThrottled = false;
      const wait = recBackoff || (blipN ? 400 * blipN : 0) || (recErrs.length >= 3 ? 8000 : (Date.now() - recT0 < 1500 ? 700 : 250));   // a blip session: pause a beat so it does not flicker   // repeated failures: pause before retrying
      // With the wake word engine healthy the recognizer is single-shot: one session per "Hey Jarvis" / mic tap / question, so it does not
      // re-open (and ding, through the Bluetooth speaker when music plays) every second. It only re-opens to finish a sentence he is mid-way through.
      const single = WAKE_FIRST && wakeEver && !wakeErrShown;
      // While a listening window is still open (he just asked a question / a mic tap / "Hey Jarvis"), a session that ends with nothing heard
      // (a blip: wake engine still releasing the mic, recognizer's own no-speech timeout) must NOT close the window: re-open until the window times out.
      // Never loop: a window that keeps ending in under 1.5 s with nothing heard (open, beep, close, beep...) is given up after 3 tries.
      if (mode === 'active' && !pending && !carry && Date.now() - recT0 < 1500) blipN++;
      const looping = blipN >= 6;
      if (looping) { blipN = 0; micNotBefore = Date.now() + 10000; addActivity('Mic kept closing by itself; stopped re-opening it. Tap the mic or say "Hey Jarvis".'); }
      if (single && !pending && !carry && (looping || !(mode === 'active' && recWanted && !muted))) {   // nothing heard in this session: done. If he was speaking (pending), re-open until he pauses for PAUSE_MS
        manualMicUntil = 0;
        if (mode === 'active' && !pending) { mode = 'passive'; clearTimeout(activeTimer); setState('idle'); }
      } else if (recWanted) setTimeout(() => { if (recWanted && !recOn) startMic(); }, Math.max(wait, micNotBefore - Date.now()) + 50);
    };
    rec.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'throttled') {
        recThrottled = true; recBackoff = Math.min(recBackoff ? recBackoff * 2 : 2000, 30000); micNotBefore = Date.now() + recBackoff;
        chip('#chipMic', 'warn', 'MIC COOLDOWN'); addActivity('Mic cooling down ' + Math.round(recBackoff / 1000) + 's'); return;
      }
      if (e.error === 'stalled') { recBackoff = Math.max(recBackoff, 800); chip('#chipMic', 'warn', 'MIC RESET'); return; }
      const why = {
        'not-allowed': 'Microphone is blocked. Tap the lock icon in the address bar and allow the mic.',
        'service-not-allowed': 'Speech recognition is turned off in this browser. Use Chrome.',
        'audio-capture': 'Another app is using the microphone.',
        network: 'Speech service unreachable. Check your connection.'
      }[e.error] || ('Speech error: ' + e.error);
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { recWanted = false; chip('#chipMic', 'bad', 'MIC BLOCKED'); }
      else chip('#chipMic', 'warn', 'MIC ' + e.error.toUpperCase());
      // Say it once, not in a loop; back off restarts when the mic keeps failing
      const now = Date.now();
      recErrs = recErrs.filter(t => now - t < 15000); recErrs.push(now);
      if (why !== lastRecErr || now - lastRecErrAt > 30000) { addActivity(why); caption(why, { typed: false, pre: '!!' }); reportErr('speech: ' + e.error); lastRecErr = why; lastRecErrAt = now; }
    };
    rec.onaudiostart = () => chip('#chipMic', 'ok', 'MIC');
    rec.onresult = e => { recBackoff = 0; onSpeech(e); };
    recWanted = true; startMic();
  }
  function pauseListening() { recWanted = false; try { rec?.abort(); } catch {} }
  // 2026-11-21: Jarvis opened by itself (dongle seen, asked a question) and showed LISTENING while nothing was listening: the page thought a mic session was
  // still running (recOn) that Android had already ended while the app was in the background, and the wake engine / recognizer backoffs were stale.
  // hardMicReset throws all of that away and starts clean. Used when the app is brought forward and by the deaf-mic watchdog below.
  function hardMicReset(why) {
    try { rec && rec.abort(); } catch {}
    try { window.AndroidWake && window.AndroidWake.stop(); } catch {}
    wakeOn = false; wakeHalting = false; clearTimeout(wakeHaltTimer);
    recOn = false; blipN = 0; recBackoff = 0; recThrottled = false; recErrs = []; micNotBefore = 0; lastMicStart = 0;
    addActivity('Mic reset (' + why + ').');
  }
  let deafT0 = 0, deafResets = 0, lastDeafReset = 0;
  setInterval(() => {
    if (!booted || muted || mode !== 'active' || !recWanted || speaking) { deafT0 = 0; deafResets = 0; return; }
    const now = Date.now(); if (!deafT0) deafT0 = now;
    const levelsSeen = vad.lastSample > 0, stale = now - vad.lastSample > 3500;
    const dead = (!recOn && now - deafT0 > 4000) || (recOn && levelsSeen && stale && now - recT0 > 4000) || (recOn && !levelsSeen && now - recT0 > 8000 && !pending && !carry);
    if (dead && now - lastDeafReset > 6000 && deafResets < 4) {
      deafResets++; lastDeafReset = now;
      hardMicReset(!recOn ? 'LISTENING but no mic session' : 'mic open but no audio reached it');
      setTimeout(() => { if (mode === 'active' && recWanted && !recOn) startMic(); }, 500);
    }
  }, 1500);
  function resumeListening() {
    if (!rec || DISPLAY_ONLY || muted) return;
    mode = 'passive'; recWanted = true;
    if (!recOn) startMic();
  }
  // When Jarvis asks something, open the mic for the answer straight away (no wake word).
  // Any question counts: a "?" anywhere in his last couple of sentences, or a phrase like "shall I" / "would you like".
  // After a normal reply the mic also stays open briefly, so you can just keep talking (?follow=0 turns that off).
  const ASKING = /(\?|\b(shall i|should i|would you like|do you want|want me to|which (one|would|do)|let me know|your call|say yes|say the word|confirm|do you need|anything (you need|to bring)|need to (bring|remember))\b)/i;
  // Off by default: an open mic after every reply picked up TV and room talk. Jarvis only listens without the wake word after he asks a question. ?follow=1 turns it back on.
  const FOLLOW_UP = params.get('follow') === '1';
  function isQuestion(text) {
    // Only a real question opens the mic: his LAST sentence must end with "?". The old phrase list ("let me know", "say the word", "confirm"...)
    // matched most replies, so the mic opened after nearly everything and picked up TV and room talk as commands.
    const t = String(text || '').trim();
    const last = t.split(/(?<=[.!?])\s+/).filter(Boolean).pop() || '';
    return /\?["')\]]*\s*$/.test(last);
  }
  // A spoken question must keep the mic open for the answer, even on the wake-up briefing (wake engine still releasing the mic, a late 'thinking' state, a blip).
  // Watchdog: for 25 s after the question, if nothing has been heard and the mic is not on, open it again.
  let askUntil = 0, askDog = 0, askHeard = '';
  function holdOpenForAnswer() {
    askUntil = Date.now() + 25000; askHeard = '';
    if (askDog) return;
    askDog = setInterval(() => {
      if (Date.now() > askUntil || lastHeard !== askHeard || pending || carry || muted) { clearInterval(askDog); askDog = 0; return; }
      if (speaking || state === 'thinking') return;
      if (!recOn || mode !== 'active') { manualMicUntil = Date.now() + 20000; goActive({ ms: 20000, quiet: true }); }
    }, 1500);
  }
  function afterReply(text) {
    if (isQuestion(text)) { holdOpenForAnswer(); setTimeout(() => { if (!speaking && state !== 'thinking') { manualMicUntil = Date.now() + 20000; goActive({ ms: 20000 }); } }, 250); }
    else if (FOLLOW_UP && !(WAKE_FIRST && wakeEver && !wakeErrShown)) setTimeout(() => { if (!speaking && state !== 'thinking') goActive({ ms: 6000, quiet: true }); }, 250);
    else resumeListening();
  }
  // Phones sometimes refuse to restart the mic right after audio playback; keep trying until it is really on.
  function ensureMic(tries = 8) {
    if (!rec || !recWanted || recOn) return;
    const cool = micNotBefore - Date.now();
    if (cool > 0) { setTimeout(() => ensureMic(tries), cool + 100); return; }   // cooling down: wait it out, don't burn retries
    startMic();
    if (tries > 0) setTimeout(() => ensureMic(tries - 1), 700);
  }
  // After a redeploy the server comes back: clear any mic cooldown the outage caused and make sure the mic is really on.
  window.__micKick = () => { recBackoff = 0; recThrottled = false; micNotBefore = 0; recErrs = []; ensureMic(); };
  // "Hey Jarvis" on its own: he answers "Yes, sir?" (cached clip, on the phone's own route), THEN the mic opens for the command,
  // so the recognizer never hears his reply. No clip available: the old chime.
  let wakeAnswering = false, confirmPending = false;
  function answerWake() {
    const url = !DISPLAY_ONLY && booted ? pickFiller('wake', 'generic') : null;
    if (muted) return;
    if (!url || wakeAnswering) return goActive({ confirm: true });
    wakeAnswering = true;
    try { pauseListening(); } catch {}
    setState('speaking', { echo: false });
    let done = false; const go = () => { if (done) return; done = true; wakeAnswering = false; goActive({ quiet: true, confirm: true, ms: 25000 }); };
    const a = newClip(url); a.onended = go; a.onerror = go; a.onpause = go;
    setTimeout(go, 2500);
    a.play().catch(go);
  }
  function goActive(o = {}) {
    if (muted) return;
    stopSpeaking(false);
    blipN = 0; mode = 'active'; setState('listening'); if (!o.quiet) chime(true);
    confirmPending = !!o.confirm;
    caption('', {});
    // Words already heard for a command in progress are kept (a mic tap or a follow-up window must not wipe them).
    const keep = (pending && !pending.wakeOnly) || carry;
    if (!keep) { clearTimeout(uttTimer); pending = null; carry = ''; lastHeard = ''; uttStart = lastLen; }
    recWanted = true; ensureMic();
    clearTimeout(activeTimer);
    activeTimer = setTimeout(() => { if (mode === 'active' && !pending && !carry) { mode = 'passive'; setState('idle'); if (!o.quiet) chime(false); } }, o.ms || 20000);
  }

  // ---- utterance assembly ----
  // Phones send many small "final" chunks per sentence (sometimes repeating earlier words),
  // so we stitch them together and only act once you've been quiet for SILENCE_MS.
  // How long Jarvis waits after you stop talking before he acts. Natural pauses between sentences
  // are longer than this used to allow, so it is now about 2 seconds (like the Claude app).
  // Trailing words like "and", "then", "to" mean you are mid-thought, so he waits a bit longer.
  // Change it any time with ?pause=2500 on the address (milliseconds); it is remembered on this phone.
  const PAUSE_MS = (() => {
    const v = Number(params.get('pause'));
    if (v >= 600 && v <= 8000) { try { localStorage.setItem('jarvisPause', String(v)); } catch {} return v; }
    try { const k = Number(localStorage.getItem('jarvisPause')); if (k >= 600 && k <= 8000) return k; } catch {}
    return 2000;   // latency fix 2026-11-17: was 3300 (the biggest single delay). A trailing "and/so/to..." still waits +1.5 s
  })();
  const MID_THOUGHT = /(,|\b(and|but|so|then|also|or|to|the|a|an|for|with|of|in|on|that|which|because|if|when|my|your|is|are|i|it)|\.\.\.?)\s*$/i;
  const silenceFor = text => PAUSE_MS + (MID_THOUGHT.test(text || '') ? 1500 : 0);
  let uttStart = 0, lastLen = 0, uttTimer = null, pending = null, carry = '', lastHeard = '';
  function joinResults(results, from) {
    const parts = [];
    for (let i = from; i < results.length; i++) {
      const t = (results[i][0]?.transcript || '').trim();
      if (!t) continue;
      const last = parts[parts.length - 1];
      const tl = t.toLowerCase(), ll = last?.toLowerCase();
      if (last && tl.startsWith(ll)) parts[parts.length - 1] = t;      // phone repeated + extended
      else if (last && ll.startsWith(tl)) continue;                    // phone repeated a shorter copy
      else parts.push(t);
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }
  function findWake(text) {
    const lower = text.toLowerCase();
    for (const w of WAKE_VARIANTS()) {
      const m = lower.match(new RegExp('\\b' + w + '\\b'));
      // Only a call: the name must open the sentence ("Jarvis, ...", "Hey Jarvis, ..."). A name in the middle of room talk is ignored.
      if (m && lower.slice(0, m.index).trim().split(/\s+/).filter(Boolean).length <= 2) return { i: m.index, len: w.length };
    }
    return null;
  }
  // End of turn: the recognizer has been quiet for silenceFor(); also wait until the mic has heard no voice for VAD_HANG_MS
  // (he may still be talking while the recognizer lags), capped at VAD_MAX_HOLD_MS. New words replace `pending`, which resets the cap.
  function endOfTurn() {
    const p = pending; if (!p) return flush();
    if (!p.wakeOnly) {
      p.holdT ||= Date.now();
      if (voiceActive() && Date.now() - p.holdT < VAD_MAX_HOLD_MS) { clearTimeout(uttTimer); uttTimer = setTimeout(endOfTurn, 200); return; }
    }
    flush();
  }
  function flush() {
    clearTimeout(uttTimer); uttTimer = null;
    const p = pending; pending = null;
    carry = ''; lastHeard = '';
    uttStart = lastLen;
    if (!p) return;
    if (p.wakeOnly) return answerWake();
    const text = p.text.replace(/^[\s,.!?]+/, '').trim();
    if (!text || text.length < 2) return goActive();
    if (p.fromWake && WAKE_UP.test(text)) { chime(true); addLog('user', 'Jarvis, ' + text); send({ type: 'wake', memo: readMemo() }); setState('thinking'); return; }
    submit(text);
  }
  function onSpeech(e) {
    lastLen = e.results.length;
    if (uttStart > lastLen) uttStart = 0;
    const now = joinResults(e.results, uttStart);
    if (!now) return;
    lastVoice = Date.now();
    if (!DISPLAY_ONLY && ws?.readyState === 1 && Date.now() - (onSpeech.vt || 0) > 1500) { onSpeech.vt = Date.now(); ws.send(JSON.stringify({ type: 'voice_activity' })); }   // any speech heard, even before the wake word: server holds alerts
    // words from earlier listening sessions of this same command (see rec.onend)
    const heard = carry ? carry + ' ' + now : now;
    lastHeard = heard;

    if (mode === 'active') {
      clearTimeout(activeTimer);
      caption(heard, { typed: false, pre: 'YOU' });
      pending = { text: heard };
    } else {
      const hit = findWake(heard);
      if (!hit) {
        if (Date.now() - (window.__lastHeardDiag || 0) > 4000) { window.__lastHeardDiag = Date.now(); addActivity('Heard (no wake word): ' + heard.slice(-60)); }
        // background chatter: forget finished chunks so they don't pile up
        let lastFinal = -1;
        for (let i = uttStart; i < e.results.length; i++) if (e.results[i].isFinal) lastFinal = i;
        if (lastFinal >= 0 && !pending) uttStart = lastFinal + 1;
        return;
      }
      if (state !== 'listening') setState('listening');
      const after = heard.slice(hit.i + hit.len);
      caption(after.trim() || '…', { typed: false, pre: 'YOU' });
      pending = after.trim() ? { text: after, fromWake: true } : { wakeOnly: true };
    }
    clearTimeout(uttTimer);
    uttTimer = setTimeout(endOfTurn, pending?.wakeOnly ? 1100 : silenceFor(pending?.text));
  }

  // Alert "Buy" button lands here as /?buy=SYM: hand it to Jarvis once connected; he proposes and waits for the user's spoken confirm.
  const BUY_SYM = (params.get('buy') || '').toUpperCase().replace(/[^A-Z.\-]/g, '').slice(0, 12);
  if (BUY_SYM) { try { history.replaceState(null, '', location.pathname); } catch {} const t = setInterval(() => { if (ws && ws.readyState === 1) { clearInterval(t); addLog('user', 'Buy ' + BUY_SYM); send({ type: 'ask', text: `I want to buy ${BUY_SYM}. Start the buy flow and wait for my confirmation.` }); } }, 1000); setTimeout(() => clearInterval(t), 60000); }
  function submit(text, raw) {
    clearTimeout(activeTimer); mode = 'passive';
    if (!text) return;
    if (!raw && MUTE_RE.test(text) && text.split(/\s+/).length <= 8) { addLog('user', text); muteMic(false); markSilentMute(true); send({ type: 'silent_on', text }); return; }   // "stop listening" = silent mode: mic + wake word off, text only, 8 h cap
    if (/^(stop|cancel|never ?mind|shut up|quiet)\b/i.test(text)) { stopSpeaking(); stopFillers(); if (filler.cur) { filler.cur.pause(); filler.cur = null; } send({ type: 'interrupt' }); replyDue = 0; setState('idle'); return; }
    if (!raw && BATCH_RE.test(text) && bq.length && $('#batchBox') && !bBusy) { addLog('user', text); sendBatch(true); return; }   // files waiting in the batch screen: send them; otherwise the server runs the queued batch
    if (!raw && SOC_RE.test(text)) { addLog('user', text); const bm = text.match(/\b(defiant|my ?online ?car ?guy|nexus|my ?guru)\b/i); openSocial(bm ? bm[1] : ''); caption('Pick the photo or video…'); return; }
    if (!raw && ANA_RE.test(text) && !BATCH_RE.test(text)) { addLog('user', text); openBatchVoice(text.replace(ANA_RE, '').replace(/^[\s,.:;-]+|[\s,.]+$/g, '').replace(/^(and|then)\s+/i, '')); caption('Pick the files to analyze…'); return; }   // "analyze these screenshots", "upload some files": open the batch screen (the rest of the sentence = instruction for all)
    if (!raw && LOOK_RE.test(text)) { openCamera(text.replace(LOOK_RE, '').replace(/^[\s,.:;-]+|[\s,.]+$/g, '').replace(/^(and|then)\s+/i, '')); addLog('user', text); caption('Opening the camera…'); return; }
    { const k = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); if (k && submit.last && submit.last.k === k && Date.now() - submit.last.t < 8000) { addActivity('Dropped a repeat of the same command.'); return; } submit.last = { k, t: Date.now() }; }   // the recognizer can deliver one sentence twice: send it once
    stopSpeaking(false);
    setState('thinking');
    Object.assign(lat, { end: !raw && Date.now() - lastVoice < 15000 ? lastVoice : 0, sent: Date.now(), reply: 0, done: false });
    startFillers(text);
    send({ type: 'ask', text }); sendLocation(); // ask right away; the position follows (server uses the last one it has)
  }

  // Fresh phone position (cached up to 2 min, never waits more than 1.2s) so places and weather follow him.
  function sendLocation(then) {
    let done = false; const fin = () => { if (done) return; done = true; then && then(); };
    if (!navigator.geolocation) return fin();
    setTimeout(fin, 1300);
    navigator.geolocation.getCurrentPosition(p => { send({ type: 'location', lat: p.coords.latitude, lon: p.coords.longitude }); fin(); }, fin, { timeout: 1200, maximumAge: 30000 });
  }
  setInterval(() => { if (booted) sendLocation(); }, 60000); // once a minute so arrive/leave is noticed with the app open



  // ======================= social button: pick a photo/video, Jarvis edits, captions, adds music and drafts the post =======================
  const socInput = $('#socInput'), socBtn = $('#socBtn');
  const SOC_RE = /\b(post (this|that|it|these) (on|to|for) (the |my )?(socials?|social media)|(make|do|create) (me )?(a )?social( media)? post|(open|use|hit|press) (the )?social( media)? button|(put|share) (this|that|it) on (the )?(socials?|social media))\b/i;
  const BRAND_BTNS = [['DEFIANT', 'Defiant'], ['MYONLINECARGUY', 'MyOnlineCarGuy'], ['NEXUS', 'Nexus'], ['MYGURU', 'MyGuru'], ['YOU PICK', '']];
  let socBrandHint = '';
  function openSocial(brand) { socBrandHint = brand || ''; try { socInput.click(); } catch {} if (navigator.userActivation && !navigator.userActivation.isActive) showSocPrompt(); }
  function showSocPrompt() {
    if ($('#socPrompt')) return;
    const b = document.createElement('button'); b.id = 'socPrompt'; b.textContent = 'TAP TO PICK PHOTO / VIDEO';
    b.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:60;padding:22px 30px;font:700 16px Orbitron,sans-serif;letter-spacing:.2em;background:#041422;color:#3fe0ff;border:2px solid #3fe0ff;box-shadow:0 0 24px rgba(63,224,255,.5)';
    b.onclick = () => { b.remove(); socInput.click(); };
    document.body.appendChild(b); setTimeout(() => b.remove(), 20000);
  }
  socBtn.addEventListener('click', () => { if (!booted) return boot(); openSocial(''); });
  socInput.addEventListener('change', () => {
    const f = socInput.files?.[0]; $('#socPrompt')?.remove(); if (!f) return;
    if (socBrandHint) return askTopic(f, socBrandHint);
    const box = document.createElement('div'); box.id = 'socPick';
    box.style.cssText = 'position:fixed;inset:0;z-index:70;background:rgba(2,6,12,.88);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px';
    const h = document.createElement('div'); h.textContent = 'POST TO WHICH BRAND?'; h.style.cssText = 'font:700 14px Orbitron,sans-serif;letter-spacing:.2em;color:#3fe0ff;margin-bottom:6px'; box.appendChild(h);
    for (const [label, val] of BRAND_BTNS) {
      const b = document.createElement('button'); b.textContent = label;
      b.style.cssText = 'width:min(320px,86vw);padding:16px;font:700 15px Orbitron,sans-serif;letter-spacing:.15em;background:#041422;color:#3fe0ff;border:1px solid #3fe0ff';
      b.onclick = () => { box.remove(); askTopic(f, val); }; box.appendChild(b);
    }
    const x = document.createElement('button'); x.textContent = 'CANCEL'; x.style.cssText = 'padding:10px 20px;background:none;color:#7aa;border:1px solid #356'; x.onclick = () => { box.remove(); socInput.value = ''; }; box.appendChild(x);
    document.body.appendChild(box);
  });
  function askTopic(f, brand) {
    const box = document.createElement('div'); box.id = 'socTopic';
    box.style.cssText = 'position:fixed;inset:0;z-index:70;background:rgba(2,6,12,.88);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px';
    const h = document.createElement('div'); h.textContent = 'WHAT IS THE POST ABOUT?'; h.style.cssText = 'font:700 14px Orbitron,sans-serif;letter-spacing:.2em;color:#3fe0ff';
    const t = document.createElement('textarea'); t.placeholder = 'Topic (e.g. carbon fibre wrap, new sub install)'; t.rows = 3;
    t.style.cssText = 'width:min(360px,86vw);padding:12px;font:16px system-ui;background:#041422;color:#cfefff;border:1px solid #3fe0ff';
    const go = (topic) => { box.remove(); uploadSocial(f, brand, topic); };
    const ok = document.createElement('button'); ok.textContent = 'CONTINUE'; ok.style.cssText = 'width:min(360px,86vw);padding:16px;font:700 15px Orbitron,sans-serif;letter-spacing:.15em;background:#041422;color:#3fe0ff;border:1px solid #3fe0ff'; ok.onclick = () => go(t.value.trim());
    const sk = document.createElement('button'); sk.textContent = 'NO TOPIC, YOU PICK'; sk.style.cssText = 'padding:10px 20px;background:none;color:#7aa;border:1px solid #356'; sk.onclick = () => go('');
    const x = document.createElement('button'); x.textContent = 'CANCEL'; x.style.cssText = sk.style.cssText; x.onclick = () => { box.remove(); socInput.value = ''; };
    box.append(h, t, ok, sk, x); document.body.appendChild(box); setTimeout(() => t.focus(), 50);
  }
  function uploadSocial(f, brand, topic) {
    socInput.value = ''; socBrandHint = ''; setState('thinking'); addActivity(`Social: uploading ${f.name}`);
    const x = new XMLHttpRequest();
    x.open('POST', '/api/media?name=' + encodeURIComponent(f.name) + '&label=' + encodeURIComponent(brand || 'social'));
    x.setRequestHeader('Content-Type', f.type || 'application/octet-stream');
    x.upload.onprogress = e => { if (e.lengthComputable) caption(`Uploading ${Math.round(e.loaded / e.total * 100)}%`); };
    x.onload = () => {
      if (x.status === 401) return location.reload();
      if (x.status !== 200) { setState('idle'); const m = 'The upload failed: ' + (() => { try { return JSON.parse(x.responseText).error; } catch { return x.status; } })(); addLog('system', m); return caption(m); }
      let file = ''; try { file = JSON.parse(x.responseText).file; } catch {}
      submit(`Social post: new upload ${file}${brand ? `, brand ${brand}` : ', choose the brand from what it shows'}${topic ? `. Topic of the post (from the user, build the headline and caption around it): ${topic}` : ''}. Do the whole thing now without asking me anything: check what it shows, write the headline, caption and hashtags, edit it${/\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(file) ? ', add music if the library has tracks' : ''}, and draft the post.`, true);
    };
    x.onerror = () => { setState('idle'); const m = 'The upload failed (connection). Try again on a better signal.'; addLog('system', m); caption(m); };
    x.send(f);
  }

  // The post preview: full-screen over the HUD; Post / Skip live inside the page and it tells us when it is finished.
  function showSocialPreview(url) {
    $('#socPreview')?.remove();
    const box = document.createElement('div'); box.id = 'socPreview';
    box.style.cssText = 'position:fixed;inset:0;z-index:80;background:#02060c;display:flex;flex-direction:column';
    const bar = document.createElement('div'); bar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid #1d4a63;font:700 13px Orbitron,sans-serif;letter-spacing:.18em;color:#3fe0ff';
    bar.innerHTML = '<span>POST PREVIEW</span>'; const x = document.createElement('button'); x.textContent = 'CLOSE'; x.style.cssText = 'padding:8px 14px;background:none;color:#9bb;border:1px solid #567'; x.onclick = () => box.remove(); bar.appendChild(x);
    const fr = document.createElement('iframe'); fr.src = url; fr.style.cssText = 'flex:1;border:0;width:100%;background:#02060c';
    box.appendChild(bar); box.appendChild(fr); document.body.appendChild(box);
  }
  window.addEventListener('message', e => { if (e.data && e.data.social === 'done') setTimeout(() => $('#socPreview')?.remove(), 2500); });

  // ======================= camera: photo analysis =======================
  const camInput = $('#camInput'), camBtn = $('#camBtn');
  const LOOK_RE = /\b(look at (this|that|it)|take (a )?(picture|photo|pic)|(analy[sz]e|scan|read) (this|that) (picture|photo|pic|label|gauge|receipt)|use the camera|open the camera)\b/i;
  function openCamera(question) {
    camInput.dataset.q = question || '';
    try { camInput.click(); } catch {}
    // Browsers only open the camera from a tap; when this came from voice, leave one big button to tap.
    if (!navigator.userActivation?.isActive) showCamPrompt();
  }
  function showCamPrompt() {
    if ($('#camPrompt')) return;
    const b = document.createElement('button'); b.id = 'camPrompt'; b.textContent = 'TAP TO OPEN CAMERA';
    b.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:60;padding:22px 30px;font:700 16px Orbitron,sans-serif;letter-spacing:.2em;background:#041422;color:#3fe0ff;border:2px solid #3fe0ff;box-shadow:0 0 24px rgba(63,224,255,.5)';
    b.onclick = () => { b.remove(); camInput.click(); };
    document.body.appendChild(b); setTimeout(() => b.remove(), 20000);
  }
  // Shrink to <=1600px JPEG so the upload is quick on mobile data.
  function shrink(file) {
    return new Promise((ok, bad) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        ok(c.toDataURL('image/jpeg', 0.85));
      };
      im.onerror = () => { URL.revokeObjectURL(url); bad(new Error('could not read the photo')); };
      im.src = url;
    });
  }
  camBtn.addEventListener('click', () => { camInput.dataset.q = ''; camInput.click(); });
  camInput.addEventListener('change', async () => {
    const f = camInput.files?.[0], q = camInput.dataset.q || ''; camInput.value = ''; $('#camPrompt')?.remove();
    if (!f) return photoFail('No photo was taken, or camera permission was denied. Allow camera access for Jarvis in the phone settings.', q);
    setState('thinking'); addActivity('Photo sent for analysis');
    try {
      const image = await shrink(f);
      const r = await fetch('/api/photo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image, question: q }) });
      if (!r.ok && r.status === 401) location.reload();
      // success and server-side failures are spoken by the server over the socket
    } catch (e) { photoFail('The photo upload failed: ' + e.message, q); }
  });
  // Client-only failures (no photo, permission, upload) are reported to the server so Jarvis speaks them and notes the failure.
  function photoFail(msg, q) {
    setState('idle');
    fetch('/api/photo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ image: '', question: q || '', clientError: msg }) }).catch(() => { addLog('system', msg); caption(msg); });
  }

  // ======================= ANALYZE UPLOADS: several photos / screenshots / videos, one answer per file =======================
  // Separate from the SOCIAL button on purpose (own input, own server routes and folder): nothing picked here ever becomes a post.
  const batchInput = $('#batchInput'), batchBtn = $('#batchBtn');
  const BATCH_RE = /\b(analy[sz]e (these|the|my|those) (uploads?|files)|check (my|the|these) (uploads|files)|what do you (make|think) of (the|these|those|my) (files|uploads)|(look at|go through) (the|my|these) (uploads|files)( i sent)?|batch upload)\b/i;
  const B_MAX_FILES = 12, B_MAX_MB = 200, B_MAX_SEC = 180;
  const ANA_RE = /\b((analy[sz]e|read|check|describe|look at|go through) (these|those|my|some|the|a few|multiple|several) (\w+ )?(files|uploads|screenshots|screen ?shots|screen recordings?|pictures|photos|images|pics|videos|clips)|(upload|send) (you )?(some |a few |multiple |several )?(files|screenshots|screen ?shots|pictures|photos|images|videos|screen recordings?)( for you| to analy[sz]e)?|(open|use|hit|press) (the )?(analy[sz]e|upload|batch)( files?)? button)\b/i;
  function openBatchVoice(instruction) { showBatch(); const a = $('#bAll'); if (a && instruction && !a.value) a.value = instruction; try { if (navigator.userActivation?.isActive) batchInput.click(); } catch {} }
  let bq = [], bBusy = false;
  const bSt = 'width:100%;padding:14px;font:700 14px Orbitron,sans-serif;letter-spacing:.15em;background:#041422;color:#3fe0ff;border:1px solid #3fe0ff';
  const bKind = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name) ? 'image' : /^video\//.test(f.type) || /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(f.name) ? 'video' : '';
  const bSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  const bTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function showBatch() {
    let box = $('#batchBox'); if (box) return box;
    box = document.createElement('div'); box.id = 'batchBox';
    box.style.cssText = 'position:fixed;inset:0;z-index:75;background:rgba(2,6,12,.96);overflow-y:auto;padding:14px 16px 28px;color:#cfefff;font:15px system-ui';
    box.innerHTML = `<div style="max-width:620px;margin:0 auto;display:flex;flex-direction:column;gap:12px">
      <div style="display:flex;justify-content:space-between;align-items:center"><b style="font:700 14px Orbitron,sans-serif;letter-spacing:.2em;color:#3fe0ff">ANALYZE UPLOADS</b><button id="bClose" style="padding:8px 14px;background:none;color:#9bb;border:1px solid #567">CLOSE</button></div>
      <div id="bDrop" style="border:2px dashed #2a6f8f;border-radius:8px;padding:22px 12px;text-align:center;cursor:pointer;color:#8fd8f0">Tap to add photos, screenshots or videos<br><small style="color:#6aa">or drop files here · up to ${B_MAX_FILES} files, ${B_MAX_MB} MB each, videos up to ${bTime(B_MAX_SEC)} analyzed</small></div>
      <div id="bList" style="display:flex;flex-direction:column;gap:8px"></div>
      <textarea id="bAll" rows="2" placeholder="Instruction for ALL files (optional), e.g. what is wrong in each screenshot?" style="width:100%;box-sizing:border-box;padding:10px;font:15px system-ui;background:#041422;color:#cfefff;border:1px solid #2a5d78"></textarea>
      <div id="bStat" style="min-height:1.2em;color:#8fd8f0"></div>
      <button id="bGo" style="${bSt}">ANALYZE ALL</button>
      <button id="bLater" style="${bSt};border-color:#356;color:#9bd">UPLOAD, ANALYZE WHEN I SAY</button>
    </div>`;
    document.body.appendChild(box);
    const drop = $('#bDrop');
    drop.onclick = () => batchInput.click();
    drop.ondragover = e => { e.preventDefault(); drop.style.borderColor = '#3fe0ff'; };
    drop.ondragleave = () => { drop.style.borderColor = '#2a6f8f'; };
    drop.ondrop = e => { e.preventDefault(); e.stopPropagation(); drop.style.borderColor = '#2a6f8f'; addBatch(e.dataTransfer?.files); };
    $('#bClose').onclick = () => { if (!bBusy) closeBatch(); };
    $('#bGo').onclick = () => sendBatch(true);
    $('#bLater').onclick = () => sendBatch(false);
    renderBatch(); return box;
  }
  function closeBatch() { for (const x of bq) URL.revokeObjectURL(x.url); bq = []; $('#batchBox')?.remove(); }
  function addBatch(files) {
    const st = $('#bStat'), msgs = [];
    for (const f of [...(files || [])]) {
      const kind = bKind(f);
      if (!kind) { msgs.push(`${f.name}: not a photo or video, skipped.`); continue; }
      if (bq.length >= B_MAX_FILES) { msgs.push(`Only ${B_MAX_FILES} files per batch; the rest were left out.`); break; }
      const it = { f, kind, url: URL.createObjectURL(f), q: '', warn: '', big: f.size > B_MAX_MB * 1048576 };
      if (it.big) it.warn = `Too large (${bSize(f.size)}, limit ${B_MAX_MB} MB). It will not be sent; trim it or send a shorter clip.`;
      bq.push(it);
    }
    if (st) st.textContent = msgs.join(' ');
    renderBatch();
  }
  function renderBatch() {
    const list = $('#bList'); if (!list) return; list.innerHTML = '';
    bq.forEach((it, i) => {
      const row = document.createElement('div'); row.style.cssText = `display:flex;gap:10px;align-items:flex-start;padding:8px;border:1px solid ${it.big ? '#a33' : '#1d4a63'};border-radius:6px;background:#041019`;
      const th = document.createElement(it.kind === 'image' ? 'img' : 'video'); th.style.cssText = 'width:64px;height:64px;object-fit:cover;flex:none;background:#000;border-radius:4px';
      if (it.kind === 'video') { th.muted = true; th.preload = 'metadata'; th.playsInline = true; th.src = it.url + '#t=0.5'; th.onloadedmetadata = () => { it.dur = th.duration; if (isFinite(th.duration) && th.duration > B_MAX_SEC && !it.big) { it.warn = `${bTime(th.duration)} long: only the first ${bTime(B_MAX_SEC)} will be analyzed.`; renderWarn(); } }; }
      else th.src = it.url;
      const mid = document.createElement('div'); mid.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:6px';
      const nm = document.createElement('div'); nm.style.cssText = 'font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; nm.textContent = `${i + 1}. ${it.f.name} · ${it.kind === 'video' ? 'video' : 'image'} · ${bSize(it.f.size)}${it.dur && isFinite(it.dur) ? ' · ' + bTime(it.dur) : ''}`;
      const wn = document.createElement('div'); wn.style.cssText = 'font-size:12px;color:#ffb347'; const renderWarn = () => { wn.textContent = it.warn ? '⚠ ' + it.warn : ''; }; renderWarn();
      const q = document.createElement('input'); q.placeholder = 'Question for this file (optional)'; q.value = it.q; q.oninput = () => { it.q = q.value; };
      q.style.cssText = 'width:100%;box-sizing:border-box;padding:8px;font:14px system-ui;background:#041422;color:#cfefff;border:1px solid #2a5d78';
      if (it.big) q.disabled = true;
      mid.append(nm, wn, q);
      const x = document.createElement('button'); x.textContent = '✕'; x.title = 'Remove'; x.style.cssText = 'flex:none;padding:6px 10px;background:none;color:#f88;border:1px solid #633';
      x.onclick = () => { if (bBusy) return; URL.revokeObjectURL(it.url); bq.splice(i, 1); renderBatch(); };
      row.append(th, mid, x); list.appendChild(row);
    });
    const go = $('#bGo'); if (go) go.textContent = bq.length ? `ANALYZE ALL ${bq.filter(x => !x.big).length}` : 'ANALYZE ALL';
  }
  function upBatch(id, it, onPct) {
    return new Promise(res => {
      const x = new XMLHttpRequest();
      x.open('POST', `/api/batch/file?batch=${id}&name=${encodeURIComponent(it.f.name)}`);
      x.setRequestHeader('Content-Type', it.f.type || 'application/octet-stream');
      x.upload.onprogress = e => { if (e.lengthComputable) onPct(Math.round(e.loaded / e.total * 100)); };
      x.onload = () => { if (x.status === 401) return location.reload(); let j = {}; try { j = JSON.parse(x.responseText); } catch {} res(x.status === 200 && j.item ? { item: j.item } : { error: j.error || 'upload failed (' + x.status + ')' }); };
      x.onerror = () => res({ error: 'the upload was cut off (connection)' });
      x.send(it.f);
    });
  }
  async function sendBatch(run) {
    if (bBusy) return; const st = $('#bStat');
    if (!bq.length) { if (st) st.textContent = 'Add some files first.'; return; }
    if (!bq.some(x => !x.big)) { if (st) st.textContent = 'Every file is over the size limit. Nothing to send.'; return; }
    bBusy = true; for (const b of ['#bGo', '#bLater']) { const el = $(b); if (el) el.disabled = true; }
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8), items = [], clientFailed = [];
    for (const [i, it] of bq.entries()) {
      if (it.big) { clientFailed.push({ name: it.f.name, reason: `it is too large (${bSize(it.f.size)}, limit ${B_MAX_MB} MB) and was not sent` }); continue; }
      const r = await upBatch(id, it, p => { if (st) st.textContent = `Uploading ${i + 1} of ${bq.length}: ${it.f.name} ${p}%`; });
      if (r.item) items.push({ file: r.item.file, question: it.q.trim() }); else clientFailed.push({ name: it.f.name, reason: r.error });
    }
    if (st) st.textContent = items.length ? (run ? 'Uploaded. Analyzing…' : 'Uploaded.') : 'Nothing uploaded.';
    try {
      const r = await fetch('/api/batch/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ batch: id, instruction: ($('#bAll')?.value || '').trim(), items, clientFailed, run }) });
      if (r.status === 401) return location.reload();
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'status ' + r.status);
      addActivity(run ? `Batch: ${items.length} file(s) sent for analysis${clientFailed.length ? `, ${clientFailed.length} failed to upload` : ''}` : `Batch: ${items.length} file(s) queued. Say "analyze these uploads" when ready.`);
      if (!run) caption('Queued. Say "analyze these uploads" when ready.'); else setState('thinking');
      bBusy = false; closeBatch();
    } catch (e) { bBusy = false; for (const b of ['#bGo', '#bLater']) { const el = $(b); if (el) el.disabled = false; } if (st) st.textContent = 'Could not hand the batch to Jarvis: ' + e.message; addLog('system', 'Batch upload failed: ' + e.message); }
  }
  batchBtn.addEventListener('click', () => { if (!booted) return boot(); showBatch(); try { batchInput.click(); } catch {} });
  batchInput.addEventListener('change', () => { showBatch(); addBatch(batchInput.files); batchInput.value = ''; });
  // Web version: drop files anywhere on the HUD to start a batch (never the social flow).
  document.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', e => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); showBatch(); addBatch(e.dataTransfer.files); });

  // ======================= controls =======================
  $('#cmd').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('#cmdInput').value.trim(); if (!v) return;
    $('#cmdInput').value = '';
    if (!booted) boot();
    submit(v);
  });
  $('#micBtn').onclick = () => {
    if (!booted) return boot();
    if (hush) { send({ type: 'mute_off' }); return; }   // tapping the mic always ends mute mode
    if (muted) return unmuteMic();
    // Only a mic that is really open counts as "on"; a stale listening state must not turn the tap into a stop.
    if ((pending && !pending.wakeOnly) || carry) {   // push-to-talk: tapping again sends what was heard right now
      if (!pending) pending = { text: carry };
      try { rec && rec.stop(); } catch {}
      return flush();
    }
    if (state === 'listening' && recOn) { mode = 'passive'; manualMicUntil = 0; clearTimeout(activeTimer); try { rec && rec.abort(); } catch {} setState('idle'); }
    else { micNotBefore = 0; recBackoff = 0; manualMicUntil = Date.now() + 15000; goActive(); }
  };
  $('#reactor').onclick = () => { if (!booted) return boot(); if (hush) { send({ type: 'mute_off' }); return; } if (muted) return unmuteMic(); if (speaking) stopSpeaking(); else goActive(); };
  $('#newSess').onclick = () => { send({ type: 'new_session' }); $('#log').innerHTML = ''; };
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space' || document.activeElement === $('#cmdInput')) return;
    e.preventDefault();
    if (!booted) return boot();
    if (muted) return unmuteMic();
    if (speaking) stopSpeaking(); else if (state !== 'listening') goActive();
  });

  // ======================= boot =======================
  let booted = false;
  async function boot() {
    if (booted) return; booted = true; APP_T0 = Date.now();
    setTimeout(() => { if (WAKE_FIRST && !wakeEver && !wakeOn && recWanted && !recOn) startMic(); }, 21000);   // wake engine never came up: the recognizer takes over
    $('#boot').classList.add('hide');
    ensureAudio(); audioCtx.resume();
    // Never let the mic permission check hold up startup: if the phone is slow to hand over the mic (app just reopened, wake engine still releasing it), listening must still start.
    await Promise.race([startMicMeter(), new Promise(r => setTimeout(r, 2500))]);
    initRecognition();
    if (muted) muteMic(false);
    loadFillers();
    chime(true);
    // "wake up" on start → greeting from the server-side briefing
    // Share the phone's position first (for weather wherever he is), then greet. Never blocks longer than 4s.
    const wake = () => setTimeout(() => send({ type: 'wake', memo: readMemo() }), 600);
    if (navigator.geolocation) navigator.geolocation.getCurrentPosition(
      p => { send({ type: 'location', lat: p.coords.latitude, lon: p.coords.longitude }); wake(); },
      () => wake(), { timeout: 4000, maximumAge: 600000 });
    else wake();
  }
  // Back to the front (tapped a Jarvis notification, switched back to the app): ask anything held while it was asleep.
  document.addEventListener('visibilitychange', () => { if (booted && document.visibilityState === 'visible') { send({ type: 'resume' }); if (recOn || mode === 'active') hardMicReset('app came to the front'); } });
  $('#bootBtn').onclick = boot;
  // Inside the Android app there is no tap-to-start: boot straight away, and let the side key jump to listening.
  if (/JarvisApp/.test(navigator.userAgent)) {
    $('#boot').classList.add('hide');   // already installed and set up: never show the INITIALIZE screen again on a reopen
    setTimeout(boot, 500);
    window.__jarvisWake = () => { if (!booted) boot(); else { hardMicReset('opened by Jarvis or the side key'); setTimeout(goActive, 450); } };   // side key: ignored while muted (goActive)
  }

  // ======================= reactor =======================
  const rc = $('#reactor'); let rx = rc.getContext('2d');
  const brc = $('#bootReactor'), brx = brc && brc.getContext('2d');
  const bg = $('#bg'), bx = bg.getContext('2d');
  let W, H, BW, BH, dpr = Math.min(2, window.devicePixelRatio || 1);
  function resize() {
    const r = rc.getBoundingClientRect();
    W = rc.width = r.width * dpr; H = rc.height = r.height * dpr;
    BW = bg.width = innerWidth; BH = bg.height = innerHeight; // background at 1x: it is soft glow, and full-res costs the phone a lot
  }
  addEventListener('resize', resize);

  const COL = {
    idle: [63, 224, 255], listening: [220, 250, 255], thinking: [255, 181, 71],
    speaking: [120, 240, 255], offline: [255, 77, 94]
  };
  let col = [...COL.idle];
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

  const parts = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - .5) * .00012, vy: (Math.random() - .5) * .00012, r: Math.random() * 1.6 + .3 }));

  let t0 = performance.now(), lastFrame = 0;
  function frame(now) {
    // 30 fps is plenty for the HUD and halves the phone's work (less heat, snappier voice and mic).
    if (now - lastFrame < 32) { requestAnimationFrame(frame); return; }
    lastFrame = now;
    const t = (now - t0) / 1000;

    // audio level
    let an = speaking && currentAudio ? ttsAnalyser : (state === 'listening' ? micAnalyser : null);
    if (an) {
      an.getByteFrequencyData(freq);
      let s = 0; for (let i = 2; i < 60; i++) s += freq[i];
      targetLevel = Math.min(1, s / (58 * 150));
    } else if (fakeLevel) {
      targetLevel = .35 + Math.abs(Math.sin(t * 9)) * .35 * Math.random();
      for (let i = 0; i < freq.length; i++) freq[i] = Math.random() * 200 * targetLevel;
    } else { targetLevel = state === 'thinking' ? .25 : state === 'listening' ? .3 + Math.sin(t * 5) * .1 : .06 + Math.sin(t * 1.6) * .03; freq.fill(0); }
    level += (targetLevel - level) * .18;

    // color lerp
    const tc = COL[state] || COL.idle;
    for (let i = 0; i < 3; i++) col[i] += (tc[i] - col[i]) * .06;

    drawBg(t);
    drawReactor(t);
    if (brx && !$('#boot').classList.contains('hide')) drawBootReactor(t);
    requestAnimationFrame(frame);
  }

  function drawBg(t) {
    bx.clearRect(0, 0, BW, BH);
    const g = bx.createRadialGradient(BW / 2, BH * .48, 0, BW / 2, BH * .48, Math.max(BW, BH) * .7);
    g.addColorStop(0, rgba(col, .10)); g.addColorStop(.5, 'rgba(4,16,28,.6)'); g.addColorStop(1, '#010409');
    bx.fillStyle = g; bx.fillRect(0, 0, BW, BH);
    // grid
    const step = 46 * dpr;
    bx.strokeStyle = 'rgba(63,224,255,.045)'; bx.lineWidth = 1;
    bx.beginPath();
    for (let x = (t * 6 * dpr) % step; x < BW; x += step) { bx.moveTo(x, 0); bx.lineTo(x, BH); }
    for (let y = (t * 6 * dpr) % step; y < BH; y += step) { bx.moveTo(0, y); bx.lineTo(BW, y); }
    bx.stroke();
    // particles + links
    for (const p of parts) {
      p.x += p.vx * (1 + level * 6); p.y += p.vy * (1 + level * 6);
      if (p.x < 0) p.x = 1; if (p.x > 1) p.x = 0; if (p.y < 0) p.y = 1; if (p.y > 1) p.y = 0;
      bx.fillStyle = rgba(col, .5); bx.beginPath(); bx.arc(p.x * BW, p.y * BH, p.r * dpr, 0, 7); bx.fill();
    }
    bx.lineWidth = .6 * dpr;
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i], b = parts[j], dx = (a.x - b.x) * BW, dy = (a.y - b.y) * BH, d = Math.hypot(dx, dy);
      if (d < 130 * dpr) { bx.strokeStyle = rgba(col, .12 * (1 - d / (130 * dpr))); bx.beginPath(); bx.moveTo(a.x * BW, a.y * BH); bx.lineTo(b.x * BW, b.y * BH); bx.stroke(); }
    }
  }

  function ring(r, w, a, start = 0, end = Math.PI * 2, dash) {
    rx.beginPath(); rx.lineWidth = w; rx.strokeStyle = rgba(col, a);
    if (dash) rx.setLineDash(dash); rx.arc(0, 0, r, start, end); rx.stroke(); rx.setLineDash([]);
  }

  function drawReactor(t) {
    rx.clearRect(0, 0, W, H);
    const R = Math.min(W, H) * .42;
    const spin = state === 'thinking' ? 3.2 : state === 'speaking' ? 1.4 : 1;
    rx.save(); rx.translate(W / 2, H / 2);
    rx.shadowColor = rgba(col, .9); rx.shadowBlur = 14 * dpr;

    // outer tick ring
    rx.save(); rx.rotate(t * .05 * spin);
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * Math.PI * 2, long = i % 15 === 0, mid = i % 5 === 0;
      const r1 = R * (long ? .93 : mid ? .955 : .97), r2 = R;
      rx.strokeStyle = rgba(col, long ? .9 : mid ? .55 : .25); rx.lineWidth = (long ? 2 : 1) * dpr;
      rx.beginPath(); rx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1); rx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); rx.stroke();
    }
    rx.restore();

    // segmented arcs (counter-rotating)
    rx.save(); rx.rotate(-t * .22 * spin);
    for (let k = 0; k < 3; k++) { const s = k * (Math.PI * 2 / 3); ring(R * .86, 3 * dpr, .8, s, s + Math.PI * .45); }
    rx.restore();
    rx.save(); rx.rotate(t * .35 * spin);
    for (let k = 0; k < 6; k++) { const s = k * (Math.PI / 3); ring(R * .80, 1.5 * dpr, .5, s, s + Math.PI * .22); }
    rx.restore();
    ring(R * .75, 1 * dpr, .35, 0, Math.PI * 2, [2 * dpr, 6 * dpr]);

    // audio-reactive bars
    const bars = 96, base = R * .56;
    rx.save(); rx.rotate(-Math.PI / 2 + t * .1);
    for (let i = 0; i < bars; i++) {
      const idx = Math.floor(((i < bars / 2 ? i : bars - i) / (bars / 2)) * 70) + 2;
      const f = freq[idx] / 255;
      const len = R * (.02 + f * .17 + level * .05 + (state === 'thinking' ? (Math.sin(t * 8 + i * .5) * .5 + .5) * .06 : 0));
      const a = (i / bars) * Math.PI * 2;
      rx.strokeStyle = rgba(col, .35 + f * .6); rx.lineWidth = 2.2 * dpr;
      rx.beginPath(); rx.moveTo(Math.cos(a) * base, Math.sin(a) * base); rx.lineTo(Math.cos(a) * (base + len), Math.sin(a) * (base + len)); rx.stroke();
    }
    rx.restore();

    // thinking: orbiting satellites
    if (state === 'thinking') {
      for (let k = 0; k < 3; k++) {
        const a = t * (2.4 + k * .7) + k * 2.1, r = R * (.66 + k * .06);
        rx.fillStyle = rgba(col, 1); rx.beginPath(); rx.arc(Math.cos(a) * r, Math.sin(a) * r, 3.5 * dpr, 0, 7); rx.fill();
        rx.strokeStyle = rgba(col, .25); rx.lineWidth = 1.5 * dpr; rx.beginPath(); rx.arc(0, 0, r, a - .9, a); rx.stroke();
      }
    }

    // arc-reactor segments
    const segs = 10, r1 = R * .30, r2 = R * .46;
    rx.save(); rx.rotate(t * .08 * spin);
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2 + .05, a1 = ((i + 1) / segs) * Math.PI * 2 - .05;
      rx.beginPath();
      rx.arc(0, 0, r2, a0, a1); rx.arc(0, 0, r1, a1 - .03, a0 + .03, true); rx.closePath();
      rx.fillStyle = rgba(col, .10 + level * .35); rx.fill();
      rx.strokeStyle = rgba(col, .75); rx.lineWidth = 1.2 * dpr; rx.stroke();
    }
    rx.restore();
    ring(R * .28, 2 * dpr, .9);
    ring(R * .48, 1.2 * dpr, .6);

    // core glow
    const cr = R * (.18 + level * .1);
    const g = rx.createRadialGradient(0, 0, 0, 0, 0, cr * 2.2);
    g.addColorStop(0, 'rgba(255,255,255,.95)');
    g.addColorStop(.25, rgba(col, .9));
    g.addColorStop(.6, rgba(col, .25));
    g.addColorStop(1, rgba(col, 0));
    rx.shadowBlur = 0;
    rx.fillStyle = g; rx.beginPath(); rx.arc(0, 0, cr * 2.2, 0, 7); rx.fill();
    // inner triangle (MK-VI nod)
    rx.save(); rx.rotate(-t * .3 * spin);
    rx.strokeStyle = rgba([255, 255, 255], .55 + level * .4); rx.lineWidth = 1.5 * dpr;
    rx.beginPath();
    for (let k = 0; k < 3; k++) { const a = k * (Math.PI * 2 / 3) - Math.PI / 2; const r = R * .2; k ? rx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : rx.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    rx.closePath(); rx.stroke();
    rx.restore();

    // readouts
    rx.shadowBlur = 0;
    rx.fillStyle = rgba(col, .75); rx.font = `${10 * dpr}px "JetBrains Mono"`; rx.textAlign = 'center';
    rx.fillText(`PWR ${(97 + level * 3).toFixed(1)}%`, 0, -R * 1.05);
    rx.textAlign = 'left'; rx.fillText(`θ ${((t * 20 * spin) % 360).toFixed(0).padStart(3, '0')}°`, R * .92, -R * .72);
    rx.textAlign = 'right'; rx.fillText(`SIG ${(level * 100).toFixed(0).padStart(3, '0')}`, -R * .92, R * .74);

    rx.restore();
  }

  // boot screen emblem: Reactor Prime (prime.js), drawn on its own canvas
  function drawBootReactor(t) {
    const r = brc.getBoundingClientRect(), w = r.width * dpr, h = r.height * dpr;
    if (brc.width !== w || brc.height !== h) { brc.width = w; brc.height = h; }
    brx.setTransform(1, 0, 0, 1, 0, 0); brx.clearRect(0, 0, brc.width, brc.height);
    drawPrime(brx, Math.min(w, h), t, { bg: false, hud: false, fx: false, R: 128 });
  }

  // Comms log / activity: minimized by default, tap the title to open (remembered).
  for (const [id, key] of [['foldLog', 'jarvis.foldLog'], ['foldAct', 'jarvis.foldAct']]) {
    const el = document.getElementById(id); if (!el) continue;
    try { if (localStorage.getItem(key) === '1') el.classList.add('open'); } catch {}
    el.querySelector('.frame-h').addEventListener('click', e => {
      if (e.target.closest('a,button')) return;
      el.classList.toggle('open');
      try { localStorage.setItem(key, el.classList.contains('open') ? '1' : '0'); } catch {}
    });
  }

  // ======================= start =======================
  (async () => {
    try { cfg = await (await fetch('/api/config')).json(); } catch {}
    $('#brandName').textContent = cfg.name.split('').join('.').toUpperCase() + '.';
    $('#wakeHint').textContent = window.AndroidWake ? 'Hey ' + cap(cfg.wakeWord) : cap(cfg.wakeWord); // the phone's wake model is trained on "Hey Jarvis"
    chip('#chipVoice', cfg.elevenlabs ? 'ok' : 'warn', cfg.elevenlabs ? (cfg.voiceProvider || 'ELEVENLABS') : 'BASIC VOICE');
    if (DISPLAY_ONLY) { $('#boot').classList.add('hide'); booted = true; $('.bottom .cmd').style.display = 'none'; chip('#chipMic', '', 'DISPLAY'); }
    setState('idle', { echo: false });
    resize(); connect(); requestAnimationFrame(frame);
    if ('speechSynthesis' in window) speechSynthesis.getVoices();
  })();
  try { document.querySelector('#chipVoice').addEventListener('click', () => { if (!silent && !silentMuted) return; if (muted) unmuteMic(); if (silent) send({ type: 'silent_off' }); }); } catch {}   // tap TEXT ONLY to end silent mode (mic and wake word come back)
  // Phone-side safety net for the 8-hour cap (server also ends it): if the link is down when it expires, the mic still comes back.
  setInterval(() => { if (silentMuted && silentUntil && Date.now() > silentUntil) { addActivity('Silent mode reached its 8-hour limit: microphone back on.'); if (muted) unmuteMic(); else markSilentMute(false); } }, 60e3);
})();
