// בדיקות יחידה ל-js/live.js (תרגום קולי חי). הרצה: node tests/live_test.mjs
// השרת של Google, המיקרופון והקול מדומים: הבדיקות אומרות שהאפליקציה מדברת בפרוטוקול הנכון ומטפלת בתקלות,
// ולא אומרות דבר על איכות התרגום האמיתי של Gemini.
globalThis.localStorage = { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } };
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${cond ? '' : extra}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const L = await import('../js/live.js');

/* ---------- חלקים טהורים ---------- */
const s = L.buildSetup('gemini-4-live-translate', 'en');
ok('setup: model with models/ prefix', s.setup.model === 'models/gemini-4-live-translate');
ok('setup: translationConfig inside generationConfig (as the official SDK sends it)', s.setup.generationConfig.translationConfig.targetLanguageCode === 'en' && s.setup.generationConfig.translationConfig.echoTargetLanguage === false);
ok('setup: audio out, both transcriptions on, no system instruction', JSON.stringify(s.setup.generationConfig.responseModalities) === '["AUDIO"]' && s.setup.inputAudioTranscription && s.setup.outputAudioTranscription && !s.setup.systemInstruction);

const chunked = (rate, chunkLen, chunks, val = 0.5) => { const d = L.makeDownsampler(rate); let n = 0, last; for (let i = 0; i < chunks; i++) { last = d(new Float32Array(chunkLen).fill(val)); n += last.length; } return { n, last }; };
ok('downsample 48k->16k: one second gives 16000 samples, across odd chunk sizes', chunked(48000, 4800, 10).n === 16000 && chunked(48000, 128, 375).n === 16000, String(chunked(48000, 128, 375).n));
const r441 = chunked(44100, 4410, 10).n;
ok('downsample 44.1k->16k: one second gives ~16000 samples', Math.abs(r441 - 16000) <= 1, String(r441));
ok('downsample 16k: passes through', chunked(16000, 1600, 10).n === 16000);
ok('downsample 8k (rare): still 16000 per second', Math.abs(chunked(8000, 800, 10).n - 16000) <= 1);
ok('downsample keeps the level (average, not sum)', Math.abs(chunked(48000, 4800, 1).last[5] - 0.5) < 1e-6);

const f = Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -2]);
const back = L.pcm16Base64ToFloat(L.floatToPcm16Base64(f));
ok('PCM16 round trip (with clipping above 1)', back.length === 7 && Math.abs(back[1] - 0.5) < 1e-3 && Math.abs(back[2] + 0.5) < 1e-3 && back[5] > 0.99 && back[6] === -1, Array.from(back).join(','));
ok('PCM16 is little-endian: 0x7fff at max', atob(L.floatToPcm16Base64(Float32Array.from([1]))).split('').map(c => c.charCodeAt(0)).join(',') === '255,127');

const m = L.parseServerMessage({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: 'AAA=' } }] }, inputTranscription: { text: 'שלום' }, outputTranscription: { text: 'Hello', finished: true }, turnComplete: true } });
ok('server message: audio + both transcripts + turn end in one message', m.audio.length === 1 && m.inText === 'שלום' && m.outText === 'Hello' && m.outDone && m.turnComplete);
ok('server message: setupComplete / goAway / junk', L.parseServerMessage({ setupComplete: {} }).setupComplete && L.parseServerMessage({ goAway: { timeLeft: '10s' } }).goAway && !L.parseServerMessage(null).setupComplete);

ok('close: bad key -> auth', L.classifyClose(1007, 'API key not valid. Please pass a valid API key.') === 'auth');
ok('close: model not found -> model', L.classifyClose(1008, 'models/gemini-4-live-translate is not found for API version v1beta, or is not supported for bidiGenerateContent.') === 'model');
ok('close: quota -> quota', L.classifyClose(1011, 'You exceeded your current quota') === 'quota' && L.classifyClose(1013, '') === 'quota');
ok('close: "Deadline exceeded" / session duration is not a quota', L.classifyClose(1011, 'Deadline exceeded') !== 'quota' && L.classifyClose(1000, 'Maximum session duration exceeded') !== 'quota');
ok('close: region -> region', L.classifyClose(1007, 'User location is not supported for the API use.') === 'region');
ok('close: invalid argument -> config', L.classifyClose(1007, 'Request contains an invalid argument.') === 'config');
ok('close: no reason -> other, 1008 alone -> auth', L.classifyClose(1006, '') === 'other' && L.classifyClose(1008, '') === 'auth');

