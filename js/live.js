// תרגום קולי חי (ניסיוני): דיבור נכנס, דיבור מתורגם יוצא, דרך Gemini Live Translate של Google.
// המיקרופון נשלח בזרם (PCM 16kHz), והתרגום חוזר כקול (PCM 24kHz) וכטקסט של שני הצדדים.
// כל חיבור מתרגם לשפת יעד אחת. שפת הדובר מזוהה לבד. מפתח ה-Gemini נשמר רק בטלפון (כמו היום).
// מקורות: הדוגמאות הרשמיות של Google (github.com/google-gemini/gemini-live-api-examples, 17.12.2026)
// וה-SDK הרשמי google-genai 3.12.0 (מבנה הודעת ההגדרה ובקשת המפתח הזמני).
import { GEMINI_BASE } from './gemini.js';

// הראשון הוא המודל החדש (2.12.2026). השני הוא הקודם, למקרה שהחדש לא זמין בחשבון.
export const LIVE_MODELS = ['gemini-4-live-translate', 'gemini-3.5-live-translate-preview'];
const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.';
const IN_RATE = 16000, OUT_RATE = 24000;
const AUTH_KEY = 'tvt_live_auth'; // איזו דרך התחברות הצליחה בפעם האחרונה: 'key' או 'token'
const SETUP_TIMEOUT_MS = 12000;

/* ---------- חלקים טהורים (נבדקים בבדיקות יחידה) ---------- */

/** הודעת ההגדרה הראשונה בחיבור. */
export function buildSetup(model, target) {
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        // echoTargetLanguage=false: דיבור שכבר בשפת היעד (למשל התרגום עצמו שנקלט שוב במיקרופון) לא מוקרא שוב
        translationConfig: { targetLanguageCode: target, echoTargetLanguage: false }
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {}
    }
  };
}

/** מוריד קצב דגימה ל-16kHz בזרם (ממוצע לכל חלון, שומר מצב בין חלקים). */
export function makeDownsampler(inRate, outRate = IN_RATE) {
  const step = inRate / outRate;
  let absIn = 0, nextEdge = step, acc = 0, cnt = 0, last = 0;
  return x => {
    const out = [];
    for (let i = 0; i < x.length; i++) {
      acc += x[i]; cnt++; last = x[i];
      while (absIn + i + 1 >= nextEdge) {
        out.push(cnt ? acc / cnt : last);
        acc = 0; cnt = 0; nextEdge += step;
      }
    }
    absIn += x.length;
    return Float32Array.from(out);
  };
}

function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** Float32 (-1..1) ל-PCM 16 ביט little-endian ב-base64. */
export function floatToPcm16Base64(f) {
  const buf = new ArrayBuffer(f.length * 2), v = new DataView(buf);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    v.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytesToBase64(new Uint8Array(buf));
}
/** PCM 16 ביט little-endian ב-base64 ל-Float32. */
export function pcm16Base64ToFloat(b64) {
  const bin = atob(b64), n = bin.length >> 1, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    if (s >= 0x8000) s -= 0x10000;
    out[i] = s / 0x8000;
  }
  return out;
}
export function rms(f) { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i]; return f.length ? Math.sqrt(s / f.length) : 0; }

/** מפרק הודעה מהשרת. הודעה אחת יכולה להכיל גם קול וגם תמלול. */
export function parseServerMessage(d) {
  const r = { setupComplete: false, audio: [], inText: '', outText: '', outDone: false, turnComplete: false, interrupted: false, goAway: null };
  if (!d || typeof d !== 'object') return r;
  if (d.setupComplete) r.setupComplete = true;
  if (d.goAway) r.goAway = d.goAway;
  const sc = d.serverContent;
  if (sc) {
    const parts = (sc.modelTurn && sc.modelTurn.parts) || [];
    for (const p of parts) if (p.inlineData && p.inlineData.data && /audio/i.test(p.inlineData.mimeType || 'audio')) r.audio.push(p.inlineData.data);
    if (sc.inputTranscription && sc.inputTranscription.text) r.inText = sc.inputTranscription.text;
    if (sc.outputTranscription) { r.outText = sc.outputTranscription.text || ''; r.outDone = !!sc.outputTranscription.finished; }
    if (sc.turnComplete) r.turnComplete = true;
    if (sc.interrupted) r.interrupted = true;
  }
  return r;
}

