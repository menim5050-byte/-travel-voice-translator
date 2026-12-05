// בדיקת יחידה (5.12.2026): בתאית, כינוי הגוף "אני" ומילת הנימוס חייבים להיות של אותו מין.
// בשטח יצא "ฉัน ... ครับ" (אני בלשון נקבה + נימוס של גבר). בודק את ההוראה שנשלחת למנוע התרגום.
// הרצה: node tests/thai_gender_test.mjs
// זיכרון ישן: תרגום מעורב לתאית מ-Groq (צריך להימחק), ותרגומים שצריכים להישאר
const oldCache = {
  'he|th|את רוצה להיפגש בערב': { t: 'คุณอยากเจอฉันในตอนเย็นไหมครับ', s: 'groq' },
  'he|th|g:male>female|תודה רבה': { t: 'ขอบคุณมากครับ', s: 'groq' },
  'he|th|בוקר טוב': { t: 'สวัสดีตอนเช้า', s: 'mymemory' },
  'he|ka|בוקר טוב': { t: 'დილა მშვიდობისა', s: 'groq' },
  'th|he|ขอบคุณ': { t: 'תודה', s: 'groq' }
};
globalThis.localStorage = {
  _m: { tvt_cache_v2: JSON.stringify(oldCache), tvt_cache_fix_groq_length: '1' },
  getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; }
};
globalThis.document = { createElement: () => ({ set innerHTML(v) { this.value = v; } }) };
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${cond ? '' : extra}`); };

const { groqPrompt } = await import('../js/translate.js');

const man = groqPrompt('he', 'th', { gender: { speaker: 'male' } });
ok('Thai, man speaking: "I" is ผม and the particle is ครับ', man.includes('ผม') && man.includes('ครับ') && /Never use ฉัน/.test(man), man.slice(-250));

const woman = groqPrompt('he', 'th', { gender: { speaker: 'female', listener: 'male' } });
ok('Thai, woman speaking: ฉัน with ค่ะ/คะ, never ผม or ครับ', woman.includes('ฉัน') && woman.includes('ค่ะ') && /Never use ผม or ครับ/.test(woman), woman.slice(-250));
ok('Thai, woman speaking: the "you" gender line is still there', woman.includes('spoken to is a man'));

const unknown = groqPrompt('he', 'th', {});
ok('Thai, gender not set: pronoun and particle must match, never mixed', unknown.includes('Never mix them') && !unknown.includes('the speaker is a man') && !unknown.includes('the speaker is a woman'), unknown.slice(-250));

const ja = groqPrompt('he', 'ja', { gender: { speaker: 'male' } });
ok('Thai: the rule covers the speaker\'s own words, not quotes of someone else', man.includes('in his own words') && man.includes('quotes from someone else') && woman.includes('in her own words'));
ok('Thai: no instruction to add a particle to every sentence', man.includes('where a polite particle fits') && !man.includes('polite sentences end with'));

ok('Other languages: no Thai line', !ja.includes('Thai:') && ja.includes('saying this message is a man'));

const enTh = groqPrompt('en', 'he', { gender: { speaker: 'male' } });
ok('Translating into Hebrew: no Thai line', !enTh.includes('Thai:'));

// ניקוי חד-פעמי של הזיכרון: רק תרגומים לתאית שמקורם ב-Groq נמחקים
const after = JSON.parse(localStorage.getItem('tvt_cache_v2'));
ok('cache: Groq translations into Thai removed (with and without gender)', !after['he|th|את רוצה להיפגש בערב'] && !after['he|th|g:male>female|תודה רבה'], JSON.stringify(Object.keys(after)));
ok('cache: other engines, other languages and Thai->Hebrew kept', after['he|th|בוקר טוב'] && after['he|ka|בוקר טוב'] && after['th|he|ขอบคุณ'], JSON.stringify(Object.keys(after)));
ok('cache: the cleanup runs once (flag saved)', localStorage.getItem('tvt_cache_fix_thai_gender') === '1');

console.log(`\n${pass}/${pass + fail} passed.`);
if (fail) process.exit(1);