const T = new L.TranscriptRows(1500);
T.addInput('שלום ', 0); T.addInput('מה שלומך', 100); T.addOutput('Hello, ', 900); T.addOutput('how are you', 1000);
ok('rows: pieces join into one row', T.rows.length === 1 && T.rows[0].src === 'שלום מה שלומך' && T.rows[0].tr === 'Hello, how are you');
T.addInput('עוד', 1800);
ok('rows: talk soon after the translation continues the same row', T.rows.length === 1);
T.addInput('משפט חדש', 4000);
ok('rows: talk 1.5s+ after the last translation opens a new row', T.rows.length === 2 && T.rows[1].src === 'משפט חדש');
T.endTurn(); T.addInput('אחרי סוף תור', 4100);
ok('rows: after a turn end, a new row', T.rows.length === 3);
T.endTurn(); T.addOutput('Only output', 5000);
ok('rows: translation without heard text still gets a row', T.rows.length === 4 && T.rows[3].tr === 'Only output');

/* ---------- משפט שלם: שער המשפט ---------- */
{
  const mk = () => new Float32Array(1600);
  const G = new L.SentenceGate();
  const quiet = [], burst = [];
  let sent = [];
  for (let i = 0; i < 5; i++) sent.push(...G.push(mk(), 0.002).out);
  ok('gate: silence passes on with a 300ms delay (keeps the line alive)', sent.length === 2 && G.state === 'idle');
  let ev = []; sent = [];
  for (let i = 0; i < 8; i++) { const r = G.push(mk(), 0.15); sent.push(...r.out); if (r.event) ev.push(r.event); }
  // החתיכה הראשונה של הדיבור דוחפת החוצה חתיכת שקט ישנה אחת; מתחילת המשפט לא יוצא כלום
  ok('gate: speech is held, nothing is sent while talking', sent.length === 1 && ev.join() === 'start' && G.state === 'speech', String(sent.length));
  sent = [];
  for (let i = 0; i < 5; i++) { const r = G.push(mk(), 0.002); sent.push(...r.out); if (r.event) ev.push(r.event); }
  ok('gate: a short pause (0.5s) does not end the sentence', sent.length === 0 && G.state === 'speech');
  for (let i = 0; i < 3; i++) { const r = G.push(mk(), 0.15); sent.push(...r.out); }
  let end = null;
  for (let i = 0; i < 12 && !end; i++) { const r = G.push(mk(), 0.002); if (r.event === 'end') end = r; }
  // 2 חתיכות שקט לפני (הקשר) + 8 דיבור + 5 הפסקה + 3 דיבור + 10 שקט
  ok('gate: 1s of silence ends the sentence and releases all of it at once', end && end.out.length === 2 + 8 + 5 + 3 + 10 && G.state === 'idle' && G.bursts === 1, end && end.out.length);
  const G2 = new L.SentenceGate();
  let e2 = null;
  for (let i = 0; i < 200 && !e2; i++) { const r = G2.push(mk(), 0.2); if (r.event === 'end') e2 = r; }
  ok('gate: a sentence longer than 12s is released anyway', e2 && e2.out.length <= 121);
  const G3 = new L.SentenceGate();
  for (let i = 0; i < 300; i++) G3.push(mk(), 0.05); // רעש קבוע ברחוב, 30 שניות
  const starts = [];
  for (let i = 0; i < 100; i++) { const r = G3.push(mk(), 0.05); if (r.event) starts.push(r.event); }
  ok('gate: steady street noise stops counting as speech after it adapts', starts.length === 0 && G3.state === 'idle', `${starts} ${G3.floor.toFixed(3)}`);
  let talk = null;
  for (let i = 0; i < 4 && !talk; i++) { const r = G3.push(mk(), 0.3); if (r.event === 'start') talk = r; }
  ok('gate: real speech above the street noise is still detected', !!talk);
  const before = G3.floor;
  for (let i = 0; i < 30; i++) G3.push(mk(), 0, { muted: true }); // הטלפון משמיע 3 שניות
  const after = [];
  for (let i = 0; i < 40; i++) { const r = G3.push(mk(), 0.05); if (r.event) after.push(r.event); }
  ok('gate: while the phone speaks the noise level is kept, so street noise is still not speech afterwards', Math.abs(G3.floor - before) < 0.01 && after.length === 0, `${before.toFixed(3)} -> ${G3.floor.toFixed(3)} ${after}`);
  const G4 = new L.SentenceGate();
  for (let i = 0; i < 6; i++) G4.push(mk(), 0.2);
  ok('gate: flush gives back what is held (for a stop mid-sentence)', G4.flush().length >= 6 && G4.state === 'idle');
}

