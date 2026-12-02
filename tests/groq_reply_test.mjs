// בדיקות יחידה לתשובות של Groq (סבב 3.12.2026): תשובה קטועה, תשובה קצרה ואמיתית, אצווה בדיקה-לכל-פריט,
// החלפת מפתח אחרי שגיאת הרשאה, ניקוי הזיכרון הישן, ותשובה קטועה בצילום. הכל עם שירותים מדומים בלבד.
// הרצה: node tests/groq_reply_test.mjs
const KEY_BAD = 'gsk_' + 'b'.repeat(40), KEY_OK = 'gsk_' + 'a'.repeat(40);
// זיכרון ישן (לפני התיקון): תרגום קטוע מ-Groq, ותרגום רגיל מ-MyMemory
const oldCache = {
  'he|ka|איפה התחנה המרכזית של האוטובוסים בעיר': { t: 'სად', s: 'groq' },
  'he|ka|בוקר טוב': { t: 'დილა მშვიდობისა', s: 'mymemory' }
};
globalThis.localStorage = {
  _m: { tvt_groq_key: KEY_OK, tvt_cache_v2: JSON.stringify(oldCache) },
  getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; }
};
globalThis.document = { createElement: () => ({ set innerHTML(v) { this.value = v; } }) };
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${cond ? '' : extra}`); };

const res = (status, body) => ({ ok: status === 200, status, headers: { get: () => null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => (typeof body === 'string' ? JSON.parse(body) : body) });
const S = { groq: [], mm: [], google: [], chat: null, mm_out: 'ქართული თარგმანი სრული', google_out: 'fail', auth: {} };
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('api.groq.com')) {
    const key = String((init.headers || {}).Authorization || '').replace('Bearer ', '');
    if (S.auth[key] === 401) return res(401, { error: { message: 'Invalid API Key' } });
    if (u.endsWith('/models')) return res(200, { data: [{ id: 'openai/gpt-oss-120b' }, { id: 'openai/gpt-oss-20b' }, { id: 'qwen/qwen3.8-27b' }] });
    const body = JSON.parse(init.body); S.groq.push({ key, body });
    return res(200, S.chat(body));
  }
  if (u.includes('mymemory')) { S.mm.push(u); return res(200, { responseStatus: 200, responseData: { translatedText: S.mm_out } }); }
  if (u.includes('google.com')) { S.google.push(u); return S.google_out === 'fail' ? res(500, '') : res(200, [S.google_out]); }
  return res(404, '');
};
const reply = (content, finish = 'stop') => ({ choices: [{ message: { role: 'assistant', content }, finish_reason: finish }] });

const T = await import('../js/translate.js');

// 1. ניקוי חד-פעמי של הזיכרון הישן: רק מה שמקורו ב-Groq נמחק
{
  const c = JSON.parse(localStorage.getItem('tvt_cache_v2'));
  ok('old cache: Groq entries removed once, others kept', !c['he|ka|איפה התחנה המרכזית של האוטובוסים בעיר'] && c['he|ka|בוקר טוב'] && localStorage.getItem('tvt_cache_fix_groq_length') === '1', JSON.stringify(c));
}

// 2. HTTP 200 עם finish_reason=length ומילה אחת בגאורגית: לא מתקבל, לא נשמר, עוברים לגיבוי
{
  S.chat = () => reply('სად', 'length');
  const src = 'איפה התחנה המרכזית של האוטובוסים בעיר';
  const r = await T.translate(src, 'he', 'ka');
  ok('cut-off Groq reply (finish_reason=length) is not accepted -> fallback engine', r.text === S.mm_out && r.source === 'mymemory' && S.groq.length >= 1, JSON.stringify(r));
  const c = JSON.parse(localStorage.getItem('tvt_cache_v2'));
  const key = `he|ka|${src}`;
  ok('cut-off reply never reaches the cache', c[key] && c[key].t === S.mm_out && c[key].s === 'mymemory', JSON.stringify(c[key]));
  const again = await T.translate(src, 'he', 'ka');
  ok('second request: the cached full translation, not the cut-off word', again.text === S.mm_out && again.source === 'cache', JSON.stringify(again));
  ok('Groq got a generous token budget for Georgian', S.groq[0].body.max_completion_tokens >= 1000 + src.length * 8 || S.groq[0].body.max_completion_tokens === 8192, String(S.groq[0].body.max_completion_tokens));
}

// 3. תרגום אמיתי וקצר (finish_reason=stop) מתקבל גם כשהוא מילה אחת
{
  S.groq = []; S.mm = [];
  S.chat = () => reply('გმადლობთ');
  const r = await T.translate('תודה', 'he', 'ka');
  ok('a short real translation is accepted (not rejected for being short)', r.text === 'გმადლობთ' && r.source === 'groq' && S.mm.length === 0, JSON.stringify(r));
}

// 4. אצווה (מצב האזנה): כל פריט נבדק לבד, הסדר נשמר, ורק פריט חשוד חוזר כ-null
{
  S.chat = () => reply(JSON.stringify({ t: ['სად არის სადგური', 'Где вокзал', 42, '', 'გმადლობთ'] }));
  const out = await T.translateBatch(['איפה התחנה', 'איפה הרכבת', 'כמה זה עולה', 'בסדר', 'תודה'], 'he', 'ka');
  ok('batch: good items kept in place, wrong language / non-string / empty -> null', Array.isArray(out) && out.length === 5 &&
    out[0] === 'სად არის სადგური' && out[1] === null && out[2] === null && out[3] === null && out[4] === 'გმადლობთ', JSON.stringify(out));
  S.chat = () => reply('{"t": ["სად არის', 'length');
  ok('batch: cut-off reply -> null (rows are then translated one by one)', await T.translateBatch(['איפה התחנה', 'תודה'], 'he', 'ka') === null);
  S.chat = () => reply(JSON.stringify({ t: ['სად არის სადგური'] }));
  ok('batch: wrong number of items -> null', await T.translateBatch(['איפה התחנה', 'תודה'], 'he', 'ka') === null);
}

// 5. מפתח שגוי -> שגיאת הרשאה -> מפתח חדש ותקין: החדש נוסה מיד, בלי ההשהיה של הקודם
{
  S.auth[KEY_BAD] = 401; localStorage.setItem('tvt_groq_key', KEY_BAD);
  S.groq = []; S.mm = []; S.chat = () => reply('ერთი');
  const r1 = await T.translate('משפט ראשון עם מפתח שגוי', 'he', 'ka');
  ok('bad key: falls back to the regular services', r1.source === 'mymemory' && /מפתח Groq לא תקין/.test(T.lastGroqTranslateError), JSON.stringify(r1));
  S.mm = [];
  const r2 = await T.translate('משפט שני עם אותו מפתח שגוי', 'he', 'ka');
  ok('bad key: not retried right away (paused)', r2.source === 'mymemory' && S.groq.filter(c => c.key === KEY_BAD).length === 0, JSON.stringify(r2));
  localStorage.setItem('tvt_groq_key', KEY_OK); S.mm = []; S.chat = () => reply('სამი');
  const r3 = await T.translate('משפט שלישי עם המפתח החדש', 'he', 'ka');
  ok('new valid key: used immediately, not stuck in the old key pause', r3.source === 'groq' && r3.text === 'სამი' && S.groq.some(c => c.key === KEY_OK) && S.mm.length === 0, JSON.stringify(r3));
}

// 6. צילום: תשובה שנקטעה, ו-JSON קטוע
{
  const V = await import('../js/vision.js');
  const img = 'data:image/jpeg;base64,AAAA';
  S.chat = () => reply('{"language":"ka","original":"სასტუმრო","translation":"מלון"}', 'length');
  let e1 = null; try { await V.readAndTranslate(img, 'he'); } catch (e) { e1 = e; }
  ok('photo: finish_reason=length -> error with retry, not a partial result', e1 && e1.code === 'truncated', String(e1 && e1.code));
  S.chat = () => reply('{"language":"ka","original":"სასტუმრო","translation":"מל');
  let e2 = null; try { await V.readAndTranslate(img, 'he'); } catch (e) { e2 = e; }
  ok('photo: cut-off JSON -> error, raw JSON is never shown as the translation', e2 && e2.code === 'bad', String(e2 && e2.code));
  S.chat = () => reply('{"language":"ka","original":"სასტუმრო","translation":"מלון","prices":[],"note":""}');
  const r = await V.readAndTranslate(img, 'he');
  ok('photo: a complete reply is parsed normally', r.translation === 'מלון' && r.original === 'სასტუმრო' && r.language === 'ka', JSON.stringify(r));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