/** סוג התקלה לפי קוד וסיבת הסגירה ש-Google מחזירה. */
export function classifyClose(code, reason) {
  const t = String(reason || '');
  if (/quota|RESOURCE_EXHAUSTED|rate.?limit|too many requests/i.test(t) || code === 1013) return 'quota';
  if (/location|region|country/i.test(t)) return 'region';
  if (/api.?key|permission|PERMISSION_DENIED|UNAUTHENTICATED|unauthori[sz]ed|access.?token|credential|forbidden/i.test(t)) return 'auth';
  if (/not found|NOT_FOUND|not supported|unsupported|is not available|does not exist|unknown model/i.test(t)) return 'model';
  if (/invalid|INVALID_ARGUMENT|unknown name|cannot find field|payload/i.test(t)) return 'config';
  if (code === 1008) return 'auth';
  return 'other';
}

export const LIVE_ERRORS = {
  nokey: 'לתרגום חי צריך מפתח Gemini. הדבק אותו בהגדרות (אותו מפתח של בדיקת התרגום).',
  offline: 'אין אינטרנט. תרגום חי עובד רק עם חיבור.',
  mic: 'אין גישה למיקרופון. אשר גישה למיקרופון לאתר בדפדפן ונסה שוב.',
  audio: 'הדפדפן לא תומך בהשמעה ובהקלטה הנדרשות. נסה בדפדפן Chrome או Brave מעודכן.',
  auth: 'Google לא קיבלה את מפתח ה-Gemini לתרגום חי. בדוק את המפתח בהגדרות (שמור ובדוק).',
  model: 'מודל התרגום החי לא זמין כרגע לחשבון ה-Gemini שלך.',
  quota: 'המכסה של Gemini לתרגום חי נגמרה כרגע. נסה שוב מאוחר יותר.',
  region: 'Google לא מאפשרת את השירות הזה במדינה שבה אתה נמצא.',
  config: 'Google דחתה את הגדרות החיבור. זו תקלה באפליקציה, לא אצלך. שלח למפתח את הפרטים הטכניים.',
  timeout: 'Gemini לא ענה תוך 12 שניות. בדוק את האינטרנט ונסה שוב.',
  other: 'החיבור לתרגום החי נכשל. נסה שוב בעוד רגע.'
};

/**
 * מצב "משפט שלם": מחזיק את הקול של המשפט עד שהדובר מסיים (שנייה של שקט), ואז משחרר את כל המשפט בבת אחת.
 * כך המודל מקבל את המשפט כולו לפני שהוא מתחיל לתרגם, במקום לתרגם מילה-מילה.
 * בשקט הקול עובר הלאה (באיחור של 300ms), כדי שהחיבור יישאר פעיל והמודל ישמע את סוף הדיבור.
 * זיהוי דיבור לפי עוצמה, יחסית לרעש הרקע שנמדד כל הזמן (יורד מהר, עולה לאט).
 */
export class SentenceGate {
  constructor({ chunkMs = 100, startChunks = 2, endSilenceMs = 1000, maxMs = 12000, delayChunks = 3, minLevel = 0.02 } = {}) {
    Object.assign(this, { chunkMs, startChunks, endSilenceMs, maxMs, delayChunks, minLevel });
    this.state = 'idle'; this.pending = []; this.held = []; this.run = 0; this.quietMs = 0; this.heldMs = 0;
    this.floor = 0.005; this.bursts = 0;
  }
  threshold() { return Math.max(this.minLevel, this.floor * 3); }
  /** מחזיר { out: חתיכות לשליחה עכשיו, event: 'start' | 'end' | undefined }. muted: הטלפון משמיע, המיקרופון מושתק */
  push(chunk, level, { muted = false } = {}) {
    const th = this.threshold();
    const loud = !muted && level > th, talking = !muted && level > th * 0.6;
    // רעש הרקע: יורד מיד לרמה שקטה יותר, ועולה לאט (כ-10 שניות) ברעש קבוע. בזמן השתקה לא מודדים
    if (!muted) this.floor = level < this.floor ? level : this.floor + (Math.min(level, 0.3) - this.floor) * 0.01;
    if (this.state === 'idle') {
      this.pending.push(chunk);
      this.run = loud ? this.run + 1 : 0;
      if (this.run >= this.startChunks) {
        this.state = 'speech'; this.held = this.pending; this.pending = [];
        this.heldMs = this.held.length * this.chunkMs; this.quietMs = 0;
        return { out: [], event: 'start' };
      }
      const out = [];
      while (this.pending.length > this.delayChunks) out.push(this.pending.shift());
      return { out };
    }
    this.held.push(chunk); this.heldMs += this.chunkMs;
    this.quietMs = talking ? 0 : this.quietMs + this.chunkMs;
    if (this.quietMs >= this.endSilenceMs || this.heldMs >= this.maxMs) {
      const out = this.held; this.held = []; this.state = 'idle'; this.run = 0; this.bursts++;
      return { out, event: 'end' };
    }
    return { out: [] };
  }
  /** בעצירה: כל מה שמחכה יוצא מיד */
  flush() { const r = [...this.pending, ...this.held]; this.pending = []; this.held = []; this.state = 'idle'; this.run = 0; return r; }
}

