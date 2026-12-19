// המסך של התרגום הקולי החי (ניסיוני). המנוע עצמו ב-js/live.js.
// שלב ראשון: "אני מדבר" (עברית) → אנגלית, ו"הצד השני מדבר" (בכל שפה) → עברית.
import { LiveSession, LIVE_ERRORS } from './live.js';
import { getGeminiKey } from './gemini.js';

const $ = id => document.getElementById(id);
const IDLE_STOP_MS = 90 * 1000;     // בלי דיבור ובלי תרגום: עוצרים כדי לא לשלוח קול לחינם
const MAX_SESSION_MS = 10 * 60e3;   // תקרה לחיבור אחד
const DIRS = {
  me: { target: 'en', tag: 'אני ← אנגלית', btn: 'liveMeBtn' },
  them: { target: 'he', tag: 'הצד השני ← עברית', btn: 'liveThemBtn' }
};

let hooks = {};
let el = {};
const st = { open: false, session: null, dir: null, timer: null, items: [], rowEls: new WeakMap(), lastDiag: '' };
const MODE_KEY = 'tvt_live_mode';
const MODE_HINT = {
  sentence: 'מחכה שתסיים משפט (שנייה של שקט), מתרגם את כולו ומשמיע ברצף. עיכוב של 2-3 שניות. בזמן שהטלפון מדבר, המיקרופון לא שולח.',
  fast: 'מתרגם תוך כדי דיבור. מהיר יותר, אבל התרגום והקול עלולים להיות קטועים.'
};
const PHASE_TEXT = {
  listening: '🎙️ מקשיב… דבר עכשיו',
  hearing: '👂 שומע… (שנייה של שקט = סוף המשפט)',
  translating: '⏳ מתרגם את המשפט…',
  speaking: '🔊 משמיע את התרגום… (המתן, המיקרופון מושתק)'
};
function getMode() { try { return localStorage.getItem(MODE_KEY) === 'fast' ? 'fast' : 'sentence'; } catch { return 'sentence'; } }
function setMode(m) { try { localStorage.setItem(MODE_KEY, m); } catch { /* ignore */ } }

export const liveIsOpen = () => st.open;

export function initLive(h) {
  hooks = h || {};
  el = {
    open: $('liveOpenBtn'), modal: $('liveModal'), close: $('liveCloseBtn'), keyHint: $('liveKeyHint'), keyBtn: $('liveKeyBtn'),
    me: $('liveMeBtn'), them: $('liveThemBtn'), meter: $('liveMeterBar'), timer: $('liveTimer'), status: $('liveStatus'),
    rows: $('liveRows'), empty: $('liveEmpty'), copy: $('liveCopyBtn'), clear: $('liveClearBtn'), diag: $('liveDiagText'),
    modeSentence: $('liveModeSentence'), modeFast: $('liveModeFast'), modeHint: $('liveModeHint')
  };
  if (!el.open || !el.modal) return;
  el.open.addEventListener('click', () => { hooks.unlockAudio && hooks.unlockAudio(); openLive(); });
  el.close.addEventListener('click', () => closeLive());
  el.keyBtn.addEventListener('click', () => hooks.openSettings && hooks.openSettings());
  el.me.addEventListener('click', () => toggle('me'));
  el.them.addEventListener('click', () => toggle('them'));
  el.copy.addEventListener('click', copyAll);
  el.modeSentence.addEventListener('click', () => chooseMode('sentence'));
  el.modeFast.addEventListener('click', () => chooseMode('fast'));
  paintMode();
  el.clear.addEventListener('click', clearRows);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && st.session) stopSession('התרגום נעצר כי יצאת מהאפליקציה.');
  });
  // אחרי שמירת מפתח בהגדרות (המפתח נשמר בסגירת החלון)
  const settings = $('settings');
  if (settings) settings.addEventListener('close', () => setTimeout(refreshKeyHint, 0));
  if (settings) settings.addEventListener('click', () => setTimeout(refreshKeyHint, 0));
}

export function openLive() {
  hooks.beforeOpen && hooks.beforeOpen();
  st.open = true;
  el.modal.classList.remove('hidden');
  refreshKeyHint();
  paintButtons();
  hooks.pushOverlay && hooks.pushOverlay();
  hooks.placeBanner && hooks.placeBanner();
}

