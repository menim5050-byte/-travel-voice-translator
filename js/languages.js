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

/**
 * true כשהתרגום כנראה לא בשפת היעד: הטקסט חזר כמו שהוא, או שהוא בכתב של שפה אחרת.
 * from יכול להיות 'auto'. שמות ומותגים בכתב לטיני (Hilton, Wi-Fi) לא נחשבים שגיאה.
 */
export function looksUntranslated(src, out, from, to) {
  // הבדיקות האוטומטיות מחזירות תרגום מדומה "MM:<המקור>", ולכן מכבות את הבדיקה הזו (חוץ מהבדיקות שלה עצמה)
  if (globalThis.__tvtSkipScriptCheck === true) return false;
  if (!Object.prototype.hasOwnProperty.call(LANGUAGES, to) || from === to) return false;
  const outL = lettersOf(out);
  if (outL.length < 2) return false; // מספרים, מחירים וסימנים בלבד
  const tScript = scriptOf(to);
  const fScript = Object.prototype.hasOwnProperty.call(LANGUAGES, from) ? scriptOf(from) : null;
  const echo = flat(src) === flat(out);
  // אותו כתב (למשל אנגלית ורומנית): אפשר לזהות רק משפט שחזר כמו שהוא. שם של מילה או שתיים חוזר בצדק.
  if (fScript === tScript) return echo && wordCount(src) >= 3;
  if (echo && fScript === 'latin') return wordCount(src) >= 3; // שם לטיני קצר חוזר בצדק, משפט שלם לא
  // כשאף אחת מהשפות לא לטינית, אותיות לטיניות בתרגום הן שמות ומותגים, ולא נספרות.
  // כשאחת מהן לטינית, לא סופרים מילים לטיניות שהועתקו מהמקור (Hotel Gracery, Wi-Fi).
  const latinNeutral = tScript !== 'latin' && fScript !== 'latin';
  const srcWords = new Set(flat(src).split(' '));
  const pool = latinNeutral ? outL.filter(c => !SCRIPT_RE.latin.test(c))
    : flat(out).split(' ').filter(w => !(srcWords.has(w) && SCRIPT_RE.latin.test(w))).flatMap(lettersOf);
  if (pool.length >= 2) return shareIn(pool, tScript) < 0.5;
  if (!latinNeutral) return false;
  // התרגום כמעט כולו לטיני: תקין אם גם המקור לטיני (שם), חשוד אם המקור בכתב שלו (למשל תשובה באנגלית במקום גאורגית)
  const srcLatin = shareIn(lettersOf(src), 'latin');
  if (srcLatin !== null && srcLatin < 0.3) return true;
  return fScript === null && echo && wordCount(src) >= 3; // טקסט ששותף וחזר כמו שהוא
}