/**
 * מרכיב שורות משיחה מתמלולים שמגיעים בחתיכות: כל שורה = מה שנאמר + התרגום שלו.
 * שורה חדשה מתחילה כשמגיע דיבור חדש אחרי שהתרגום הקודם הסתיים (סוף תור, או 1.5 שניות בלי תרגום חדש).
 */
export class TranscriptRows {
  constructor(gapMs = 1500) { this.rows = []; this.gapMs = gapMs; this.closed = true; this.lastOutAt = 0; }
  current() { return this.rows[this.rows.length - 1]; }
  _open(now) { this.rows.push({ src: '', tr: '', at: now }); this.closed = false; }
  addInput(text, now = Date.now()) {
    if (!text) return null;
    const cur = this.current();
    if (this.closed || !cur || (cur.tr && now - this.lastOutAt > this.gapMs)) this._open(now);
    this.current().src += text;
    return this.current();
  }
  addOutput(text, now = Date.now()) {
    if (!text) return null;
    if (this.closed || !this.current()) this._open(now);
    this.current().tr += text;
    this.lastOutAt = now;
    return this.current();
  }
  endTurn() { this.closed = true; }
}

/* ---------- קול: הקלטה והשמעה ---------- */

// המעבד שרץ על המיקרופון: אוסף כ-100ms ושולח לחוט הראשי. נטען מ-Blob, בלי קובץ נוסף.
const CAPTURE_WORKLET = `
class TvtLiveCapture extends AudioWorkletProcessor {
  constructor() { super(); this.size = Math.round(sampleRate * 0.1); this.buf = new Float32Array(this.size); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) { this.buf[this.n++] = ch[i]; if (this.n === this.size) { this.port.postMessage(this.buf.slice(0)); this.n = 0; } }
    return true;
  }
}
registerProcessor('tvt-live-capture', TvtLiveCapture);`;

/**
 * השמעת התרגום. הקול מגיע מהרשת בחתיכות ובקצב לא אחיד, ולכן יש מאגר קטן (jitter buffer):
 * כשההשמעה ריקה, החתיכה הבאה מתחילה רק אחרי 300ms, כדי שעיכוב קטן ברשת לא יקטע את הקול.
 * אם החתיכה הבאה איחרה בפחות מ-0.4 שניות (קטיעה באמצע דיבור, לא הפסקה בין משפטים), המאגר גדל ב-100ms, עד 700ms.
 * אחרי 10 שניות בלי קטיעה, המאגר קטן בחזרה ב-100ms (לא פחות מ-300ms), כדי שהעיכוב לא יישאר גבוה לתמיד.
 */
