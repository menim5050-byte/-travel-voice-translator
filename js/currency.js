// המרת מחירים לשקלים. שערים יומיים מ-ExchangeRate-API (גישה פתוחה, בלי מפתח, דורש קרדיט),
// וגיבוי מ-Frankfurter (שערי הבנק האירופי). השערים נשמרים בטלפון ל-12 שעות, ובלי רשת משתמשים באחרונים.
const KEY = 'tvt_fx';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

// הקרדיט והתאריך מוצגים לפי הספק שממנו הגיע השער בפועל
export const RATE_PROVIDERS = {
  er: { label: 'ExchangeRate-API', url: 'https://www.exchangerate-api.com' },
  ecb: { label: 'Frankfurter (הבנק המרכזי האירופי)', url: 'https://www.frankfurter.app' }
};
export const RATES_CREDIT = RATE_PROVIDERS.er; // לתאימות
const DAY = 24 * 60 * 60 * 1000;

/**
 * פרטי השער להצגה: { provider, asOf (Date או null), stale, reason }.
 * asOf = התאריך שהספק מסר (ולא שעת ההורדה). stale = השער מלפני יותר מ-4 ימים לפי הספק,
 * או שלא הצלחנו לרענן אותו יותר מיממה (בלי חיבור). 4 ימים: שערי ה-ECB לא מתעדכנים בסופי שבוע ובחגים.
 */
// מטמון ישן מהגיבוי עלול לכלול מטבעות מספקים שונים ללא שיוך. אין להסיק מהם מקור או תאריך.
function quoteMeta(table, currency) {
  if (!currency) return table;
  if (table.byCurrency) return table.byCurrency[currency] || {};
  return table.source === 'er' ? table : {};
}

export function rateInfo(table, now = Date.now(), currency) {
  if (!table || (currency && !validRate(table.rates?.[currency]))) return null;
  const meta = quoteMeta(table, currency);
  const provider = Object.hasOwn(RATE_PROVIDERS, meta.source) ? RATE_PROVIDERS[meta.source] : null;
  const date = meta.updated && new Date(/^\d{4}-\d{2}-\d{2}$/.test(meta.updated) ? meta.updated + 'T12:00:00Z' : meta.updated);
  const asOf = date && !isNaN(date) ? date : null;
  const oldProvider = asOf && now - asOf.getTime() > 4 * DAY;
  const notRefreshed = now - meta.ts > DAY;
  const reason = !asOf || !provider || !Number.isFinite(meta.ts) ? 'unknown' :
    notRefreshed ? 'offline' : oldProvider ? 'old' : '';
  return { provider, asOf, stale: !!reason, reason };
}

const validRate = n => Number.isFinite(n) && n > 0;
function snapshot(cached, incoming, updated, source) {
  const ts = Date.now();
  const rates = {}, byCurrency = {};
  for (const [code, value] of Object.entries(cached?.rates || {})) {
    if (!/^[A-Z]{3}$/.test(code) || !validRate(value)) continue;
    rates[code] = value;
    const prev = quoteMeta(cached, code);
    byCurrency[code] = { ts: prev.ts, updated: prev.updated, source: prev.source };
  }
  const entries = Object.entries(incoming).filter(([code, n]) => /^[A-Z]{3}$/.test(code) && validRate(n));
  if (!entries.some(([code]) => code !== 'ILS')) return null;
  for (const [code, value] of entries) {
    rates[code] = value;
    byCurrency[code] = { ts, updated, source };
  }
  rates.ILS = 1;
  // מועד הניסיון הבא נפרד מזמן ההורדה האמיתי של כל שער.
  const retryAt = ts + (source === 'ecb' ? 60 * 60 * 1000 : MAX_AGE_MS);
  const out = { rates, byCurrency, ts, retryAt, updated, source };
  save(out);
  return out;
}

function load() { try { const d = JSON.parse(localStorage.getItem(KEY) || 'null'); return d && d.rates && d.ts ? d : null; } catch { return null; } }
function save(d) { try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* ignore */ } }