/* ---------- משפט שלם: השמעה ברצף ---------- */
{
  const starts = [];
  const ctx = { currentTime: 0, destination: {}, createGain: () => ({ gain: { value: 1 }, connect() {} }),
    createBuffer: (c, len, rate) => { const d = new Float32Array(len); return { duration: len / rate, getChannelData: () => d }; },
    createBufferSource: () => ({ connect() {}, start(t) { starts.push(t); }, stop() {} }) };
  const P = new L.Player(ctx, { hold: true });
  const chunk = () => new Float32Array(2400);
  P.enqueue(chunk()); ctx.currentTime = 0.1; P.enqueue(chunk()); ctx.currentTime = 0.2; P.enqueue(chunk());
  ok('hold: translated pieces are collected, not played yet', starts.length === 0 && P.busy);
  ctx.currentTime = 0.5; P.tick();
  ok('hold: still waiting while pieces may come', starts.length === 0);
  ctx.currentTime = 0.95; P.tick();
  ok('hold: 0.7s without a new piece -> plays the whole sentence in one go, no gaps', starts.length === 3 && Math.abs(starts[0] - 1.03) < 1e-9 && Math.abs(starts[1] - 1.13) < 1e-9 && Math.abs(starts[2] - 1.23) < 1e-9, starts.join(','));
  ctx.currentTime = 1.1; P.enqueue(chunk());
  ok('hold: a piece that comes while playing continues right after', starts.length === 4 && Math.abs(starts[3] - 1.33) < 1e-9);
  const s2 = []; const ctx2 = { ...ctx, currentTime: 10, createBufferSource: () => ({ connect() {}, start(t) { s2.push(t); }, stop() {} }) };
  const P2 = new L.Player(ctx2, { hold: true });
  for (let i = 0; i < 20; i++) P2.enqueue(chunk());
  ok('hold: after 2s of translated voice it starts playing without waiting for the end', s2.length === 20);
  const s3 = []; const ctx3 = { ...ctx, currentTime: 0, createBufferSource: () => ({ connect() {}, start(t) { s3.push(t); }, stop() {} }) };
  const P3 = new L.Player(ctx3, { hold: true });
  P3.enqueue(chunk()); P3.release();
  ok('hold: end of turn from Google releases at once', s3.length === 1);
}

/* ---------- השמעה חלקה (מאגר נגד קטיעות) ---------- */
{
  const starts = [];
  const ctx = { currentTime: 0, destination: {}, createGain: () => ({ gain: { value: 1 }, connect() {} }),
    createBuffer: (c, len, rate) => { const d = new Float32Array(len); return { duration: len / rate, getChannelData: () => d }; },
    createBufferSource: () => ({ connect() {}, start(t) { starts.push(t); }, stop() {} }) };
  const P = new L.Player(ctx);
  const chunk = () => new Float32Array(2400); // 100ms ב-24kHz
  P.play(chunk()); P.play(chunk()); P.play(chunk());
  ok('player: first piece waits 300ms (buffer), the next ones follow without gaps', Math.abs(starts[0] - 0.3) < 1e-9 && Math.abs(starts[1] - 0.4) < 1e-9 && Math.abs(starts[2] - 0.5) < 1e-9, starts.join(','));
  ctx.currentTime = 0.45; P.play(chunk());
  ok('player: a piece that arrives while playing is queued right after', Math.abs(starts[3] - 0.6) < 1e-9 && P.underruns === 0);
  ctx.currentTime = 0.9; P.play(chunk()); // ההשמעה נגמרה ב-0.7 והחתיכה איחרה
  ok('player: a late piece mid-speech = one underrun, buffer grows to 400ms', P.underruns === 1 && Math.abs(P.lead - 0.4) < 1e-9 && Math.abs(starts[4] - 1.3) < 1e-9, `${P.underruns} ${P.lead} ${starts[4]}`);
  ctx.currentTime = 2.2; P.play(chunk()); // הפסקה של חצי שנייה בין משפטים (נגמר ב-1.4)
  ok('player: a pause between sentences (0.8s) is not an underrun', P.underruns === 1 && Math.abs(P.lead - 0.4) < 1e-9, `${P.underruns} ${P.lead}`);
  for (let i = 0; i < 10; i++) { ctx.currentTime = P.t + 0.2; P.play(chunk()); }
  ok('player: buffer never grows above 700ms', P.lead <= 0.7 + 1e-9 && P.lead >= 0.7 - 1e-9, String(P.lead));
  const u = P.underruns;
  for (let i = 0; i < 6; i++) { ctx.currentTime = P.t + 11; P.play(chunk()); }
  ok('player: after quiet stretches without underruns the buffer shrinks back to 300ms', Math.abs(P.lead - 0.3) < 1e-9 && P.underruns === u, String(P.lead));
}

