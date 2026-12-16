// בדיקת מספרים: האם המספרים במקור מופיעים גם בתרגום. מתריעה על שגיאה במחיר, בשעה, בטמפרטורה או בטלפון.
// משווה ערכים ולא רק ספרות: "1.50" מול "150" היא טעות (פי 100), אבל "1,500" מול "1.500" הוא אותו מספר.
// מתרגמת ספרות ערביות, פרסיות, תאיות, הודיות ורחבות (יפנית/סינית) לספרות רגילות.
// מגבלה: משווים את אוסף הערכים ולא את התפקיד של כל מספר, ולכן "חדר 12, קומה 3" שהפכו ל"חדר 3, קומה 12"
// לא יזוהו. מצד שני, שינוי סדר לגיטימי בתרגום (סדר תאריך, שעה לפני מחיר) לא מתריע.
const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩', EXT_ARABIC = '۰۱۲۳۴۵۶۷۸۹', THAI = '๐๑๒๓๔๕๖๗๘๙', DEVANAGARI = '०१२३४५६७८९', FULLWIDTH = '０１２３４５６７８９';

function toAscii(s) {
  return String(s || '').replace(/[٠-٩۰-۹๐-๙०-९０-９]/g, ch => {
    for (const set of [ARABIC_INDIC, EXT_ARABIC, THAI, DEVANAGARI, FULLWIDTH]) { const i = set.indexOf(ch); if (i >= 0) return String(i); }
    return ch;
  }).replace(/[٫．]/g, '.').replace(/[٬，]/g, ',').replace(/：/g, ':');
}

const trimDec = s => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const stripLead = s => s.replace(/^0+(?=\d)/, '');
const GROUP_SPACE = /[    ]/;

/**
 * הקריאות האפשריות של מספר כפי שנכתב. "14:30" ו-"14h30" = שעה. "1.50" = 1.5 או השעה 1:50. "1,500" = 1500 או 1.5.
 * "10.30" = 10.3 או השעה 10:30. רווח בין קבוצות של 3 ספרות = אלפים.
 */
function readings(tok) {
  const out = new Set();
  const h = /^(\d{1,2})h(\d{2})$/.exec(tok);
  if (h) { out.add(`${stripLead(h[1])}:${h[2]}`); return out; }
  if (tok.includes(':')) {
    const parts = tok.split(':');
    if (parts.every(p => /^\d+$/.test(p))) out.add(parts.map((p, i) => (i ? p : stripLead(p))).join(':'));
    return out;
  }
  const groups = tok.split(/[.,    ]/);
  const seps = tok.match(/[.,    ]/g) || [];
  if (!seps.length) { out.add(tok); return out; } // "052" נשאר כמו שהוא: אפס בתחילת מספר טלפון הוא חלק ממנו
  const allThree = groups.slice(1).every(g => g.length === 3);
  if (allThree) out.add(stripLead(groups.join(''))); // אלפים: 1,500 / 1.500 / 1 500 / 1,234,567
  const lastSep = seps[seps.length - 1];
  if (lastSep === '.' || lastSep === ',') {
    // הסימן האחרון הוא נקודה עשרונית, וכל מה שלפניו מפרידי אלפים
    const intPart = groups.slice(0, -1).join(''), dec = groups[groups.length - 1];
    const prevOk = groups.slice(1, -1).every(g => g.length === 3);
    if (prevOk) out.add(trimDec(`${stripLead(intPart) || '0'}.${dec}`));
    // שעה שנכתבה עם נקודה (14.30 בגרמנית): שעה עד 24 ודקות בשתי ספרות
    if (groups.length === 2 && dec.length === 2 && Number(intPart) <= 24 && Number(dec) < 60) out.add(`${stripLead(intPart)}:${dec}`);
  }
  if (!out.size) out.add(groups.join(''));
  return out;
}

// מינוס הוא חלק מהערך (−5° אינו 5°) רק כשהוא צמוד לספרה ולפניו אין אות או ספרה.
// כך "ל-2 לילות", "052-1234567" ו-"10-12" נשארים מקף ולא מינוס.
const NUM_RE = /(?:(?<![\p{L}\p{N}])([-−–﹣－]))?(\d+(?::\d{2}(?::\d{2})?|h\d{2}(?!\d)|(?:[.,    ]\d+)*))/gu;