export function closeLive(fromPopState) {
  if (!st.open) return;
  if (st.session) stopSession('');
  st.open = false;
  el.modal.classList.add('hidden');
  hooks.placeBanner && hooks.placeBanner();
  hooks.popOverlay && hooks.popOverlay(fromPopState);
}

function paintMode() {
  const m = getMode();
  for (const [b, k] of [[el.modeSentence, 'sentence'], [el.modeFast, 'fast']]) {
    const on = m === k;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.classList.toggle('bg-slate-700', on); b.classList.toggle('border-emerald-500', on); b.classList.toggle('text-white', on); b.classList.toggle('font-semibold', on);
    b.classList.toggle('bg-slate-800', !on); b.classList.toggle('border-slate-700', !on); b.classList.toggle('text-slate-300', !on);
  }
  el.modeHint.textContent = MODE_HINT[m];
}

function chooseMode(m) {
  if (getMode() === m) return;
  setMode(m);
  paintMode();
  // באמצע שיחה: ממשיכים מיד באותו צד, במצב החדש
  if (st.session && st.dir) { const d = st.dir; stopSession('', { drain: true }); startSession(d); }
}

function refreshKeyHint() {
  if (!el.keyHint) return;
  el.keyHint.classList.toggle('hidden', !!getGeminiKey());
}

function paintButtons() {
  for (const [k, d] of Object.entries(DIRS)) {
    const b = $(d.btn), on = st.dir === k;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.classList.toggle('bg-rose-700', on);
    b.classList.toggle('hover:bg-rose-600', on);
    b.classList.toggle('bg-emerald-700', !on && k === 'me');
    b.classList.toggle('hover:bg-emerald-600', !on && k === 'me');
    b.classList.toggle('bg-sky-700', !on && k === 'them');
    b.classList.toggle('hover:bg-sky-600', !on && k === 'them');
    b.querySelector('[data-role="label"]').textContent = on ? '⏹ עצור' : (k === 'me' ? '🎙️ אני מדבר' : '🎙️ הצד השני מדבר');
  }
}

function setStatus(text, tone = 'info') {
  el.status.textContent = text;
  el.status.className = 'text-sm min-h-[1.25rem] ' + (tone === 'error' ? 'text-rose-300' : tone === 'live' ? 'text-emerald-300 font-semibold' : 'text-slate-300');
}

function toggle(dirKey) {
  // עצירה ידנית ומעבר צד: מחכים כמה שניות לסוף התרגום של מה שכבר נאמר
  if (st.dir === dirKey) { stopSession('נעצר.', { drain: true }); return; }
  if (st.session) stopSession('', { drain: true });
  startSession(dirKey);
}

function startSession(dirKey) {
  const key = getGeminiKey();
  if (!key) { refreshKeyHint(); setStatus(LIVE_ERRORS.nokey, 'error'); return; }
  hooks.beforeOpen && hooks.beforeOpen(); // עוצר הקראה או הקלטה אחרת
  const d = DIRS[dirKey];
  st.dir = dirKey;
  paintButtons();
  hooks.keepScreenOn && hooks.keepScreenOn();
  const session = new LiveSession({
    key, target: d.target, mode: getMode(),
    on: {
      status: (kind, text) => { if (st.session === session) setStatus(text, kind === 'live' ? 'live' : 'info'); },
      phase: p => { if (st.session === session && PHASE_TEXT[p]) setStatus(PHASE_TEXT[p], 'live'); },
      level: v => { if (st.session === session) el.meter.style.width = Math.round(v * 100) + '%'; },
      row: row => { if (st.session === session || session.draining) { paintRow(row, d); hooks.keepScreenOn && hooks.keepScreenOn(); } },
      error: (kind, detail) => { if (st.session === session || !st.session) endUi(session, LIVE_ERRORS[kind] || LIVE_ERRORS.other, 'error', detail); },
      end: (msg, detail) => { if (st.session === session) endUi(session, msg, 'info', detail); }
    }
  });
  st.session = session;
  st.lastDiag = '';
  clearInterval(st.timer);
  st.timer = setInterval(() => tick(session), 500);
  el.timer.textContent = '0:00';
  // בלי await לפני: ההפעלה של הקול צריכה לקרות בתוך הלחיצה
  session.start().finally(() => { if (st.session === session) paintDiag(session); });
}

