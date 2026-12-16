import { extractNumbers, numberMismatch } from '../js/numcheck.js';
let pass = 0, fail = 0;
const ok = (n, c, e = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n} ${c ? '' : e}`); };
ok('same number', numberMismatch('זה עולה 350 באט', 'This costs 350 baht') === null);
ok('thousands separators equal', numberMismatch('1,500 baht', '1.500 baht') === null && numberMismatch('1,500', '1 500') === null);
ok('changed price flagged', !!numberMismatch('זה עולה 350', 'It costs 530'));
ok('missing number flagged', !!numberMismatch('מגיע בשעה 14:30', 'Arrives in the afternoon'));
ok('no digits in source -> nothing to check', numberMismatch('שלום, מה שלומך', 'Hello 5') === null);
ok('thai digits normalized', numberMismatch('ราคา ๓๕๐ บาท', 'price 350 baht') === null);
ok('arabic-indic digits normalized', numberMismatch('السعر ٣٥٠', 'price 350') === null);
ok('order does not matter', numberMismatch('חדר 12 ו-45 לילות', 'Room 12 and 45 nights') === null && numberMismatch('12 and 45', '45 and 12') === null);
ok('time as two numbers', numberMismatch('בשעה 14:30', 'at 14:30') === null && !!numberMismatch('בשעה 14:30', 'at 13:30'));
ok('phone number', numberMismatch('התקשר 052-1234567', 'Call 052-1234567') === null);
ok('extra number in translation flagged', !!numberMismatch('חדר אחד 2', 'one room 2 and 3'));
ok('decimal point lost is flagged (1.50 -> 150)', !!numberMismatch('המחיר 1.50 יורו', 'The price is 150 euros'));
ok('decimal comma lost is flagged (2,5 -> 25)', !!numberMismatch('2,5 ק"מ', '25 km'));
ok('decimal point vs comma is the same value', numberMismatch('1.50 יורו', '1,50 euro') === null && numberMismatch('2.5 ק"מ', '2,5 km') === null);
ok('trailing zero does not matter', numberMismatch('1.50', '1.5') === null);
ok('German time 10.30 equals 10:30', numberMismatch('בשעה 10:30', 'um 10.30 Uhr') === null);
ok('14:00 kept whole and reported as written', (m => m && m.missing.join(',') === '2' && m.source.join(',') === '350,2,14:00')(numberMismatch('350 ₾ ל-2 לילות, check-in ב-14:00', '350 ₾ per night, check-in at 14:00')));
ok('missing listed in original order', (m => m && m.missing.join(',') === '12,3')(numberMismatch('חדר 12 קומה 3', 'Room on the top floor')));
ok('room 12 floor 3 swapped is still the same numbers', numberMismatch('חדר 12 קומה 3', 'Room 3, floor 12') === null);
ok('1,500 baht equals 1500', numberMismatch('1,500 באט', '1500 baht') === null);
ok('Arabic decimal separator', numberMismatch('2.5 كم', '٢٫٥ كم') === null);
// סבב 3.12.2026
ok('50 lari -> 15 is flagged', (m => m && m.source.join() === '50' && m.translated.join() === '15')(numberMismatch('זה עולה 50 לארי', 'ეს ღირს 15 ლარი')));
ok('minus lost: −5° -> 5° is flagged', !!numberMismatch('בחוץ ‎−5°', 'გარეთ 5°'));
ok('minus kept: −5° equals -5° (different minus signs)', numberMismatch('בחוץ −5°', 'outside -5°C') === null);
ok('hyphen after a Hebrew prefix is not a minus (ל-2 לילות)', numberMismatch('ל-2 לילות', 'for 2 nights') === null);
ok('phone and ranges keep their hyphens as separators', numberMismatch('052-1234567, 10-12', '052-1234567, 10-12') === null);
ok('time 14:30 equals 14.30 and 14h30', numberMismatch('בשעה 14:30', 'à 14h30') === null && numberMismatch('בשעה 14:30', 'um 14.30 Uhr') === null);
ok('time 09:05 equals 9:05', numberMismatch('בשעה 09:05', 'at 9:05') === null);
ok('time changed is flagged (14:30 -> 4:30)', !!numberMismatch('בשעה 14:30', 'at 4:30'));
ok('full-width digits (Japanese) normalized', numberMismatch('בשעה 14:30, 50 לארי', '１４：３０、５０ラリ') === null);
ok('Devanagari and Persian digits normalized', numberMismatch('50', '५०') === null && numberMismatch('50', '۵۰') === null);
ok('thousands with a non-breaking / narrow space', numberMismatch('1,500', '1 500') === null && numberMismatch('1.500', '1 500') === null);
ok('phone prefix 052 -> 52 is flagged', !!numberMismatch('התקשר 052-1234567', 'Call 52-1234567'));
ok('1,500 -> 15,00 is flagged', !!numberMismatch('1,500 לארי', '15,00 ლარი'));
// מגבלה ידועה: הבדיקה משווה את אוסף הערכים ולא את התפקיד שלהם. חדר 12 וקומה 3 שהתחלפו לא מזוהים (ראו README),
// ושינוי סדר לגיטימי בתרגום לא מתריע.
ok('known limit: room 12 / floor 3 swapped is NOT detected (values compared, not roles)', numberMismatch('חדר 12 קומה 3', 'ოთახი 3, სართული 12') === null);
ok('legit reordering (date order in another language) does not alarm', numberMismatch('ב-3 בדצמבר בשעה 14:30', 'December 3 at 14:30') === null);
// סבב 12.12.2026: תאריך עם נקודות מול תאריך עם לוכסנים
ok('dotted date equals slashed date', numberMismatch('הטיסה ב-12.12.2026', 'Flight on 12/12/2026') === null);
ok('dotted date with a changed day still alarms', numberMismatch('ב-12.12.2026', 'on 13/12/2026') !== null);
ok('thousands with dots still one number', numberMismatch('מחיר 1.234.567', 'price 1,234,567') === null);
for (const price of ['ეს ღირს 50 ლარი', '50 ₾', '₾ ５０', 'USD 50', '50 GEL', 'זה עולה 50 שקלים', '50 לארי', '50 ლარს']) {
  const m = numberMismatch('זה לא עולה כסף', price);
  ok('new money without source digits: ' + price, m && !m.source.length && m.extra[0] === '50');
}
ok('spelled amount still requires review', !!numberMismatch('חמישים לארי', '50 GEL'));
ok('no numbers or no new amount', numberMismatch('זה בחינם', 'უფასოა') === null);
// סקירה 16.12.2026: מילים באנגלית שהן גם קוד מטבע באותיות קטנות אינן מחיר
for (const [src, out] of [['תנסה שתיים מאלה', 'Try 2 of these'], ['ג׳ל לשיער, שתי שפופרות', 'hair gel, 2 tubes'], ['ניסיתי שלוש פעמים', 'I will try 3 times']]) {
  ok('ordinary English word is not a currency: ' + out, numberMismatch(src, out) === null);
}
ok('currency code in capitals still counts: 2 TRY', !!numberMismatch('זה לא עולה כסף', 'It costs 2 TRY'));
ok('shekels spelled in English count as money', !!numberMismatch('עשרים שקל', '20 shekels'));
for (const out of ['50 gel', '50 nis', '20 usd', '50gel']) ok('lowercase code right after an amount counts: ' + out, !!numberMismatch('חמישים לארי', out));
console.log(`${pass}/${pass + fail} passed. FAILED: ${fail ? '[' + fail + ']' : '[]'}`); process.exit(fail ? 1 : 0);