/** מחזיר את המספרים בטקסט לפי הסדר: [{ raw, values:Set }]. */
export function extractTokens(text) {
  const t = toAscii(text);
  const toks = [];
  for (const m of t.matchAll(NUM_RE)) {
    const sign = m[1] ? '-' : '';
    const f = m[2];
    // רווח שאחריו לא שלוש ספרות הוא רווח רגיל בין שני מספרים ("חדר 12 3 לילות")
    if (GROUP_SPACE.test(f) && !/^\d{1,3}(?:[    ]\d{3})+$/.test(f)) f.split(/[    ]/).forEach((x, i) => toks.push((i ? '' : sign) + x));
    // תאריך עם נקודות (12.12.2026, הכתיב הרגיל בגאורגיה, רוסיה ורומניה) = שלושה מספרים, כמו 12/12/2026 בתרגום
    else if (!sign && /^\d{1,2}\.\d{1,2}\.(?:\d{2}|\d{4})$/.test(f)) f.split('.').forEach(x => toks.push(x));
    else toks.push(sign + f);
  }
  return toks.filter(x => x && x !== '-').map(raw => {
    const neg = raw.startsWith('-');
    const vals = readings((neg ? raw.slice(1) : raw).replace(/[.,]$/, ''));
    return { raw: neg ? '−' + raw.slice(1) : raw, values: neg ? new Set([...vals].map(v => '-' + v)) : vals };
  });
}

/** לתאימות: רשימה ממוינת של הקריאה הראשונה של כל מספר. */
export function extractNumbers(text) { return extractTokens(text).map(t => [...t.values][0]).sort(); }

// גם אם אין ספרות במקור, תוספת של סכום כספי טעונה בדיקה. מספר במילים יכול להיות תקין.
// קודי מטבע רק באותיות גדולות: "try" ו-"gel" באנגלית רגילה ("Try 2", "hair gel") אינם מחיר.
const MONEY_CODE = /(?<!\p{L})(?:GEL|ILS|NIS|USD|EUR|GBP|THB|AED|TRY|JPY|RUB|RON)(?!\p{L})/u;
const MONEY_WORD = /\p{Sc}|(?<!\p{L})(?:lari|ლარ(?:ი|ს|ის)?|лари|לארי|שקל(?:ים)?|ש["״]?ח|דולר(?:ים)?|אירו|יורו|euros?|dollars?|shekels?|baht|บาท)(?!\p{L})/iu;
// קוד באותיות קטנות נחשב רק מיד אחרי מספר ("50 gel", "20 usd"). "Try 2" ו-"hair gel, 2" אינם מחיר.
const MONEY_CODE_AFTER_NUMBER = /\p{Nd}\s*(?:gel|ils|nis|usd|eur|gbp|thb|aed|try|jpy|rub|ron)(?!\p{L})/iu;
const hasMoney = t => MONEY_CODE.test(t) || MONEY_WORD.test(t) || MONEY_CODE_AFTER_NUMBER.test(t);

/**
 * משווה מספרים במקור ובתרגום. מחזירה null אם אין פער או שאין מה לבדוק,
 * ואחרת { source, translated, missing, extra } – כל אחד רשימה של המספרים כפי שנכתבו, בסדר המקורי.
 * מספר שנכתב במילים בתרגום ייחשב חסר, ולכן זו אזהרה ולא קביעה.
 */
export function numberMismatch(source, translated) {
  const a = extractTokens(source);
  if (!a.length && !hasMoney(translated)) return null;
  const b = extractTokens(translated);
  const used = new Array(b.length).fill(false);
  const missing = [];
  // קודם מספרים עם קריאה אחת בלבד, כדי שמספר דו-משמעי לא "יגנוב" התאמה
  const order = a.map((t, i) => i).sort((x, y) => a[x].values.size - a[y].values.size);
  const matched = new Array(a.length).fill(false);
  for (const i of order) {
    const j = b.findIndex((t, k) => !used[k] && [...a[i].values].some(v => t.values.has(v)));
    if (j >= 0) { used[j] = true; matched[i] = true; }
  }
  a.forEach((t, i) => { if (!matched[i]) missing.push(t.raw); });
  const extra = b.filter((t, k) => !used[k]).map(t => t.raw);
  if (!missing.length && !extra.length) return null;
  return { source: a.map(t => t.raw), translated: b.map(t => t.raw), missing, extra };
}
