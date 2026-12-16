// תמלול הקלטה עם Whisper של Groq (חינמי עם מפתח אישי).
// המפתח נשמר רק בטלפון של המשתמש (localStorage), לא בקוד ולא באתר.
import { LANGUAGES } from './languages.js';

const KEY = 'tvt_groq_key';
export const GROQ_BASE = 'https://api.groq.com/openai/v1';
export const GROQ_MODEL = 'whisper-large-v3-turbo';
// אם Groq תשבית את המודל הראשי, עוברים לבא ברשימה
const WHISPER_MODELS = [GROQ_MODEL, 'whisper-large-v3'];
// בשיחה מעדיפים את המודל המדויק יותר. לפי התיעוד של Groq הוא מיועד ליישומים שרגישים לטעויות ומדברים כמה שפות
// (שיעור שגיאות כ-10.3% מול 12% ב-turbo), ומגבלות השימוש החינמיות של שני המודלים זהות. הקלטות ארוכות נשארות על turbo.
export const CONVERSATION_MODELS = ['whisper-large-v3', GROQ_MODEL];

/**
 * fetch עם הגבלת זמן שכוללת גם את קריאת התשובה. ברשת תקועה (נדידה, Wi-Fi של מלון) בקשה בלי הגבלה
 * נשארת פתוחה בלי סוף, והמסך נתקע על "מתמלל...". מחזיר { res, text }. בזמן שנגמר זורק שגיאה עם code='timeout'.
 */
export async function fetchWithTimeout(url, init = {}, ms = 20000, outer) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
  const onOuter = () => ctrl.abort();
  if (outer) { if (outer.aborted) ctrl.abort(); else outer.addEventListener('abort', onOuter); }
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    return { res, text };
  } catch (e) {
    if (timedOut) throw Object.assign(new Error('timeout'), { code: 'timeout' });
    throw e;
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener('abort', onOuter);
  }
}

// Optional in-memory override. A pre-existing saved key is never overwritten in temporary mode.
let temporaryKey = '';
export const isGroqKeyTemporary = () => !!temporaryKey;
export function getGroqKey() {
  if (temporaryKey) return temporaryKey;
  try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
}
export function setGroqKey(v, temporary = false) {
  temporaryKey = temporary ? v : '';
  if (temporary) return;
  try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* ignore */ }
}
export const looksLikeGroqKey = v => /^gsk_[A-Za-z0-9]{20,}$/.test(String(v || '').trim());

