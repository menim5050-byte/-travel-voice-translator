// 23 שפות. mm = קוד ל-MyMemory, lingva = קוד ל-Lingva (שם עברית היא iw ולא he).
const L = (nameHe, native, code, dir, mm, lingva) => ({ nameHe, native, speechCode: code, ttsCode: code, dir, mm, lingva });

// משפט קצר בכל שפה ל"בדיקת שמע" ולכפתור "השמע דוגמה" בהגדרות
const SAMPLES = {
  he: "בדיקת שמע, שלום",
  en: "Audio test, hello",
  ro: "Test audio, bună ziua",
  ar: "اختبار الصوت، مرحبا",
  th: "ทดสอบเสียง สวัสดีครับ",
  ru: "Проверка звука, здравствуйте",
  es: "Prueba de audio, hola",
  fr: "Test audio, bonjour",
  de: "Audiotest, hallo",
  it: "Prova audio, ciao",
  pt: "Teste de áudio, olá",
  el: "Δοκιμή ήχου, γεια σας",
  tr: "Ses testi, merhaba",
  ka: "ხმის შემოწმება, გამარჯობა",
  hu: "Hangteszt, helló",
  cs: "Zkouška zvuku, dobrý den",
  pl: "Test dźwięku, dzień dobry",
  nl: "Geluidstest, hallo",
  ja: "音声テスト、こんにちは",
  ko: "음성 테스트, 안녕하세요",
  zh: "语音测试，你好",
  vi: "Kiểm tra âm thanh, xin chào",
  hi: "ऑडियो परीक्षण, नमस्ते"
};

export const LANGUAGES = {
  he: L('עברית', 'עברית', 'he-IL', 'rtl', 'he', 'iw'),
  en: L('אנגלית', 'English', 'en-US', 'ltr', 'en', 'en'),
  ro: L('רומנית', 'Română', 'ro-RO', 'ltr', 'ro', 'ro'),
  ar: L('ערבית', 'العربية', 'ar-SA', 'rtl', 'ar', 'ar'),
  th: L('תאילנדית', 'ไทย', 'th-TH', 'ltr', 'th', 'th'),
  ru: L('רוסית', 'Русский', 'ru-RU', 'ltr', 'ru', 'ru'),
  es: L('ספרדית', 'Español', 'es-ES', 'ltr', 'es', 'es'),
  fr: L('צרפתית', 'Français', 'fr-FR', 'ltr', 'fr', 'fr'),
  de: L('גרמנית', 'Deutsch', 'de-DE', 'ltr', 'de', 'de'),
  it: L('איטלקית', 'Italiano', 'it-IT', 'ltr', 'it', 'it'),
  pt: L('פורטוגזית', 'Português', 'pt-PT', 'ltr', 'pt', 'pt'),
  el: L('יוונית', 'Ελληνικά', 'el-GR', 'ltr', 'el', 'el'),
  tr: L('טורקית', 'Türkçe', 'tr-TR', 'ltr', 'tr', 'tr'),
  ka: L('גאורגית', 'ქართული', 'ka-GE', 'ltr', 'ka', 'ka'),
  hu: L('הונגרית', 'Magyar', 'hu-HU', 'ltr', 'hu', 'hu'),
  cs: L('צ׳כית', 'Čeština', 'cs-CZ', 'ltr', 'cs', 'cs'),
  pl: L('פולנית', 'Polski', 'pl-PL', 'ltr', 'pl', 'pl'),
  nl: L('הולנדית', 'Nederlands', 'nl-NL', 'ltr', 'nl', 'nl'),
  ja: L('יפנית', '日本語', 'ja-JP', 'ltr', 'ja', 'ja'),
  ko: L('קוריאנית', '한국어', 'ko-KR', 'ltr', 'ko', 'ko'),
  zh: L('סינית', '中文', 'zh-CN', 'ltr', 'zh-CN', 'zh'),
  vi: L('וייטנאמית', 'Tiếng Việt', 'vi-VN', 'ltr', 'vi', 'vi'),
  hi: L('הינדית', 'हिन्दी', 'hi-IN', 'ltr', 'hi', 'hi')
};

for (const [k, v] of Object.entries(SAMPLES)) LANGUAGES[k].sample = v;