async function fetchJson(url, ms = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { const r = await fetch(url, { signal: ctrl.signal, referrerPolicy: 'no-referrer' }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}

/** מחזיר { rates (כמה יחידות מכל מטבע שווה שקל אחד), ts, source } או null. */
export async function getRates() {
  const cached = load();
  if (cached && Date.now() < (cached.retryAt ?? cached.ts + MAX_AGE_MS) &&
      (cached.byCurrency || cached.source === 'er')) return cached;
  try {
    const d = await fetchJson('https://open.er-api.com/v6/latest/ILS');
    if (d?.result === 'success' && d.rates) {
      const table = snapshot(cached, d.rates, d.time_last_update_utc || '', 'er');
      if (table) return table;
    }
  } catch { /* גיבוי */ }
  try {
    const d = await fetchJson('https://api.frankfurter.app/latest?from=ILS');
    // הגיבוי (שערי הבנק האירופי) לא כולל כמה מטבעות, למשל לארי גאורגי: משאירים אותם מהשערים הקודמים.
    if (d?.rates) {
      const table = snapshot(cached, d.rates, d.date || '', 'ecb');
      if (table) return table;
    }
  } catch { /* בלי רשת */ }
  return cached; // שערים ישנים עדיפים על כלום
}

// סמלים ומילים נפוצים למטבעות. ¥ תלוי בשפה (יפן או סין).
const SYMBOLS = {
  '฿': 'THB', 'บาท': 'THB', 'baht': 'THB', 'thb': 'THB',
  'lei': 'RON', 'leu': 'RON', 'ron': 'RON',
  '€': 'EUR', 'eur': 'EUR', 'euro': 'EUR', 'euros': 'EUR',
  '$': 'USD', 'us$': 'USD', 'usd': 'USD',
  '£': 'GBP', 'gbp': 'GBP', '₪': 'ILS', 'nis': 'ILS', 'ils': 'ILS', 'ש"ח': 'ILS', 'שח': 'ILS',
  'aed': 'AED', 'د.إ': 'AED', 'dh': 'AED', 'dhs': 'AED', '₺': 'TRY', 'tl': 'TRY', 'try': 'TRY',
  '₽': 'RUB', 'руб': 'RUB', 'р': 'RUB', 'rub': 'RUB', '₩': 'KRW', 'krw': 'KRW', '₫': 'VND', 'vnd': 'VND', 'đ': 'VND',
  '₹': 'INR', 'rs': 'INR', 'inr': 'INR', 'kč': 'CZK', 'czk': 'CZK', 'zł': 'PLN', 'pln': 'PLN', 'ft': 'HUF', 'huf': 'HUF',
  '₾': 'GEL', 'gel': 'GEL', 'lari': 'GEL', 'ლარი': 'GEL', 'ლ': 'GEL', 'лари': 'GEL',
  'jd': 'JOD', 'jod': 'JOD', 'egp': 'EGP', 'e£': 'EGP', 'ج.م': 'EGP', '£e': 'EGP'
};

export function normalizeCurrency(cur, langKey) {
  const c = String(cur || '').trim();
  if (/^[A-Z]{3}$/.test(c)) return c;
  const low = c.toLowerCase().replace(/\.$/, '');
  if (low === '¥' || low === '円' || low === '元') return langKey === 'zh' || low === '元' ? 'CNY' : 'JPY';
  return SYMBOLS[low] || SYMBOLS[c] || null;
}

/** מחשב כמה שקלים. מחזיר מספר או null. */
export function toILS(amount, currency, rates) {
  if (!rates || !currency || !Number.isFinite(amount)) return null;
  if (currency === 'ILS') return amount;
  const r = rates[currency];
  return validRate(r) ? amount / r : null;
}

export const formatILS = n => (n >= 100 ? Math.round(n).toLocaleString('he-IL') : n.toLocaleString('he-IL', { maximumFractionDigits: n < 10 ? 2 : 1 }));