export class Player {
  constructor(ctx, { lead = 0.3, maxLead = 0.7, hold = false, holdMax = 2, holdQuiet = 0.7 } = {}) {
    this.ctx = ctx; this.t = 0; this.srcs = new Set();
    this.lead = lead; this.minLead = lead; this.maxLead = maxLead; this.lastUnderrun = 0;
    this.chunks = 0; this.underruns = 0;
    // hold (מצב משפט שלם): אוספים את התרגום ומשמיעים ברצף אחד, כשהוא נגמר או אחרי 2 שניות של קול
    this.hold = hold; this.holdMax = holdMax; this.holdQuiet = holdQuiet; this.q = []; this.qDur = 0; this.qFirst = 0; this.qLast = 0;
    this.gain = ctx.createGain(); this.gain.connect(ctx.destination);
  }
  /** נקודת הכניסה לחתיכת קול מתורגם */
  enqueue(f) {
    if (!f.length) return;
    if (!this.hold || this.playing) { this.play(f); return; } // כבר משמיע: ממשיך ברצף
    const now = this.ctx.currentTime;
    if (!this.q.length) this.qFirst = now;
    this.q.push(f); this.qDur += f.length / OUT_RATE; this.qLast = now;
    if (this.qDur >= this.holdMax) this.release();
  }
  /** נקרא כמה פעמים בשנייה: משחרר כשהתרגום נעצר לרגע או כשחיכינו מספיק */
  tick() {
    if (!this.q.length) return;
    const now = this.ctx.currentTime;
    if (now - this.qLast >= this.holdQuiet || now - this.qFirst >= this.holdMax + 0.5) this.release();
  }
  release() {
    if (!this.q.length) return;
    const q = this.q; this.q = []; this.qDur = 0;
    q.forEach((f, i) => this.play(f, i === 0 ? 0.08 : undefined)); // כבר חיכינו: מתחילים מיד, וכל השאר ברצף
  }
  get busy() { return this.playing || this.q.length > 0; }
  play(f, leadOverride) {
    if (!f.length) return;
    const now = this.ctx.currentTime;
    const buf = this.ctx.createBuffer(1, f.length, OUT_RATE);
    buf.getChannelData(0).set(f);
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.connect(this.gain);
    let start = this.t;
    if (this.t < now + 0.02 && leadOverride !== undefined) start = now + leadOverride;
    else if (this.t < now + 0.02) {
      // ההשמעה התרוקנה. חתיכה שאיחרה במעט = קטיעה באמצע דיבור. הפסקה ארוכה יותר = משפט חדש
      if (this.t > 0 && now - this.t < 0.4) { this.underruns++; this.lastUnderrun = now; this.lead = Math.min(this.maxLead, this.lead + 0.1); }
      else if (this.lead > this.minLead && now - this.lastUnderrun > 10) { this.lead = Math.max(this.minLead, this.lead - 0.1); this.lastUnderrun = now; }
      start = now + this.lead;
    }
    s.start(start);
    this.t = start + buf.duration;
    this.chunks++;
    this.srcs.add(s);
    s.onended = () => this.srcs.delete(s);
  }
  flush() { for (const s of this.srcs) { try { s.stop(); } catch { /* ignore */ } } this.srcs.clear(); this.t = 0; this.q = []; this.qDur = 0; }
  get playing() { return this.ctx.currentTime < this.t; }
}

function liveAuthPref() { try { return localStorage.getItem(AUTH_KEY) === 'token' ? 'token' : 'key'; } catch { return 'key'; } }
function setLiveAuthPref(v) { try { localStorage.setItem(AUTH_KEY, v); } catch { /* ignore */ } }