/* ---------- האם התרגום באמת בשפת היעד ---------- */
// בכל שפה עם כתב משלה בודקים שרוב האותיות בתרגום בכתב הזה. כך מזהים טקסט שחזר בלי תרגום,
// או תשובה בשפה אחרת (למשל רוסית במקום גאורגית), ולא מציגים עליהם "✓ אומת".
const SCRIPT_RE = {
  latin: /\p{Script=Latin}/u, hebrew: /\p{Script=Hebrew}/u, arabic: /\p{Script=Arabic}/u, thai: /\p{Script=Thai}/u,
  cyrillic: /\p{Script=Cyrillic}/u, greek: /\p{Script=Greek}/u, devanagari: /\p{Script=Devanagari}/u,
  hangul: /\p{Script=Hangul}/u, japanese: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u,
  han: /\p{Script=Han}/u, georgian: /\p{Script=Georgian}/u
};
const NON_LATIN = { he: 'hebrew', ar: 'arabic', th: 'thai', ru: 'cyrillic', el: 'greek', hi: 'devanagari', ko: 'hangul', ja: 'japanese', zh: 'han', ka: 'georgian' };
export const scriptOf = k => NON_LATIN[k] || 'latin';
const lettersOf = s => String(s || '').match(/\p{L}/gu) || [];
const shareIn = (chars, script) => (chars.length ? chars.filter(c => SCRIPT_RE[script].test(c)).length / chars.length : null);
const flat = s => String(s || '').trim().toLowerCase().replace(/[\s.!?؟,،。！？"'“”«»]+/g, ' ').trim();
const wordCount = s => (flat(s) ? flat(s).split(' ').length : 0);
// מילות נימוס ושיחה נפוצות אינן שם גם כשהן מתחילות באות גדולה ("Thank You", "Hello")
const COMMON_WORDS = new Set(['thank', 'thanks', 'you', 'hello', 'hi', 'please', 'sorry', 'yes', 'no', 'bye', 'goodbye', 'good', 'morning', 'evening', 'night', 'excuse', 'me']);
// שם, מותג או כתובת: רוב המילים (של 2 תווים ומעלה) מתחילות באות גדולה או בספרה (Hilton Garden Inn, Strada Lipscani 12, iPhone 15)
function nameLike(s) {
  const w = String(s || '').trim().split(/[\s,]+/).map(x => x.replace(/[.!?؟:;"'“”«»()]+$/u, '')).filter(x => x.length >= 2);
  if (!w.length) return false;
  const named = x => !COMMON_WORDS.has(x.toLowerCase()) && (/^[\p{Lu}\d]/u.test(x) || /^\p{Ll}\p{Lu}/u.test(x));
  return w.filter(named).length / w.length >= 0.6;
}
const latinShare = s => shareIn(lettersOf(s), 'latin');

/** איזה חלק מהאותיות בטקסט כתוב בכתב של השפה (0..1), או null כשיש פחות משתי אותיות. */
export function scriptShare(text, lang) {
  if (!Object.prototype.hasOwnProperty.call(LANGUAGES, lang)) return null;
  const all = lettersOf(text);
  return all.length < 2 ? null : shareIn(all, scriptOf(lang));
}

/**
 * האם טקסט כתוב בכתב של שפת היעד (כשאין מקור להשוואה, למשל תשובה חופשית של מודל הצילום).
 * מחזיר null כשיש פחות משתי אותיות (מספרים בלבד). בשפה שאינה לטינית לא סופרים אותיות לטיניות (שמות ומותגים),
 * אלא אם כל הטקסט לטיני.
 */
export function inTargetScript(text, to) {
  if (!Object.prototype.hasOwnProperty.call(LANGUAGES, to)) return null;
  const all = lettersOf(text);
  if (all.length < 2) return null;
  const tScript = scriptOf(to);
  const pool = tScript === 'latin' ? all : all.filter(c => !SCRIPT_RE.latin.test(c));
  return (pool.length ? shareIn(pool, tScript) : 0) >= 0.5;
}

/**
 * true כשהתרגום כנראה לא בשפת היעד: הטקסט חזר כמו שהוא, או שהוא בכתב של שפה אחרת.
 * from יכול להיות 'auto'. שמות ומותגים בכתב לטיני (Hilton, Wi-Fi) לא נחשבים שגיאה.
 */
const EN_ONLY = new Set(['the', 'are', 'how', 'much', 'what', 'where', 'please', 'you', 'your', 'this', 'with', 'and', 'would', 'could', 'need', 'want', 'have', 'there', 'which', 'when', 'thank', 'thanks']);
function englishLike(out, src) {
  const words = String(out || '').toLowerCase().match(/\p{L}+/gu) || [];
  if (words.length < 4) return false;
  const inSrc = new Set(String(src || '').toLowerCase().match(/\p{L}+/gu) || []);
  const hits = words.filter(w => EN_ONLY.has(w) && !inSrc.has(w));
  return new Set(hits).size >= 2 && hits.length / words.length >= 0.3;
}
export function looksUntranslated(src, out, from, to) {
  // הבדיקות האוטומטיות מחזירות תרגום מדומה "MM:<המקור>", ולכן מכבות את הבדיקה הזו (חוץ מהבדיקות שלה עצמה)
  if (globalThis.__tvtSkipScriptCheck === true) return false;
  if (!Object.prototype.hasOwnProperty.call(LANGUAGES, to) || from === to) return false;
  const outL = lettersOf(out);
  if (outL.length < 2) return false; // מספרים, מחירים וסימנים בלבד
  const tScript = scriptOf(to);
  const fScript = Object.prototype.hasOwnProperty.call(LANGUAGES, from) ? scriptOf(from) : null;
  const echo = flat(src) === flat(out);
  // אותו כתב (למשל אנגלית ורומנית): טקסט שחזר כמו שהוא מזוהה רק כשזה משפט שלם, כי שם של מילה או שתיים חוזר בצדק.
  // תרגום שאינו חוזר נבדק בהמשך לפי הכתב, כדי לתפוס שפה אחרת לגמרי (רוסית במקום רומנית).
  if (fScript === tScript && echo) return wordCount(src) >= 3 && !nameLike(src);
  // תשובה באנגלית כששפת היעד לטינית אחרת (רומנית, ספרדית...): הכתב זהה, ולכן בודקים מילים שקיימות רק באנגלית.
  // מילים שהופיעו גם במקור (שם מלון באנגלית) לא נספרות.
  if (tScript === 'latin' && to !== 'en' && englishLike(out, src)) return true;
  // טקסט לטיני שחזר כמו שהוא לשפה בכתב אחר (אנגלית ← גאורגית): שם, מותג, כתובת ומספר חוזרים בצדק,
  // אבל מילים רגילות ("Thank you") לא, גם כשהן רק שתיים. (מקור לא ידוע שרובו לטיני נבדק באותו אופן.)
  const latinSrc = fScript === 'latin' || (fScript === null && (latinShare(src) || 0) >= 0.7);
  if (echo && latinSrc && tScript !== 'latin') return !nameLike(src);
  // כשאף אחת מהשפות לא לטינית, אותיות לטיניות בתרגום הן שמות ומותגים, ולא נספרות.
  // כשאחת מהן לטינית, לא סופרים רצפים לטיניים שהועתקו מהמקור (Hotel Gracery, Wi-Fi), גם כשהם צמודים
  // לתחילית בעברית ("ל-Rustaveli", "בVisa") או בשפה בלי רווחים ("Starbucks在哪里").
  const latinNeutral = tScript !== 'latin' && fScript !== 'latin';
  const copied = new Set((String(src || '').match(/\p{Script=Latin}+/gu) || []).map(w => w.toLowerCase()));
  const outRest = String(out || '').replace(/\p{Script=Latin}+/gu, w => (copied.has(w.toLowerCase()) ? ' ' : w));
  // שם לטיני שהועתק מהמקור אינו חשוד. מילה נפוצה, משפט באנגלית או מחיר שלא תורגם כן.
  if (latinNeutral && englishLike(outRest, src)) return true;
  const pool = latinNeutral ? outL.filter(c => !SCRIPT_RE.latin.test(c)) : lettersOf(outRest);
  if (pool.length >= 2) return shareIn(pool, tScript) < 0.5;
  if (!latinNeutral) return false;
  // התרגום כמעט כולו לטיני: תקין אם גם המקור לטיני (שם), חשוד אם המקור בכתב שלו (למשל תשובה באנגלית במקום גאורגית)
  // (שם או מותג קצר שנכתב בעברית, כמו "וואטסאפ" ← WhatsApp, תקין)
  // משווים בלי השמות הלטיניים שמופיעים בשני הצדדים ("הזמנתי Bolt" ← "I ordered Bolt": נשאר "I ordered", משפט באנגלית)
  const outLatin = new Set((String(out || '').match(/\p{Script=Latin}+/gu) || []).map(w => w.toLowerCase()));
  const srcRest = String(src || '').replace(/\p{Script=Latin}+/gu, w => (outLatin.has(w.toLowerCase()) ? ' ' : w));
  const srcLatin = shareIn(lettersOf(srcRest), 'latin');
  if (srcLatin !== null && srcLatin < 0.3) {
    const latin = outRest.match(/\p{Script=Latin}+/gu) || [];
    if (!latin.length) return false;
    if (latin.some(w => COMMON_WORDS.has(w.toLowerCase()))) return true;
    if (/\b(?:costs?|price|pay|paid|free|total)\b/i.test(outRest)) return true;
    return !nameLike(outRest);
  }
  return fScript === null && echo && wordCount(src) >= 3 && !nameLike(src); // טקסט ששותף וחזר כמו שהוא
}
