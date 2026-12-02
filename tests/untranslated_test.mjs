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
  ['Thank you', 'Thank you', 'en', 'ka', false, 'two Latin words unchanged (name-like)'],
  ['Thank you very much', 'Thank you very much', 'en', 'ka', true, 'Latin sentence unchanged for Georgian'],
  ['ขอบคุณ', 'תודה', 'th', 'he', false, 'Thai to Hebrew'],
  ['Hello there my friend', 'Hello there my friend', 'auto', 'he', true, 'shared text unchanged'],
  ['ホテル', 'ホテル', 'ja', 'he', true, 'Japanese unchanged for Hebrew'],
  ['איפה התחנה', '駅はどこですか', 'he', 'ja', false, 'real Japanese'],
  ['איפה התחנה', '车站在哪里', 'he', 'zh', false, 'real Chinese'],
  ['Unde este gara', 'Unde este gara', 'ro', 'he', true, 'Romanian unchanged for Hebrew'],
  ['Hotel Gracery', 'Hotel Gracery ホテル', 'en', 'ja', false, 'copied name + Japanese'],
];
for (const [s, o, f, t, want, name] of cases) ok(name, u(s, o, f, t) === want);
console.log(`${pass}/${pass + fail} passed. FAILED: ${fail ? '[' + fail + ']' : '[]'}`); process.exit(fail ? 1 : 0);