/** מפתח זמני לחיבור אחד (הדרך ש-Google ממליצה עליה לדפדפן). נבנה עם המפתח הקבוע, בכותרת. */
export async function createLiveToken(key, setup, { fetchImpl = fetch, withSetup = true } = {}) {
  // בלי זמני תפוגה: ברירות המחדל של Google (30 דקות, ודקה לפתיחת החיבור) לא תלויות בשעון של הטלפון
  const body = { uses: 1 };
  if (withSetup) body.bidiGenerateContentSetup = setup.setup;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  let res, raw = '';
  try {
    res = await fetchImpl(`${GEMINI_BASE}/auth_tokens`, {
      method: 'POST', signal: ctrl.signal, referrerPolicy: 'no-referrer',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    raw = await res.text().catch(() => '');
  } catch (e) {
    throw Object.assign(new Error('token: network'), { kind: ctrl.signal.aborted ? 'timeout' : 'other', detail: 'auth_tokens: ' + (e && e.message || 'network') });
  } finally { clearTimeout(timer); }
  if (!res.ok) {
    let msg = '';
    try { msg = JSON.parse(raw).error.message || ''; } catch { msg = raw.slice(0, 200); }
    const badKey = /api.?key|API_KEY_INVALID|credential|unauthenticated/i.test(msg);
    const kind = res.status === 401 || res.status === 403 || (res.status === 400 && badKey) ? 'auth' : res.status === 429 ? 'quota' : res.status === 400 ? 'config' : 'other';
    throw Object.assign(new Error('token ' + res.status), { kind, status: res.status, detail: `auth_tokens ${res.status}: ${msg}`.slice(0, 240) });
  }
  let name = '';
  try { name = JSON.parse(raw).name || ''; } catch { /* ignore */ }
  if (!name) throw Object.assign(new Error('token: empty'), { kind: 'other', detail: 'auth_tokens: no name' });
  return name;
}

/**
 * חיבור אחד של תרגום חי לשפת יעד אחת.
 * on: { status(kind, text), row(row, rows), level(0..1), error(kind, detail), end(reason) }
 */
export class LiveSession {
  constructor({ key, target, mode = 'sentence', on = {}, WebSocketImpl, fetchImpl } = {}) {
    this.key = key; this.target = target; this.on = on;
    this.mode = mode === 'fast' ? 'fast' : 'sentence';
    this.gate = this.mode === 'sentence' ? new SentenceGate() : null;
    this.sendQ = []; this.phase = '';
    this.WS = WebSocketImpl || globalThis.WebSocket;
    this.fetchImpl = fetchImpl || ((...a) => fetch(...a));
    this.rows = new TranscriptRows();
    this.ws = null; this.ctx = null; this.stream = null; this.node = null; this.player = null;
    this.ready = false; this.stopped = false; this.draining = false; this.audioClosed = false;
    this.diag = { model: '', auth: '', attempts: [], lastClose: '', capture: '' };
    this.startedAt = 0; this.lastActivity = 0; this.sentSeconds = 0; this.goAway = null;
  }
  emit(name, ...a) { try { this.on[name] && this.on[name](...a); } catch (e) { console.warn('live ui', e); } }

  /** חייב להיקרא מתוך לחיצה (בלי await לפני), כדי שהדפדפן יאפשר השמעה. */
  async start() {
    if (!this.key) { this.fail('nokey'); return; }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.fail('offline'); return; }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC || !this.WS || !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { this.fail('audio'); return; }
    try { this.ctx = new AC({ latencyHint: 'playback' }); } catch { this.fail('audio'); return; } // מאגר גדול יותר = פחות קטיעות בטלפון
    try { this.ctx.resume && this.ctx.resume(); } catch { /* ignore */ }
    // להשמעה: נגן נפרד בקצב של התרגום (24kHz, כמו בדוגמה של Google), כך שכל החתיכות באותו קצב ואין "קליקים" בין חתיכות.
    // נוצר כאן, בתוך הלחיצה, כדי שהדפדפן יאפשר השמעה. אם לא נתמך, משמיעים דרך הנגן של המיקרופון.
    try { this.pctx = new AC({ sampleRate: OUT_RATE, latencyHint: 'playback' }); this.pctx.resume && this.pctx.resume(); } catch { this.pctx = null; }
    this.player = new Player(this.pctx || this.ctx, { hold: this.mode === 'sentence' });
    this.emit('status', 'mic', 'מבקש גישה למיקרופון…');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) { this.fail('mic', e && e.name); return; }
    if (this.stopped) { this.cleanup(); return; }
    try { await this.startCapture(); } catch (e) { this.fail('audio', e && e.message); return; }
    if (this.stopped) { this.cleanup(); return; }
    this.emit('status', 'connecting', 'מתחבר ל-Gemini…');
    try { await this.connect(); } catch (e) { if (!this.stopped) this.fail(e.kind || 'other', e.detail || e.message); return; }
    if (this.stopped) { this.cleanup(); return; }
    this.startedAt = this.lastActivity = Date.now();
    this.emit('status', 'live', 'דבר עכשיו');
    if (this.gate) {
      // שולח את התור בקצב של פי 4 מזמן אמת (משפט של 4 שניות יוצא בשנייה), ובודק את ההשמעה ואת שלב השיחה
      this.pumpTimer = setInterval(() => this.pump(), 25);
      this.setPhase('listening');
    }
  }

  setPhase(p) {
    if (this.phase === p) return;
    this.phase = p;
    if (p === 'translating') this.translatingAt = Date.now();
    this.emit('phase', p);
  }

  sendAudio(d) {
    if (!this.ws || this.ws.readyState !== 1) return;
    this.sentSeconds += d.length / IN_RATE;
    try { this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: floatToPcm16Base64(d), mimeType: `audio/pcm;rate=${IN_RATE}` } } })); } catch { /* ignore */ }
  }

  pump() {
    if (this.stopped) return;
    if (this.pctx && this.pctx.state === 'suspended' && Date.now() - (this.resumeAt || 0) > 2000) { this.resumeAt = Date.now(); try { this.pctx.resume(); } catch { /* ignore */ } }
    const c = this.sendQ.shift();
    if (c && this.ready) this.sendAudio(c);
    this.player.tick();
    if (this.player.playing) this.setPhase('speaking');
    else if (this.phase === 'speaking' && !this.player.busy && this.player.ctx.currentTime > this.player.t + 0.3) this.setPhase('listening');
    else if (this.phase === 'translating' && !this.player.busy && Date.now() - (this.lastOutAt || 0) > 5000 && Date.now() - this.translatingAt > 5000) this.setPhase('listening');
  }

  async startCapture() {
    const src = this.ctx.createMediaStreamSource(this.stream);
    const down = makeDownsampler(this.ctx.sampleRate);
    const mute = this.ctx.createGain(); mute.gain.value = 0; mute.connect(this.ctx.destination);
    const onChunk = f => {
      if (this.stopped) return;
      const lv = rms(f);
      this.micChunks = (this.micChunks || 0) + 1; this.micPeak = Math.max(this.micPeak || 0, lv);
      this.emit('level', Math.min(1, lv * 6));
      const d = down(f);
      if (!this.ready || !d.length || !this.ws || this.ws.readyState !== 1) return;
      if (!this.gate) { this.sendAudio(d); return; }
      // משפט שלם. בזמן שהטלפון משמיע תרגום (ועוד 0.3 שניות), נשלח שקט: הטלפון לא יתרגם את עצמו
      // רק כשהנגן באמת רץ: נגן מושהה (שיחת טלפון, חסימת השמעה) לא ישתיק את המיקרופון לתמיד
      const p = this.player, speakingNow = p.ctx.state === 'running' && p.t > 0 && p.ctx.currentTime < p.t + 0.3;
      const { out, event } = this.gate.push(speakingNow ? new Float32Array(d.length) : d, lv, { muted: speakingNow });
      if (event === 'start') this.setPhase('hearing');
      if (event === 'end') { this.setPhase('translating'); this.burstAt = Date.now(); this.burstsSent = (this.burstsSent || 0) + 1; }
      for (const c of out) this.sendQ.push(c);
    };
    if (this.ctx.audioWorklet && globalThis.AudioWorkletNode) {
      const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'application/javascript' }));
      try { await this.ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
      this.node = new AudioWorkletNode(this.ctx, 'tvt-live-capture');
      this.node.port.onmessage = e => onChunk(e.data);
      this.diag.capture = 'worklet';
    } else {
      // דפדפן ישן בלי AudioWorklet
      this.node = this.ctx.createScriptProcessor(4096, 1, 1);
      this.node.onaudioprocess = e => onChunk(e.inputBuffer.getChannelData(0).slice(0));
      this.diag.capture = 'script';
    }
    src.connect(this.node);
    this.node.connect(mute);
    this.src = src;
  }

  async connect() {
    const models = LIVE_MODELS.slice();
    let mi = 0, auth = liveAuthPref(), switchedAuth = false, lastErr = null;
    for (let guard = 0; guard < 6; guard++) {
      if (this.stopped) throw Object.assign(new Error('stopped'), { kind: 'other' });
      try {
        await this.attempt(models[mi], auth);
        setLiveAuthPref(auth);
        this.diag.model = models[mi]; this.diag.auth = auth;
        return;
      } catch (e) {
        lastErr = e;
        this.diag.attempts.push(`${models[mi]} · ${auth === 'key' ? 'מפתח' : 'מפתח זמני'}: ${e.kind}${e.detail ? ' · ' + e.detail : ''}`.slice(0, 300));
        if (e.kind === 'quota' || e.kind === 'region') break;
        if (e.kind === 'model' && mi + 1 < models.length) { mi++; continue; }
        if (!switchedAuth && ['auth', 'other', 'timeout', 'config'].includes(e.kind)) { switchedAuth = true; auth = auth === 'key' ? 'token' : 'key'; continue; }
        break;
      }
    }
    throw lastErr || Object.assign(new Error('live: failed'), { kind: 'other' });
  }

  async attempt(model, auth) {
    const setup = buildSetup(model, this.target);
    let url;
    if (auth === 'token') {
      let token;
      try { token = await createLiveToken(this.key, setup, { fetchImpl: this.fetchImpl }); }
      catch (e) {
        if (e.kind !== 'config') throw e;
        token = await createLiveToken(this.key, setup, { fetchImpl: this.fetchImpl, withSetup: false });
      }
      url = `${WS_BASE}BidiGenerateContentConstrained?access_token=${encodeURIComponent(token)}`;
    } else {
      url = `${WS_BASE}BidiGenerateContent?key=${encodeURIComponent(this.key)}`;
    }
    if (this.stopped) throw Object.assign(new Error('stopped'), { kind: 'other' });
    await new Promise((resolve, reject) => {
      let settled = false, live = false; // live: ההגדרה התקבלה והחיבור הזה פעיל
      const ws = new this.WS(url);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      const timer = setTimeout(() => { if (!settled) { settled = true; try { ws.close(); } catch { /* ignore */ } reject(Object.assign(new Error('timeout'), { kind: 'timeout' })); } }, SETUP_TIMEOUT_MS);
      ws.onopen = () => { try { ws.send(JSON.stringify(setup)); } catch { /* ignore */ } };
      ws.onmessage = ev => {
        let d;
        try { d = JSON.parse(typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data)); } catch { return; }
        const m = parseServerMessage(d);
        if (m.setupComplete && !settled) { settled = true; live = true; clearTimeout(timer); this.ready = true; resolve(); }
        if (live && this.ws === ws) { this.handle(m); if (this.draining) this.drainTick(m); }
      };
      ws.onerror = () => { /* הפרטים מגיעים ב-onclose */ };
      ws.onclose = ev => {
        const detail = `${ev.code}${ev.reason ? ' ' + ev.reason : ''}`.slice(0, 240);
        if (this.ws === ws) this.diag.lastClose = detail;
        if (!settled) { settled = true; clearTimeout(timer); reject(Object.assign(new Error('closed'), { kind: classifyClose(ev.code, ev.reason), detail })); return; }
        if (live && this.ws === ws && this.draining) { this.finishDrain(); return; }
        if (live && this.ws === ws && !this.stopped) this.closedMidway(ev, detail);
      };
    });
  }

  handle(m) {
    if (m.goAway) this.goAway = m.goAway;
    if (m.interrupted) this.interrupts = (this.interrupts || 0) + 1; // בתרגום לא קוטעים את הקול (כמו בדוגמה של Google)
    if (m.audio.length) {
      this.lastOutAt = Date.now();
      // זמן מסוף המשפט עד הקול המתורגם הראשון (להשוואה בין המצבים)
      if (this.burstAt) { this.delays = (this.delays || []).concat((Date.now() - this.burstAt) / 1000).slice(-10); this.burstAt = 0; }
    }
    for (const b of m.audio) { try { this.player.enqueue(pcm16Base64ToFloat(b)); } catch { /* ignore */ } }
    if (m.turnComplete || m.outDone) this.player.release();
    if (m.turnComplete) this.turnsDone = (this.turnsDone || 0) + 1;
    let row = null;
    if (m.inText) { row = this.rows.addInput(m.inText); this.lastActivity = Date.now(); }
    if (m.outText) { row = this.rows.addOutput(m.outText); this.lastActivity = Date.now(); }
    if (row) this.emit('row', row, this.rows.rows);
    if (m.turnComplete || m.outDone) this.rows.endTurn();
  }

  closedMidway(ev, detail) {
    const kind = classifyClose(ev.code, ev.reason);
    if (this.player) this.player.release(); // מה שכבר הגיע נשמע עד הסוף
    const msg = this.goAway ? 'Google סגרה את החיבור בסוף הזמן המותר לשיחה אחת. לחץ שוב כדי להמשיך.'
      : kind === 'quota' ? LIVE_ERRORS.quota
      : ev.code === 1000 ? 'החיבור נסגר. לחץ שוב כדי להמשיך.'
      : 'החיבור לתרגום החי נותק. לחץ שוב כדי להמשיך.';
    this.stop();
    this.emit('end', msg, detail);
  }

  fail(kind, detail) {
    if (this.stopped) return; // המשתמש כבר עצר: בלי הודעת שגיאה
    this.stop();
    this.emit('error', kind, detail || '');
  }

  /**
   * עצירה. המיקרופון נסגר מיד. עם drain: החיבור נשאר פתוח עד 4 שניות כדי לקבל את סוף התרגום
   * של מה שכבר נאמר (כמו בדוגמה הרשמית של Google), ואז נסגר. תרגום שכבר הגיע ממשיך להישמע עד הסוף.
   */
  stop({ drain = false } = {}) {
    if (this.stopped) return;
    this.stopped = true;
    this.releaseMic();
    clearInterval(this.pumpTimer);
    const ws = this.ws;
    if (drain && this.ready && ws && ws.readyState === 1) {
      // משפט שלם: מה שעוד מחכה (משפט שנאמר ממש לפני העצירה) נשלח עכשיו, ואז מחכים קצת יותר לתרגום שלו
      const rest = this.gate ? [...this.sendQ, ...this.gate.flush()] : [];
      this.sendQ = [];
      const hadSpeech = this.gate && (rest.length > this.gate.delayChunks || this.phase === 'translating');
      if (this.gate && rest.length > this.gate.delayChunks) this.burstsSent = (this.burstsSent || 0) + 1;
      for (const c of rest) this.sendAudio(c);
      this.ready = false; this.draining = true; this.drainSeen = false;
      this.drainStart = Date.now();
      this.drainLast = Date.now() + (hadSpeech ? 2000 : 0);
      const maxMs = hadSpeech ? 8000 : 4000;
      try { ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } })); } catch { /* ignore */ }
      this.drainTimer = setInterval(() => {
        this.player && this.player.tick();
        const idle = Date.now() - this.drainLast;
        if (idle > 1500 || Date.now() - this.drainStart > maxMs) this.finishDrain();
      }, 100);
      return;
    }
    this.ready = false;
    try { ws && ws.readyState <= 1 && ws.close(1000); } catch { /* ignore */ }
    this.ws = null;
    this.closeAudio();
  }

  drainTick(m) {
    if (m.inText || m.outText || m.audio.length) this.drainLast = Date.now();
    // סוף תור: עוד רגע קצר וסוגרים. במשפט שלם: רק כשכל המשפטים שנשלחו קיבלו תרגום
    const allDone = !this.gate || (this.turnsDone || 0) >= (this.burstsSent || 0);
    if ((m.turnComplete || m.outDone) && allDone) { this.drainSeen = true; this.drainLast = Date.now() - 800; }
  }

  finishDrain() {
    if (!this.draining) return;
    this.draining = false;
    clearInterval(this.drainTimer);
    const ws = this.ws;
    this.ws = null;
    try { ws && ws.readyState <= 1 && ws.close(1000); } catch { /* ignore */ }
    if (this.player) this.player.release(); // תרגום שעוד חיכה להשמעה נשמע עד הסוף
    this.closeAudio();
    this.emit('drained');
  }

  releaseMic() {
    try { this.src && this.src.disconnect(); } catch { /* ignore */ }
    try { this.node && this.node.disconnect(); } catch { /* ignore */ }
    if (this.node && this.node.port) this.node.port.onmessage = null;
    if (this.node && 'onaudioprocess' in this.node) this.node.onaudioprocess = null;
    if (this.stream) this.stream.getTracks().forEach(t => { try { t.stop(); } catch { /* ignore */ } });
    this.stream = null; this.node = null; this.src = null;
  }

  closeAudio() {
    if (this.audioClosed) return;
    this.audioClosed = true;
    const ctx = this.ctx, pctx = this.pctx, player = this.player;
    const out = (player && player.ctx) || ctx;
    // נותנים לתרגום שכבר הגיע להסתיים, ואז סוגרים
    const wait = player && out && player.playing ? Math.min(15000, (player.t - out.currentTime) * 1000 + 300) : 0;
    const close = c => { try { c && c.state !== 'closed' && c.close(); } catch { /* ignore */ } };
    if (ctx && ctx !== out) close(ctx);
    setTimeout(() => { close(out); if (pctx && pctx !== out) close(pctx); if (ctx && ctx === out) close(ctx); }, wait);
  }

  cleanup() { clearInterval(this.pumpTimer); this.releaseMic(); this.closeAudio(); }

  get speaking() { return !!(this.player && !this.stopped && this.player.playing); }
}
