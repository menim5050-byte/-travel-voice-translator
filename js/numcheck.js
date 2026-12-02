// בדיקת מספרים: האם המספרים במקור מופיעים גם בתרגום. מתריעה על שגיאה במחיר, בשעה או בטלפון.
// משווה ערכים ולא רק ספרות: "1.50" מול "150" היא טעות (פי 100), אבל "1,500" מול "1.500" הוא אותו מספר.
// מתרגמת ספרות ערביות, פרסיות, תאיות והודיות לספרות רגילות.
const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩', EXT_ARABIC = '۰۱۲۳۴۵۶۷۸۹', THAI = '๐๑๒๓๔๕๖๗๘๙', DEVANAGARI = '०१२३४५६७८९';

function toAscii(s) {
  return String(s || '').replace(/[٠-٩۰-۹๐-๙०-९]/g, ch => {
    for (const set of [ARABIC_INDIC, EXT_ARABIC, THAI, DEVANAGARI]) { const i = set.indexOf(ch); if (i >= 0) return String(i); }
    return ch;
  }).replace(/[٫]/g, '.').replace(/[٬]/g, ',');
}

const trimDec = s => s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const stripLead = s => s.replace(/^0+(?=\d)/, '');

/**
 * הקריאות האפשריות של מספר כפי שנכתב. "14:30" = שעה. "1.50" = 1.5 או השעה 1:50. "1,500" = 1500 או 1.5.
 * "10.30" = 10.3 או השעה 10:30. רווח בין קבוצות של 3 ספרות = אלפים.
 */
function readings(tok) {
  const out = new Set();
  if (tok.includes(':')) {
    const parts = tok.split(':');
    if (parts.every(p => /^\d+$/.test(p))) out.add(parts.map((p, i) => (i ? p : stripLead(p))).join(':'));
    return out;
  }
  const groups = tok.split(/[.,   ]/);
  const seps = tok.match(/[.,   ]/g) || [];
  if (!seps.length) { out.add(tok); return out; }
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

/** מחזיר את המספרים בטקסט לפי הסדר: [{ raw, values:Set }]. */
export function extractTokens(text) {
  const t = toAscii(text);
  const found = t.match(/\d+(?::\d{2}(?::\d{2})?|(?:[.,   ]\d+)*)/g) || [];
  // רווח שאחריו לא שלוש ספרות הוא רווח רגיל בין שני מספרים ("חדר 12 3 לילות")
  const toks = [];
  for (const f of found) {
    if (/[   ]/.test(f) && !/^\d{1,3}(?:[   ]\d{3})+$/.test(f)) toks.push(...f.split(/[   ]/));
    else toks.push(f);
  }
  return toks.filter(Boolean).map(raw => ({ raw, values: readings(raw.replace(/[.,]$/, '')) }));
}

/** לתאימות: רשימה ממוינת של הקריאה הראשונה של כל מספר. */
export function extractNumbers(text) { return extractTokens(text).map(t => [...t.values][0]).sort(); }

/**
 * משווה מספרים במקור ובתרגום. מחזירה null אם הכול תקין או שאין מה לבדוק (אין ספרות במקור),
 * ואחרת { source, translated, missing, extra } – כל אחד רשימה של המספרים כפי שנכתבו, בסדר המקורי.
 * מספר שנכתב במילים בתרגום ייחשב חסר, ולכן זו אזהרה ולא קביעה.
 */
export function numberMismatch(source, translated) {
  const a = extractTokens(source);
  if (!a.length) return null;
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
