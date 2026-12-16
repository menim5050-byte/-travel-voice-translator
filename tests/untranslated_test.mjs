// בדיקת "האם התרגום באמת בשפת היעד" (js/languages.js): בלי זה מוצג "✓ אומת" על טקסט שלא תורגם
import { looksUntranslated as u } from '../js/languages.js';
let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}`); };
const cases = [
  ['איפה המלון', 'איפה המלון', 'he', 'ka', true, 'Hebrew returned unchanged for Georgian'],
  ['איפה המלון', 'სად არის სასტუმრო', 'he', 'ka', false, 'real Georgian'],
  ['איפה המלון', 'Где гостиница', 'he', 'ka', true, 'Russian instead of Georgian'],
  ['איפה המלון', 'Where is the hotel', 'he', 'ka', true, 'English instead of Georgian'],
  ['Hilton', 'Hilton', 'he', 'ka', false, 'Latin hotel name typed in Hebrew panel'],
  ['סיסמת ה-Wi-Fi: tbilisi2026', 'Wi-Fi პაროლი: tbilisi2026', 'he', 'ka', false, 'Latin brand inside Georgian'],
  ['המחיר 350', '350', 'he', 'ka', false, 'numbers only'],
  ['תודה רבה', 'תודה רבה', 'he', 'en', true, 'Hebrew returned unchanged for English'],
  ['תודה רבה', 'Thank you very much', 'he', 'en', false, 'real English'],
  ['Where is the station please', 'Where is the station please', 'en', 'ro', true, 'same script, whole sentence unchanged'],
  ['OK', 'OK', 'en', 'ro', false, 'same script, one word unchanged'],
  // סבב 3.12.2026: "Thank you" שחזר בלי שינוי לגאורגית הוא החמצה (לא שם), ורוסית לרומנית היא שפה אחרת
  ['Thank you', 'Thank you', 'en', 'ka', true, 'two ordinary words unchanged for Georgian (not a name)'],
  ['Thank You', 'Thank You', 'en', 'ka', true, 'courtesy words in title case are not a name'],
  ['Hello', 'Hello', 'en', 'ka', true, 'a common greeting unchanged for Georgian'],
  ['thanks', 'thanks', 'en', 'ka', true, 'one lowercase word unchanged for Georgian'],
  ['Hilton', 'Hilton', 'en', 'ka', false, 'one-word hotel name kept as is'],
  ['OK', 'OK', 'en', 'ka', false, 'OK kept as is'],
  ['Rustaveli 12', 'Rustaveli 12', 'en', 'ka', false, 'street address kept as is'],
  ['Wi-Fi', 'Wi-Fi', 'en', 'ka', false, 'brand kept as is'],
  ['Room 305', 'Room 305', 'en', 'ka', false, 'capitalized label with a number'],
  ['Thank you', 'Спасибо', 'en', 'ro', true, 'Russian instead of Romanian (same-script pair)'],
  ['Thank you', 'Mulțumesc', 'en', 'ro', false, 'real Romanian'],
  ['Where is the station', 'Где вокзал', 'en', 'de', true, 'Russian instead of German'],
  ['Thank you', 'Thank you', 'auto', 'he', true, 'shared English text unchanged for Hebrew'],
  ['Where is the station', 'Where is the station', 'auto', 'en', false, 'shared English text to English: already in the target'],
  ['Calea Victoriei 12', 'Calea Victoriei 12', 'auto', 'he', false, 'shared address kept as is'],
  ['Please take me to this address: ', 'Пожалуйста, отвезите меня по этому адресу:', 'en', 'ka', true, 'hotel template in Russian instead of Georgian'],
  ['Thank you very much', 'Thank you very much', 'en', 'ka', true, 'Latin sentence unchanged for Georgian'],
  ['ขอบคุณ', 'תודה', 'th', 'he', false, 'Thai to Hebrew'],
  ['Hello there my friend', 'Hello there my friend', 'auto', 'he', true, 'shared text unchanged'],
  ['ホテル', 'ホテル', 'ja', 'he', true, 'Japanese unchanged for Hebrew'],
  ['איפה התחנה', '駅はどこですか', 'he', 'ja', false, 'real Japanese'],
  ['איפה התחנה', '车站在哪里', 'he', 'zh', false, 'real Chinese'],
  ['Unde este gara', 'Unde este gara', 'ro', 'he', true, 'Romanian unchanged for Hebrew'],
  ['Hotel Gracery', 'Hotel Gracery ホテル', 'en', 'ja', false, 'copied name + Japanese'],
  ['Take the metro to Rustaveli', 'סע במטרו ל-Rustaveli', 'en', 'he', false, 'name glued to a Hebrew prefix'],
  ['Go to Rustaveli Avenue', 'לך ל-Rustaveli Avenue', 'en', 'he', false, 'two-word name after a prefix'],
  ['Use Bolt, not Yandex', 'תשתמש ב-Bolt, לא ב-Yandex', 'en', 'he', false, 'two brand names'],
  ['You can pay with Visa or Mastercard', 'אפשר לשלם בVisa או בMastercard', 'en', 'he', false, 'brands with no hyphen'],
  ['Check in on Booking.com or Airbnb', 'עשה צ׳ק-אין ב-Booking.com או ב-Airbnb', 'en', 'he', false, 'site names'],
  ['Where is Starbucks?', 'Starbucks在哪里？', 'en', 'zh', false, 'name inside Chinese without spaces'],
  ['Where is Starbucks?', 'スターバックスはどこですか', 'en', 'ja', false, 'Japanese'],
  ['Where is the station?', 'Where is the station?', 'en', 'he', true, 'English unchanged for Hebrew'],
  ['Hilton Garden Inn Tbilisi', 'Hilton Garden Inn Tbilisi', 'en', 'ka', false, 'hotel name kept as is'],
  ['Strada Mihai Eminescu 5', 'Strada Mihai Eminescu 5', 'ro', 'he', false, 'street address kept as is'],
  ['Calea Victoriei 12, București', 'Calea Victoriei 12, București', 'ro', 'he', false, 'address with city'],
  ['iPhone 15 Pro Max', 'iPhone 15 Pro Max', 'en', 'ka', false, 'product name'],
  ['וואטסאפ', 'WhatsApp', 'he', 'ka', false, 'Hebrew-written brand to its Latin name'],
  ['גוגל מפות', 'Google Maps', 'he', 'th', false, 'Hebrew-written app name'],
  ['מני כהן', 'Meni Cohen', 'he', 'ka', false, 'personal name transliterated'],
  ['הזמנתי Bolt', 'I ordered Bolt', 'he', 'ka', true, 'English sentence instead of Georgian'],
  ['Thank you very much for everything', 'Thank you very much for everything', 'en', 'ro', true, 'English sentence unchanged for Romanian'],
];
cases.push(
  ['תודה רבה', 'Thanks', 'he', 'ka', true, 'one English word is not Georgian'],
  ['שלום', 'Hello!', 'he', 'ka', true, 'greeting is not a brand'],
  ['המחיר כאן', 'It costs 75 GEL', 'he', 'ka', true, 'price cannot disguise an English reply'],
  ['היכן התחנה', 'გთხოვთ Where is the train station?', 'he', 'ka', true, 'a Georgian prefix cannot disguise an English sentence'],
  ['עובד עם Bolt', 'მუშაობს Bolt', 'he', 'ka', false, 'copied brand in a Georgian response'],
);
for (const [s, o, f, t, want, name] of cases) ok(name, u(s, o, f, t) === want);
// סבב 12.12.2026: תשובה באנגלית במקום שפת יעד לטינית אחרת
ok('English reply instead of Romanian is caught', u('כמה עולה הנסיעה?', 'How much is the ride?', 'he', 'ro') === true);
ok('real Romanian passes', u('כמה עולה הנסיעה?', 'Cât costă cursa?', 'he', 'ro') === false);
ok('English hotel name copied from the source does not alarm', u('I want to go to The Grand Hotel', 'Vreau să merg la The Grand Hotel', 'en', 'ro') === false);
ok('Dutch with "is" and "en" does not alarm', u('Where is the station and how much is the ticket?', 'Waar is het station en hoeveel kost het kaartje?', 'en', 'nl') === false);
console.log(`${pass}/${pass + fail} passed. FAILED: ${fail ? '[' + fail + ']' : '[]'}`); process.exit(fail ? 1 : 0);