/* ---------- מפתח זמני ---------- */
let tokCalls = [];
const tokFetch = status => async (url, init) => { tokCalls.push({ url, init, body: JSON.parse(init.body) }); return { ok: status === 200, status, text: async () => status === 200 ? JSON.stringify({ name: 'auth_tokens/abc' }) : JSON.stringify({ error: { message: 'nope' } }) }; };
const name = await L.createLiveToken('AQ.key', s, { fetchImpl: tokFetch(200) });
const tc = tokCalls[0];
ok('token: POST /v1beta/auth_tokens, key in header (not in the URL)', name === 'auth_tokens/abc' && tc.url.endsWith('/v1beta/auth_tokens') && tc.init.headers['x-goog-api-key'] === 'AQ.key' && !tc.url.includes('AQ.key'));
ok('token: one use, carries the translation setup, no phone-clock times (Google defaults)', tc.body.uses === 1 && !('expireTime' in tc.body) && !('newSessionExpireTime' in tc.body) && tc.body.bidiGenerateContentSetup.generationConfig.translationConfig.targetLanguageCode === 'en');
for (const [st, kind] of [[403, 'auth'], [429, 'quota'], [400, 'config'], [500, 'other']]) {
  let e = null; try { await L.createLiveToken('k', s, { fetchImpl: tokFetch(st) }); } catch (x) { e = x; }
  ok(`token: HTTP ${st} -> ${kind}`, e && e.kind === kind && /nope/.test(e.detail), e && e.kind);
}
{ // Google מחזירה 400 גם למפתח לא תקין (כמו ב-js/gemini.js): זו בעיית מפתח, לא תקלה באפליקציה
  const f400 = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }) });
  let e = null; try { await L.createLiveToken('k', s, { fetchImpl: f400 }); } catch (x) { e = x; }
  ok('token: HTTP 400 "API key not valid" -> auth (not "app problem")', e && e.kind === 'auth', e && e.kind);
}

/* ---------- חיבור מלא עם שרת מדומה ---------- */
const nodes = [];
class FakeCtx {
  constructor(opts = {}) { this.opts = opts; this.sampleRate = opts.sampleRate || 48000; this.currentTime = 0; this.destination = {}; this.played = []; this.closed = false; this.state = 'running';
    this.audioWorklet = { addModule: async () => {} }; }
  resume() {} close() { this.closed = true; this.state = 'closed'; }
  createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
  createGain() { return { gain: { value: 1 }, connect() {} }; }
  createBuffer(ch, len, rate) { const d = new Float32Array(len); return { duration: len / rate, getChannelData: () => d }; }
  createBufferSource() { const ctx = this; return { connect() {}, start(t) { ctx.played.push(t); }, stop() {} }; }
}
globalThis.AudioContext = FakeCtx;
globalThis.AudioWorkletNode = class { constructor() { this.port = { onmessage: null }; nodes.push(this); } connect() {} disconnect() {} };
let micStopped = 0, micDenied = false;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true, mediaDevices: { getUserMedia: async () => { if (micDenied) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }); return { getTracks: () => [{ stop() { micStopped++; } }] }; } } } });