function tick(session) {
  if (st.session !== session) return;
  paintDiag(session);
  if (!session.startedAt) return;
  const now = Date.now(), secs = Math.floor((now - session.startedAt) / 1000);
  el.timer.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  if (session.speaking) session.lastActivity = now;
  if (now - session.startedAt > MAX_SESSION_MS) stopSession('נעצר אחרי 10 דקות (הגבלה לחיבור אחד). לחץ שוב כדי להמשיך.');
  else if (now - session.lastActivity > IDLE_STOP_MS) stopSession('נעצר אחרי 90 שניות בלי דיבור. לחץ שוב כדי להמשיך.');
}

function endUi(session, msg, tone, detail) {
  paintDiag(session, detail);
  if (st.session === session) { st.session = null; st.dir = null; clearInterval(st.timer); }
  el.meter.style.width = '0%';
  paintButtons();
  setStatus(msg, tone);
}

function stopSession(msg, { drain = false } = {}) {
  const s = st.session;
  if (!s) return;
  st.session = null; st.dir = null;
  clearInterval(st.timer);
  s.stop({ drain });
  paintDiag(s);
  el.meter.style.width = '0%';
  paintButtons();
  setStatus(msg || '');
}

function paintRow(row, d) {
  el.empty.classList.add('hidden');
  let node = st.rowEls.get(row);
  if (!node) {
    node = document.createElement('div');
    node.className = 'flex flex-col gap-1 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2';
    const tag = document.createElement('span');
    tag.className = 'text-[11px] text-slate-400';
    tag.textContent = d.tag;
    const tr = document.createElement('p');
    tr.dataset.role = 'tr'; tr.dir = 'auto';
    tr.className = 'text-lg text-white leading-snug break-words';
    const src = document.createElement('p');
    src.dataset.role = 'src'; src.dir = 'auto';
    src.className = 'text-xs text-slate-400 break-words';
    node.append(tag, tr, src);
    el.rows.appendChild(node);
    st.rowEls.set(row, node);
    st.items.push({ row, d });
  }
  node.querySelector('[data-role="tr"]').textContent = row.tr.trim() || '…';
  node.querySelector('[data-role="src"]').textContent = row.src.trim();
  el.rows.scrollTop = el.rows.scrollHeight;
}

function paintDiag(session, extra) {
  if (!el.diag || !session) return;
  const g = session.diag;
  const lines = [
    `model: ${g.model || '-'}`, `auth: ${g.auth || '-'}`, `target: ${session.target} · mode: ${session.mode}`,
    session.gate ? `sentence: bursts ${session.gate.bursts} · noise ${session.gate.floor.toFixed(3)} · threshold ${session.gate.threshold().toFixed(3)}` : '',
    session.delays && session.delays.length ? `delay: end of sentence -> voice ${session.delays.map(x => x.toFixed(1)).join(', ')}s` : '',
    `audio: ${session.ctx ? Math.round(session.ctx.sampleRate) + 'Hz ' + session.ctx.state : '-'} · ${g.capture || '-'} · sent ${Math.round(session.sentSeconds)}s`,
    `mic: chunks ${session.micChunks || 0} · peak ${(session.micPeak || 0).toFixed(3)}`,
    session.player ? `play: ${session.pctx ? Math.round(session.pctx.sampleRate) + 'Hz' : 'shared'} · chunks ${session.player.chunks} · underruns ${session.player.underruns} · buffer ${Math.round(session.player.lead * 1000)}ms · interrupted ${session.interrupts || 0}` : '',
    ...g.attempts.map(a => 'try: ' + a),
    g.lastClose ? 'close: ' + g.lastClose : '',
    extra ? 'error: ' + extra : ''
  ].filter(Boolean);
  el.diag.textContent = lines.join('\n');
}

function allText() {
  return st.items.filter(x => x.row.tr.trim() || x.row.src.trim())
    .map(x => `${x.row.tr.trim()}\n(${x.row.src.trim()})`).join('\n\n'); // כמו בהעתקה של מצב האזנה
}

async function copyAll() {
  const t = allText();
  if (!t) { setStatus('אין עדיין מה להעתיק.'); return; }
  try { await navigator.clipboard.writeText(t); setStatus('הועתק.'); } catch { setStatus('ההעתקה לא הצליחה בדפדפן הזה.', 'error'); }
}

function clearRows() {
  for (const x of st.items) { const n = st.rowEls.get(x.row); if (n) n.remove(); st.rowEls.delete(x.row); }
  st.items = [];
  el.empty.classList.remove('hidden');
  if (!st.session) setStatus('');
}
