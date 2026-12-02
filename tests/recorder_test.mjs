// בדיקות יחידה להקלטה (js/recorder.js) עם מיקרופון מדומה: טיימר מרבי עצמאי, ושחרור המיקרופון,
// הטיימרים ומשאבי השמע כשיצירת ההקלטה או הפעלתה נכשלות. הרצה: node tests/recorder_test.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${cond ? '' : extra}`); };
const wait = ms => new Promise(r => setTimeout(r, ms));

const M = { streams: [], recorders: [], contexts: [], ctorFail: 0, startFail: false, noAudioContext: false, level: 0.02 };
function makeStream() {
  const tracks = [{ stopped: false, stop() { this.stopped = true; } }];
  const s = { tracks, getTracks: () => tracks, live: () => tracks.some(t => !t.stopped) };
  M.streams.push(s);
  return s;
}
class FakeRecorder {
  constructor(stream, opts) {
    if (M.ctorFail > 0) { M.ctorFail--; throw new Error('NotSupportedError: mimeType'); }
    this.stream = stream; this.opts = opts; this.state = 'inactive'; this.mimeType = (opts && opts.mimeType) || 'audio/webm'; this.stops = 0;
    M.recorders.push(this);
  }
  start() {
    if (M.startFail) throw new Error('InvalidStateError');
    this.state = 'recording';
    this._t = setInterval(() => this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(500)]) }), 50);
  }
  stop() {
    this.stops++;
    clearInterval(this._t); this.state = 'inactive';
    setTimeout(() => { this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(100)]) }); this.onstop && this.onstop(); }, 5);
  }
}
FakeRecorder.isTypeSupported = m => m.startsWith('audio/webm');
class FakeAudioContext {
  constructor() { if (M.noAudioContext) throw new Error('no audio'); this.state = 'running'; this.closed = false; M.contexts.push(this); }
  createMediaStreamSource() { return { connect() {} }; }
  createAnalyser() { return { fftSize: 512, getByteTimeDomainData(b) { const a = Math.round(M.level * 90); for (let i = 0; i < b.length; i++) b[i] = 128 + (i % 2 ? a : -a); } }; }
  close() { this.closed = true; this.state = 'closed'; }
}
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: async () => makeStream() } }, configurable: true });
globalThis.window = globalThis;
globalThis.MediaRecorder = FakeRecorder;
globalThis.AudioContext = FakeAudioContext;

const R = await import('../js/recorder.js');
const reset = () => { M.streams = []; M.recorders = []; M.contexts = []; M.ctorFail = 0; M.startFail = false; M.noAudioContext = false; M.level = 0.02; };

// 1. יצירת MediaRecorder נכשלת (גם בלי סוג קובץ): המיקרופון ומשאבי השמע משתחררים
{
  reset(); M.ctorFail = 2;
  let err = null; try { await R.startRecording({ onLevel: () => {} }); } catch (e) { err = e; }
  ok('MediaRecorder constructor fails -> start-failed, mic released', err && err.code === 'start-failed' && M.streams.length === 1 && !M.streams[0].live(), String(err && err.code));
  ok('MediaRecorder constructor fails -> no audio context left open', M.contexts.every(c => c.closed));
}
// 2. סוג הקובץ המועדף נדחה, בלי סוג עובד
{
  reset(); M.ctorFail = 1;
  const rec = await R.startRecording({});
  ok('preferred mime refused -> retried without one, recording works', M.recorders.length === 1 && !M.recorders[0].opts && M.recorders[0].state === 'recording');
  await rec.stop();
  ok('stop releases the mic', !M.streams[0].live());
}
// 3. הפעלת ההקלטה נכשלת: מיקרופון, מד עוצמה ו-AudioContext משתחררים, ומד העוצמה לא ממשיך לרוץ
{
  reset(); M.startFail = true;
  let levels = 0, err = null;
  try { await R.startRecording({ onLevel: () => { levels++; } }); } catch (e) { err = e; }
  const before = levels; await wait(400);
  ok('rec.start() fails -> start-failed, mic released', err && err.code === 'start-failed' && !M.streams[0].live(), String(err && err.code));
  ok('rec.start() fails -> audio context closed, level meter stopped', M.contexts.length === 1 && M.contexts[0].closed && levels === before, `levels ${before}->${levels}`);
}
// 4. הקלטה חדשה מיד אחרי כשל
{
  M.startFail = false;
  const ctl = await R.recordUtterance({ maxMs: 5000 });
  ok('new recording right after a failure works', M.streams.length === 2 && M.streams[1].live() && M.recorders.at(-1).state === 'recording');
  ctl.stop();
  const res = await ctl.done;
  ok('normal stop: reason user, blob kept, mic released', res.reason === 'user' && res.blob && res.blob.size > 0 && !M.streams[1].live(), JSON.stringify({ reason: res.reason, size: res.blob && res.blob.size }));
  await wait(150);
  ok('normal stop: recorder stopped once', M.recorders.at(-1).stops === 1, String(M.recorders.at(-1).stops));
}
// 5. מד העוצמה לא התחיל (אין AudioContext): התקרה עדיין נאכפת בטיימר עצמאי
{
  reset(); M.noAudioContext = true;
  const t0 = Date.now();
  const ctl = await R.recordUtterance({ maxMs: 400 });
  const res = await Promise.race([ctl.done, wait(3000).then(() => null)]);
  ok('no level meter -> still stops at maxMs (independent timer)', res && res.reason === 'max' && Date.now() - t0 < 1500, JSON.stringify(res && { reason: res.reason, ms: res.ms }));
  ok('no level meter -> reported as metered=false, mic released', res && res.metered === false && !M.streams[0].live());
}
// 6. ביטול: בלי קובץ, המיקרופון משתחרר, והטיימר המרבי לא יורה אחר כך
{
  reset();
  const ctl = await R.recordUtterance({ maxMs: 400 });
  await wait(250); // מד העוצמה מודד כל 120ms
  ctl.cancel();
  const res = await ctl.done;
  await wait(400);
  ok('cancel: no blob, reason cancel, mic released', res.reason === 'cancel' && res.blob === null && !M.streams[0].live());
  ok('cancel: max timer cleared (recorder not stopped again later)', M.recorders[0].stops === 1, String(M.recorders[0].stops));
  ok('with a level meter that reported: metered=true', res.metered === true);
}
// 7. עצירה רגילה לפני התקרה: הטיימר המרבי מתנקה
{
  reset();
  const ctl = await R.recordUtterance({ maxMs: 300 });
  await wait(80);
  ctl.stop();
  const res = await ctl.done;
  await wait(400);
  ok('stop before max: reason user and the max timer never fires', res.reason === 'user' && M.recorders[0].stops === 1);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