// השרת המדומה: plan(url, setup) מחליט מה קורה לכל חיבור
let sockets = [], plan = () => 'ok';
class FakeWS {
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 1); }
  send(x) { const d = JSON.parse(x); this.sent.push(d); if (d.setup) this.reply(plan(this.url, d.setup)); }
  reply(action) {
    setTimeout(() => {
      if (action === 'ok') this.msg({ setupComplete: {} });
      else if (action === 'hang') { /* לא עונה */ }
      else this.end(action.code, action.reason);
    }, 2);
  }
  msg(d) { this.onmessage && this.onmessage({ data: new TextEncoder().encode(JSON.stringify(d)).buffer }); }
  end(code, reason = '') { if (this.readyState === 3) return; this.readyState = 3; this.onclose && this.onclose({ code, reason }); }
  close(code = 1005) { this.end(code, ''); }
}
const fetchToken = async (url, init) => ({ ok: true, status: 200, text: async () => JSON.stringify({ name: 'auth_tokens/t1' }) });

async function run(opts = {}) {
  const ev = { status: [], rows: 0, error: null, end: null, level: 0 };
  const sess = new L.LiveSession({ key: 'AQ.secret+/=', target: opts.target || 'en', mode: opts.mode || 'fast', WebSocketImpl: FakeWS, fetchImpl: opts.fetchImpl || fetchToken,
    on: { status: (k, t) => ev.status.push(k), phase: p => (ev.phases = ev.phases || []).push(p), row: () => ev.rows++, error: (k, d) => { ev.error = { k, d }; }, end: (msg, d) => { ev.end = { msg, d }; }, level: v => { ev.level = Math.max(ev.level, v); } } });
  const p = sess.start();
  if (opts.stopEarly) { await sleep(opts.stopEarly); sess.stop(); }
  await p;
  return { sess, ev };
}

localStorage.removeItem('tvt_live_auth');
sockets = []; plan = () => 'ok';
let { sess, ev } = await run();
const ws0 = sockets[0];
ok('connect: direct with the key (encoded) on BidiGenerateContent, v1beta', sockets.length === 1 && /GenerativeService\.BidiGenerateContent\?key=AQ\.secret%2B%2F%3D$/.test(ws0.url) && ws0.url.includes('.v1beta.'), ws0.url);
ok('connect: setup is the first message, gemini-4 model, target en', ws0.sent[0].setup && ws0.sent[0].setup.model === 'models/gemini-4-live-translate' && ws0.sent[0].setup.generationConfig.translationConfig.targetLanguageCode === 'en');
ok('connect: status goes mic -> connecting -> live', ev.status.join(',') === 'mic,connecting,live', ev.status.join(','));
ok('connect: diag says model + auth', sess.diag.model === 'gemini-4-live-translate' && sess.diag.auth === 'key' && sess.diag.capture === 'worklet');

// מיקרופון: 100ms ב-48kHz -> 1600 דגימות ב-16kHz, ב-base64
const node = nodes[nodes.length - 1];
node.port.onmessage({ data: new Float32Array(4800).fill(0.25) });
const audioMsg = ws0.sent[1];
ok('mic: 100ms is sent as one 16kHz PCM chunk', audioMsg && audioMsg.realtimeInput.audio.mimeType === 'audio/pcm;rate=16000' && atob(audioMsg.realtimeInput.audio.data).length === 3200, JSON.stringify(audioMsg || {}).slice(0, 120));
ok('mic: level meter moves', ev.level > 0.5);

// תשובה: קול + תמלולים
ws0.msg({ serverContent: { inputTranscription: { text: 'שלום' } } });
ws0.msg({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: L.floatToPcm16Base64(new Float32Array(2400)) } }] }, outputTranscription: { text: 'Hello' } } });
ok('playback has its own 24kHz player (no per-piece resampling)', sess.pctx && sess.pctx.opts && sess.pctx.opts.sampleRate === 24000 && sess.player.ctx === sess.pctx);
ok('reply: translated audio is played and rows update', sess.pctx.played.length === 1 && ev.rows === 2 && sess.rows.rows[0].src === 'שלום' && sess.rows.rows[0].tr === 'Hello');
ws0.msg({ serverContent: { interrupted: true } });
ok('reply: "interrupted" does not cut the translation (as in Google\'s translate example)', sess.player.srcs.size === 1 && sess.interrupts === 1);
ok('mic stats for the technical details', sess.micChunks >= 1 && sess.micPeak > 0.2);

// נסגר באמצע
ws0.end(1011, 'Internal error');
await sleep(5);
ok('mid-session drop: one clear end message, mic released', ev.end && /נותק/.test(ev.end.msg) && sess.stopped && micStopped >= 1, JSON.stringify(ev.end));