// Whisper מחזיר את שם השפה באנגלית ("romanian"). ממפים לקודים של האפליקציה.
const NAME_TO_KEY = {
  hebrew: 'he', english: 'en', romanian: 'ro', moldavian: 'ro', moldovan: 'ro', arabic: 'ar', thai: 'th', russian: 'ru',
  spanish: 'es', castilian: 'es', french: 'fr', german: 'de', italian: 'it', portuguese: 'pt', greek: 'el', turkish: 'tr',
  hungarian: 'hu', czech: 'cs', polish: 'pl', dutch: 'nl', flemish: 'nl', japanese: 'ja', korean: 'ko', chinese: 'zh',
  mandarin: 'zh', vietnamese: 'vi', hindi: 'hi', georgian: 'ka'
};
export function detectedLangKey(name) {
  const n = String(name || '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LANGUAGES, n)) return n; // כבר קוד ("ro")
  return NAME_TO_KEY[n] || null;
}

/**
 * האם קטע תמלול חשוד: כנראה לא דיבור אמיתי (Whisper נוטה "להמציא" טקסט מרעש), או חזרה על אותן מילים.
 * הספים הם ברירות המחדל של Whisper בקוד הפתוח: no_speech 0.6 יחד עם avg_logprob מתחת ל-1-, ו-compression_ratio מעל 2.4.
 * Groq מחזיר את הנתונים האלה לכל קטע כשמבקשים verbose_json.
 */
export function isDubiousSegment(s) {
  const nsp = Number(s && s.no_speech_prob), lp = Number(s && s.avg_logprob), cr = Number(s && s.compression_ratio);
  if (Number.isFinite(nsp) && Number.isFinite(lp) && nsp > 0.6 && lp < -1) return true;
  if (Number.isFinite(cr) && cr > 2.4) return true;
  return false;
}

function errorFor(status, body) {
  const msg = (() => { try { return JSON.parse(body).error.message || ''; } catch { return String(body || '').slice(0, 160); } })();
  if (status === 401 || status === 403) return { code: 'auth', text: 'מפתח Groq לא תקין. בדוק אותו בהגדרות.' };
  if (status === 429) return { code: 'limit', text: 'הגעת למגבלת השימוש החינמית של Groq. נסה שוב מאוחר יותר.' };
  if (status === 413) return { code: 'too-big', text: 'ההקלטה גדולה מדי לשליחה. נסה הקלטה קצרה יותר.' };
  return { code: 'http', text: `שירות התמלול החזיר שגיאה (${status}). ${msg}`.trim().slice(0, 200) };
}

/** בודק שהמפתח עובד (ושהדפדפן יכול לפנות ל-Groq). מחזיר true או זורק שגיאה עם text בעברית. */
export async function testGroqKey(key) {
  let res, body;
  try {
    ({ res, text: body } = await fetchWithTimeout(`${GROQ_BASE}/models`, { headers: { Authorization: `Bearer ${key}` }, referrerPolicy: 'no-referrer' }, 15000));
  } catch (err) {
    const e = new Error(err.code === 'timeout' ? 'Groq לא ענה תוך 15 שניות (הרשת חלשה). נסה שוב.' : 'אין חיבור לשירות Groq (בדוק אינטרנט).'); e.code = err.code === 'timeout' ? 'timeout' : 'network'; throw e;
  }
  if (!res.ok) { const x = errorFor(res.status, body); const e = new Error(x.text); e.code = x.code; throw e; }
  return true;
}

/** ביטחון בזיהוי, 0..1, מתוך avg_logprob של הקטעים (ממוצע משוקלל באורך). null אם אין נתון. */
export function confidenceOf(segs) {
  let w = 0, sum = 0;
  for (const s of segs || []) {
    const lp = Number(s && s.avg_logprob);
    if (!Number.isFinite(lp)) continue;
    const len = Math.max(0.2, (Number(s.end) || 0) - (Number(s.start) || 0));
    sum += Math.exp(Math.min(0, lp)) * len; w += len;
  }
  return w ? Math.round((sum / w) * 100) / 100 : null;
}

/**
 * שולח הקלטה לתמלול. langKey = קוד שפה, או 'auto' לזיהוי אוטומטי.
 * מחזיר { text, langKey (שזוהתה או שנבחרה), segments: [{ start, end, text }] }.
 */
export async function transcribe(blob, { langKey = 'auto', filename = 'recording.webm', signal, models = WHISPER_MODELS, filterDubious = false, prompt = '' } = {}) {
  const key = getGroqKey();
  if (!key) { const e = new Error('חסר מפתח Groq. הוסף אותו בהגדרות.'); e.code = 'no-key'; throw e; }
  let res, body = '', usedModel = '';
  // זמן מרבי לכל ניסיון: 25 שניות, ועוד 10 שניות לכל מגה-בייט של הקלטה (הקלטה ארוכה במצב האזנה)
  const limitMs = 25000 + Math.ceil((blob && blob.size ? blob.size : 0) / 1e6) * 10000;
  for (const model of models) {
    usedModel = model;
    const form = new FormData();
    form.append('file', blob, filename);
    form.append('model', model);
    form.append('response_format', 'verbose_json');
    form.append('temperature', '0');
    if (langKey && langKey !== 'auto') form.append('language', langKey);
    if (prompt) form.append('prompt', String(prompt).slice(0, 400)); // הקשר: שמות מקומות ומשפטים אחרונים (Groq מגביל ל-224 אסימונים)
    try {
      ({ res, text: body } = await fetchWithTimeout(`${GROQ_BASE}/audio/transcriptions`, {
        method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, referrerPolicy: 'no-referrer'
      }, limitMs, signal));
    } catch (err) {
      const aborted = signal && signal.aborted;
      const e = new Error(aborted ? 'השליחה בוטלה.' : err.code === 'timeout'
        ? 'התמלול לוקח יותר מדי זמן (הרשת חלשה). ההקלטה שמורה, אפשר לנסות שוב.'
        : 'אין חיבור לשירות התמלול. ההקלטה שמורה, אפשר לנסות שוב.');
      e.code = aborted ? 'aborted' : err.code === 'timeout' ? 'timeout' : 'network'; throw e;
    }
    // המודל הושבת, או שהגענו למגבלה שלו: מנסים את המודל הבא ברשימה
    const gone = res.status === 404 || res.status === 429 || (res.status === 400 && /model_not_found|decommissioned|does not exist/i.test(body));
    if (!gone) break;
  }
  if (!res.ok) { const x = errorFor(res.status, body); const e = new Error(x.text); e.code = x.code; throw e; }
  let d;
  try { d = JSON.parse(body); } catch { const e = new Error('תשובה לא צפויה משירות התמלול.'); e.code = 'bad'; throw e; }
  let raw = Array.isArray(d.segments) ? d.segments : [];
  let dropped = 0;
  if (filterDubious && raw.length) {
    const kept = raw.filter(s => !isDubiousSegment(s));
    dropped = raw.length - kept.length;
    raw = kept;
  }
  const segments = raw.map(s => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim() })).filter(s => s.text);
  // אם סיננו קטעים, הטקסט נבנה מהקטעים שנשארו. אחרת משתמשים בטקסט המלא כמו שהוא.
  const text = dropped ? segments.map(s => s.text).join(' ').trim() : String(d.text || '').trim();
  return {
    text,
    langKey: langKey !== 'auto' ? langKey : detectedLangKey(d.language),
    detectedName: d.language || '',
    model: usedModel,
    duration: Number(d.duration) || 0,
    dropped,
    confidence: confidenceOf(raw),
    segments: segments.length ? segments : (text ? [{ start: 0, end: Number(d.duration) || 0, text }] : [])
  };
}

// מחבר קטעים קצרים לפסקאות קריאות (עד כ-350 בתים, או הפסקה של יותר מ-2 שניות)
export function groupSegments(segments, maxBytes = 350) {
  const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const bytes = s => (enc ? enc.encode(s).length : s.length * 2);
  const out = [];
  let cur = null;
  for (const s of segments) {
    // מחברים לקטע הקודם אם אין הפסקה ארוכה, האורך סביר, והקודם לא הסתיים במשפט שלם (או שהוא קצר מאוד)
    const canMerge = cur && s.start - cur.end <= 2 && bytes(cur.text + ' ' + s.text) <= maxBytes &&
      (!/[.!?؟。！？]$/.test(cur.text) || bytes(cur.text) < 120);
    if (canMerge) { cur.text += ' ' + s.text; cur.end = s.end; continue; }
    if (cur) out.push(cur);
    cur = { start: s.start, end: s.end, text: s.text };
  }
  if (cur) out.push(cur);
  return out;
}
