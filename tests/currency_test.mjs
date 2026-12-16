// בדיקות יחידה להמרת מחירים (js/currency.js): הספק והתאריך שמוצגים הם של השער שהגיע בפועל,
// שער ישן מסומן, ושער חסר לא מומצא. הרצה: node tests/currency_test.mjs
globalThis.localStorage = { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } };
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name} ${cond ? '' : extra}`); };
const res = (status, body) => ({ ok: status === 200, status, json: async () => body });
const F = { er: 'ok', ecb: 'ok', calls: [] };
globalThis.fetch = async url => {
  const u = String(url); F.calls.push(u);
  if (u.includes('open.er-api.com')) return F.er === 'ok' ? res(200, { result: 'success', time_last_update_utc: 'Tue, 01 Dec 2026 00:02:31 +0000', rates: { ILS: 1, GEL: 0.74, EUR: 0.25 } }) : res(500, {});
  if (u.includes('frankfurter')) return F.ecb === 'ok' ? res(200, { amount: 1, base: 'ILS', date: '2026-12-01', rates: { EUR: 0.25, USD: 0.27 } }) : res(500, {});
  return res(404, {});
};
const C = await import('../js/currency.js');
const NOW = Date.parse('2026-12-02T10:00:00Z');

// 1. GEL תקין מ-ExchangeRate-API
{
  const r = await C.getRates();
  const info = C.rateInfo(r, NOW);
  ok('GEL rate from ExchangeRate-API: provider and its own date', r.source === 'er' && info.provider.label === 'ExchangeRate-API' && info.asOf.toISOString().startsWith('2026-12-01') && !info.stale, JSON.stringify(info));
  const ils = C.toILS(50, 'GEL', r.rates);
  ok('50 GEL -> about 67.6 ILS', Math.abs(ils - 50 / 0.74) < 1e-9, String(ils));
  ok('lari symbol and word map to GEL', C.normalizeCurrency('₾') === 'GEL' && C.normalizeCurrency('lari') === 'GEL' && C.normalizeCurrency('ლარი') === 'GEL');
}
// 2. ExchangeRate-API נפל: השער מ-Frankfurter, והקרדיט שלו (לא של ExchangeRate-API)
{
  localStorage.removeItem('tvt_fx'); F.er = 'fail';
  const r = await C.getRates();
  const info = C.rateInfo(r, NOW);
  ok('fallback to Frankfurter: its own credit and date are shown', r.source === 'ecb' && /Frankfurter/.test(info.provider.label) && !/ExchangeRate/.test(info.provider.label) && info.asOf.toISOString().startsWith('2026-12-01'), JSON.stringify(info));
  // 3. שער חסר: Frankfurter (ECB) לא מפרסם GEL
  ok('missing rate (GEL not in ECB list) -> null, nothing invented', C.toILS(50, 'GEL', r.rates) === null);
}
// 4. מטמון ישן בלי רשת: מחזירים את האחרון, ומסומן כישן
{
  F.er = 'fail'; F.ecb = 'fail';
  localStorage.setItem('tvt_fx', JSON.stringify({ rates: { ILS: 1, GEL: 0.74 }, ts: NOW - 3 * 86400e3, updated: 'Sat, 28 Nov 2026 00:02:31 +0000', source: 'er' }));
  const r = await C.getRates();
  const info = C.rateInfo(r, NOW);
  ok('stale cache without network: last rates used and marked stale', r && r.rates.GEL === 0.74 && info.stale === true && info.reason === 'offline', JSON.stringify(info));
}
// 5. שער ECB של יום שישי ביום ראשון אינו "ישן"; שער בן שבוע כן
{
  const fri = { rates: { EUR: 0.25 }, ts: Date.parse('2026-12-06T09:00:00Z'), updated: '2026-12-04', source: 'ecb' };
  ok('Friday ECB rate on Sunday is not stale', C.rateInfo(fri, Date.parse('2026-12-06T10:00:00Z')).stale === false);
  ok('week-old provider date is stale', C.rateInfo({ ...fri, ts: Date.parse('2026-12-11T09:00:00Z') }, Date.parse('2026-12-11T10:00:00Z')).stale === true);
}
// A partial refresh must not re-date a retained quote, even after a reload or another fallback.
{
  const realClock = Date.now;
  let now = NOW;
  Date.now = () => now;
  try {
    F.er = 'fail'; F.ecb = 'ok';
    const original = { rates: { ILS: 1, GEL: 0.74, EUR: 0.28 }, ts: now - 9 * 86400e3, updated: '2026-11-23', source: 'er' };
    localStorage.setItem('tvt_fx', JSON.stringify(original));
    const rates = await C.getRates();
    const gel = C.rateInfo(rates, now, 'GEL'), eur = C.rateInfo(rates, now, 'EUR');
    ok('GEL retains original source, date and warning', gel.provider?.label === 'ExchangeRate-API' && gel.asOf?.toISOString().startsWith('2026-11-23') && gel.stale);
    ok('EUR has its own fresh backup quote', rates.rates.EUR === 0.25 && eur.provider?.label.includes('Frankfurter') && !eur.stale);
    const calls = F.calls.length;
    const reload = await C.getRates();
    ok('reloading does not change source or trigger another call', C.rateInfo(reload, now, 'GEL').provider?.label === 'ExchangeRate-API' && F.calls.length === calls);
    now += 61 * 60 * 1000;
    const second = await C.getRates();
    ok('another fallback still retains the original date', C.rateInfo(second, now, 'GEL').asOf?.toISOString().startsWith('2026-11-23') && F.calls.length === calls + 2);
    ok('quote that is absent has no metadata', C.rateInfo(second, now, 'BGN') === null);
    const unknown = C.rateInfo({ ...original, ts: now, source: 'ecb' }, now, 'GEL');
    ok('old mixed cache is unverified', unknown.stale && !unknown.provider && !unknown.asOf);
    ok('undated quote is unverified', C.rateInfo({ ...original, ts: now, updated: '' }, now, 'GEL').stale);
    ok('invalid rate ignored', C.toILS(15, 'GEL', {GEL: -1}) === null);
  } finally { Date.now = realClock; }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