// goAway ואז סגירה
sockets = []; ({ sess, ev } = await run());
sockets[0].msg({ goAway: { timeLeft: '5s' } }); sockets[0].end(1000, '');
await sleep(5);
ok('goAway then close: says the time limit was reached', ev.end && /הזמן המותר/.test(ev.end.msg));

// מפתח נדחה בחיבור ישיר -> מפתח זמני
localStorage.removeItem('tvt_live_auth');
sockets = []; plan = url => url.includes('?key=') ? { code: 1007, reason: 'API key not valid. Please pass a valid API key.' } : 'ok';
let tokenReqs = 0;
({ sess, ev } = await run({ fetchImpl: async (u, i) => { tokenReqs++; return fetchToken(u, i); } }));
ok('auth fallback: key refused -> ephemeral token on BidiGenerateContentConstrained', sockets.length === 2 && /BidiGenerateContentConstrained\?access_token=auth_tokens%2Ft1$/.test(sockets[1].url) && tokenReqs === 1 && !ev.error && sess.diag.auth === 'token', sockets.map(x => x.url).join(' | '));
ok('auth fallback: the working way is remembered', localStorage.getItem('tvt_live_auth') === 'token');
sess.stop();
sockets = []; ({ sess, ev } = await run());
ok('next time: goes straight to the token way', sockets.length === 1 && sockets[0].url.includes('Constrained'));
sess.stop();

// המודל החדש לא זמין -> המודל הקודם
localStorage.removeItem('tvt_live_auth');
sockets = []; plan = (url, setup) => setup.model.includes('gemini-4') ? { code: 1008, reason: 'models/gemini-4-live-translate is not found for API version v1beta' } : 'ok';
({ sess, ev } = await run());
ok('model fallback: gemini-4 missing -> gemini-3.5 preview', !ev.error && sess.diag.model === 'gemini-3.5-live-translate-preview' && sockets.length === 2, sess.diag.attempts.join(' | '));
sess.stop();

// מכסה: עוצרים מיד, בלי ניסיונות נוספים
sockets = []; plan = () => ({ code: 1011, reason: 'You exceeded your current quota, please check your plan and billing details.' });
({ sess, ev } = await run());
ok('quota: one try, clear error, mic released', sockets.length === 1 && ev.error && ev.error.k === 'quota' && sess.stopped);

// שני הכיוונים נכשלים במפתח
localStorage.removeItem('tvt_live_auth');
sockets = []; plan = () => ({ code: 1007, reason: 'API key not valid.' });
({ sess, ev } = await run({ fetchImpl: async () => ({ ok: false, status: 403, text: async () => JSON.stringify({ error: { message: 'API key not valid.' } }) }) }));
ok('bad key both ways: auth error with details', ev.error && ev.error.k === 'auth' && /auth_tokens 403/.test(ev.error.d) && sockets.length === 1, JSON.stringify(ev.error));

// מפתח לא תקין, ו-auth_tokens מחזיר 400 (כמו ש-Google עושה): הודעת מפתח, לא "תקלה באפליקציה"
localStorage.removeItem('tvt_live_auth');
sockets = []; plan = () => ({ code: 1007, reason: 'API key not valid. Please pass a valid API key.' });
({ sess, ev } = await run({ fetchImpl: async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }) }) }));
ok('bad key with HTTP 400 on the token way: auth message', ev.error && ev.error.k === 'auth', JSON.stringify(ev.error));
// הדרך השמורה היא מפתח זמני, ו-auth_tokens מחזיר 400 אחר: עדיין מנסים גם את המפתח הרגיל
localStorage.setItem('tvt_live_auth', 'token');
sockets = []; plan = () => 'ok';
({ sess, ev } = await run({ fetchImpl: async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'Invalid JSON payload received.' } }) }) }));
ok('token way returns 400 -> falls back to the direct key', !ev.error && sess.diag.auth === 'key' && sockets.length === 1 && sockets[0].url.includes('?key='), JSON.stringify(ev.error) + sess.diag.attempts.join(' | '));
sess.stop();

// עצירה רכה: המיקרופון נסגר מיד, החיבור מחכה לסוף התרגום
localStorage.removeItem('tvt_live_auth');
sockets = []; plan = () => 'ok';
({ sess, ev } = await run());
{
  const w = sockets[0], before = micStopped;
  w.msg({ serverContent: { inputTranscription: { text: 'משפט אחרון' } } });
  sess.stop({ drain: true });
  ok('soft stop: mic released at once, stream-end sent, socket still open', micStopped > before && w.sent.some(m => m.realtimeInput && m.realtimeInput.audioStreamEnd === true) && w.readyState === 1 && sess.draining);
  const n = w.sent.length; nodes[nodes.length - 1].port.onmessage && nodes[nodes.length - 1].port.onmessage({ data: new Float32Array(4800) });
  ok('soft stop: no more mic audio is sent', w.sent.length === n);
  w.msg({ serverContent: { outputTranscription: { text: 'Last sentence' }, turnComplete: true } });
  ok('soft stop: the late translation still arrives', sess.rows.rows[0].tr === 'Last sentence');
  await sleep(1300);
  ok('soft stop: closes soon after the turn ends, no error/end message', w.readyState === 3 && !sess.draining && !ev.error && !ev.end);
}
sockets = []; ({ sess, ev } = await run());
{ const w = sockets[0]; const t0 = Date.now(); sess.stop({ drain: true }); while (w.readyState !== 3 && Date.now() - t0 < 6000) await sleep(50);
  ok('soft stop with no reply: closes by itself within ~1.5-4s', w.readyState === 3 && Date.now() - t0 < 4500, String(Date.now() - t0)); }
sockets = []; ({ sess, ev } = await run());
{ const w = sockets[0]; sess.stop({ drain: true }); w.end(1011, 'Internal error'); await sleep(5);
  ok('drop during soft stop: quiet (no "disconnected" message)', !ev.end && !ev.error && !sess.draining); }

// אין מיקרופון
micDenied = true; sockets = []; plan = () => 'ok';
({ sess, ev } = await run());
ok('mic denied: mic error, nothing sent to Google', ev.error && ev.error.k === 'mic' && sockets.length === 0);
micDenied = false;

// בלי מפתח / בלי אינטרנט
{ const e = {}; const x = new L.LiveSession({ key: '', target: 'en', WebSocketImpl: FakeWS, on: { error: k => { e.k = k; } } }); await x.start(); ok('no key: nokey error before the mic', e.k === 'nokey'); }
navigator.onLine = false;
{ const e = {}; const x = new L.LiveSession({ key: 'k', target: 'en', WebSocketImpl: FakeWS, on: { error: k => { e.k = k; } } }); await x.start(); ok('offline: offline error', e.k === 'offline'); }
navigator.onLine = true;

// משפט שלם, מקצה לקצה עם שרת מדומה
sockets = []; plan = () => 'ok'; localStorage.removeItem('tvt_live_auth');
({ sess, ev } = await run({ mode: 'sentence' }));
{
  const w = sockets[0], node = nodes[nodes.length - 1];
  const feed = (n, v) => { for (let i = 0; i < n; i++) node.port.onmessage({ data: new Float32Array(4800).fill(v) }); };
  const audioSent = () => w.sent.filter(m => m.realtimeInput && m.realtimeInput.audio);
  ok('sentence mode: player holds, phase starts at listening', sess.player.hold && ev.phases && ev.phases[0] === 'listening');
  feed(5, 0); await sleep(150);
  const n0 = audioSent().length;
  ok('sentence mode: silence is sent (with 300ms delay)', n0 === 2, String(n0));
  feed(10, 0.3); await sleep(150);
  const n0b = audioSent().length;
  ok('sentence mode: while talking nothing new is sent (one old silent piece at most)', n0b <= n0 + 1 && ev.phases.includes('hearing'), String(n0b - n0));
  feed(10, 0); await sleep(700);
  const burst = audioSent().slice(n0b);
  ok('sentence mode: after 1s of silence the whole sentence goes out (paced, in order)', burst.length === 2 + 10 + 10 && ev.phases.includes('translating'), String(burst.length));
  const loudBytes = burst.slice(2, 12).every(m => atob(m.realtimeInput.audio.data).charCodeAt(1) !== 0) && atob(burst[12].realtimeInput.audio.data).charCodeAt(1) === 0;
  ok('sentence mode: the speech part really carries the voice', loudBytes);
  w.msg({ serverContent: { outputTranscription: { text: 'Full sentence.' }, modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: L.floatToPcm16Base64(new Float32Array(2400)) } }] } } });
  ok('sentence mode: translated voice waits for the end of the sentence', sess.pctx.played.length === 0);
  w.msg({ serverContent: { turnComplete: true } });
  await sleep(60);
  ok('sentence mode: end of turn -> plays, phase speaking', sess.pctx.played.length === 1 && ev.phases.includes('speaking'));
  const n1 = audioSent().length;
  feed(4, 0.4); await sleep(200);
  const during = audioSent().slice(n1);
  ok('sentence mode: while the phone speaks, the mic sends silence (no echo)', during.length >= 1 && during.every(m => atob(m.realtimeInput.audio.data).split('').every(c => c === '\0')), String(during.length));
  sess.pctx.currentTime = 5; await sleep(80);
  ok('sentence mode: after the phone finishes, back to listening', ev.phases[ev.phases.length - 1] === 'listening');
  // עצירה באמצע משפט: המשפט נשלח לפני סוף הזרם, והחיבור מחכה לתרגום
  feed(6, 0.3); await sleep(60);
  const n2 = audioSent().length;
  sess.stop({ drain: true });
  const after = w.sent.slice(w.sent.findIndex((m, i) => i >= 0 && false) + 1);
  const endIdx = w.sent.findIndex(m => m.realtimeInput && m.realtimeInput.audioStreamEnd);
  ok('sentence mode stop: the held sentence is sent before stream end', audioSent().length >= n2 + 6 && endIdx > 0 && w.sent.slice(0, endIdx).filter(m => m.realtimeInput && m.realtimeInput.audio).length === audioSent().length);
  await sleep(1600);
  ok('sentence mode stop: waits (>1.5s) for the translation of that sentence', w.readyState === 1 && sess.draining);
  w.msg({ serverContent: { outputTranscription: { text: 'Last.' }, modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: L.floatToPcm16Base64(new Float32Array(2400)) } }] }, turnComplete: true } });
  await sleep(900);
  ok('sentence mode stop: plays it and closes', w.readyState === 3 && sess.pctx.played.length === 2 && sess.rows.rows[sess.rows.rows.length - 1].tr === 'Last.');
}

// משפט שלם: "מתרגם" בלי תשובה חוזר ל"מקשיב" אחרי 5 שניות; נגן מושהה לא משתיק את המיקרופון
sockets = []; plan = () => 'ok';
({ sess, ev } = await run({ mode: 'sentence' }));
{
  const w = sockets[0], node = nodes[nodes.length - 1];
  const feed = (n, v) => { for (let i = 0; i < n; i++) node.port.onmessage({ data: new Float32Array(4800).fill(v) }); };
  feed(3, 0); feed(5, 0.3); feed(10, 0);
  ok('no reply: phase is translating', ev.phases[ev.phases.length - 1] === 'translating');
  await sleep(5300);
  ok('no reply: after 5s back to listening (not stuck on "translating")', ev.phases[ev.phases.length - 1] === 'listening', ev.phases.join(','));
  // תרגום שמושמע, אבל הנגן מושהה (שיחת טלפון): המיקרופון לא נשאר מושתק
  w.msg({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: L.floatToPcm16Base64(new Float32Array(24000)) } }] }, turnComplete: true } });
  sess.pctx.state = 'suspended';
  const n = w.sent.length;
  feed(3, 0); feed(4, 0.4);
  ok('paused player: the mic is not muted forever (speech is detected)', sess.gate.state === 'speech');
  sess.pctx.state = 'running';
  // עצירה עם שני משפטים בדרך: סוף התור של הראשון לא סוגר את החיבור לפני התרגום של השני
  feed(12, 0); await sleep(600);
  sess.pctx.currentTime = 100;
  feed(4, 0.4);
  sess.stop({ drain: true });
  w.msg({ serverContent: { outputTranscription: { text: 'First.' }, turnComplete: true } });
  await sleep(1200);
  ok('stop with two sentences on the way: still waiting for the second translation', w.readyState === 1 && sess.draining, `${sess.turnsDone}/${sess.burstsSent}`);
  w.msg({ serverContent: { outputTranscription: { text: 'Second.' }, turnComplete: true } });
  await sleep(900);
  ok('stop with two sentences: closes after the second', w.readyState === 3);
}

// עצירה בזמן התחברות: בלי הודעת שגיאה, בלי ניסיונות נוספים
sockets = []; plan = () => 'hang';
({ sess, ev } = await run({ stopEarly: 3 }));
await sleep(10);
ok('stop while connecting: quiet, no retries, mic released', !ev.error && sess.stopped && sockets.length <= 1 && sockets.every(x => x.readyState === 3));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
