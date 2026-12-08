"""בדיקות לחלון "כתוב ותרגם" (8.12.2026).
Needs a server: python3 -m http.server 8766 (from the repo root), then: python3 tests/e2e_write.py
"""
import os
import json, sys, urllib.parse
from playwright.sync_api import sync_playwright
CHROME = os.environ.get('TVT_CHROME', '/usr/bin/google-chrome')

URL = 'http://localhost:8766/index.html'
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('PASS' if cond else 'FAIL'), name, extra)

# הקראה מדומה, ו-visualViewport מדומה כדי לבדוק מה קורה כשהמקלדת נפתחת
MOCK = r"""
(() => {
  window.__tvtSkipScriptCheck = true; // התרגום המדומה הוא "MM:<המקור>"
  window.__spoken = [];
  window.__voices = [{lang:'he-IL'},{lang:'en-US'},{lang:'ro-RO'},{lang:'th-TH'}];
  const synth = { speaking:false, pending:false, getVoices(){ return window.__voices; },
    speak(u){ window.__spoken.push({text:u.text, lang:u.lang}); setTimeout(()=>{u.onstart&&u.onstart(); u.onend&&u.onend();}, 20); },
    cancel(){}, pause(){}, resume(){}, addEventListener(){} };
  Object.defineProperty(window, 'speechSynthesis', {value: synth, configurable: true});
  window.SpeechSynthesisUtterance = function(t){ this.text = t; };
  let kb = null; // גובה המסך שנשאר מעל המקלדת, או null כשהמקלדת סגורה
  const fullH = () => document.documentElement.clientHeight;
  // כמו בחלק מהדפדפנים באנדרואיד: גם innerHeight מתכווץ כשהמקלדת פתוחה
  Object.defineProperty(window, 'innerHeight', { get: () => (kb == null ? fullH() : kb), configurable: true });
  const vv = new EventTarget();
  Object.defineProperties(vv, {
    height: { get: () => (kb == null ? fullH() : kb) }, width: { get: () => document.documentElement.clientWidth },
    offsetTop: { value: 0 }, offsetLeft: { value: 0 }, scale: { value: 1 } });
  Object.defineProperty(window, 'visualViewport', {value: vv, configurable: true});
  window.__keyboard = h => { kb = h; vv.dispatchEvent(new Event('resize')); };
})();
"""
CORS = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
mode = {'mm': 'ok'}
mm_calls, held = [], []

def mm(route):
    u = route.request.url
    q = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
    text, pair = q['q'][0], q['langpair'][0]
    mm_calls.append((text, pair))
    m = mode['mm']
    if m == 'hold': held.append((route, text)); return
    if m == 'fail': route.abort(); return
    out = m[6:] if m.startswith('fixed:') else 'MM:' + text
    route.fulfill(status=200, headers=CORS, body=json.dumps({'responseData': {'translatedText': out}, 'responseStatus': 200}))
def release_held():
    while held:
        r, q = held.pop(0)
        try: r.fulfill(status=200, headers=CORS, body=json.dumps({'responseData': {'translatedText': 'MM:' + q}, 'responseStatus': 200}))
        except Exception: pass

def new_page(b, width=390, height=844):
    ctx = b.new_context(viewport={'width': width, 'height': height}, is_mobile=True, has_touch=True, service_workers='block')
    ctx.add_init_script("localStorage.setItem('tvt_groq_translate','false');" + MOCK)
    page = ctx.new_page()
    errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.route('https://api.mymemory.translated.net/**', mm)
    page.route('https://clients5.google.com/**', lambda r: r.abort())
    for h in ['https://lingva.ml/**', 'https://lingva.lunar.icu/**', 'https://translate.plausibility.cloud/**']:
        page.route(h, lambda r: r.abort())
    page.goto(URL); page.wait_for_load_state('networkidle')
    return ctx, page, errs

def reset():
    mode['mm'] = 'ok'; release_held(); mm_calls.clear()

OUT = "document.getElementById('writeOutput').textContent"
write_entries = lambda page: page.evaluate("JSON.parse(localStorage.getItem('tvt_history')||'[]').filter(h => h.source === 'write')")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, headless=True, args=['--no-sandbox'])
    ctx, page, errs = new_page(b)

    # 1. פתיחה: כרטיס במסך הראשי, חלון מלא, השפות של דובר א׳ ודובר ב׳, והסמן בתיבת הכתיבה
    ok('entry card visible on main screen', page.is_visible('#writeSection') and '✍️' in page.inner_text('#writeOpenBtn'))
    page.click('#writeOpenBtn')
    ok('window opens', page.is_visible('#writeModal'))
    ok('defaults follow speakers A/B (he -> en)', page.input_value('#writeFrom') == 'he' and page.input_value('#writeTo') == 'en')
    ok('cursor is in the text box', page.evaluate("document.activeElement.id") == 'writeInput')
    ok('target label names the language', 'אנגלית' in page.inner_text('#writeTargetTag'))

    # 2. תרגום חי תוך כדי כתיבה, עם המתנה קצרה ולא בקשה על כל אות
    reset()
    page.type('#writeInput', 'שלום, מה שלומך', delay=40)
    page.wait_for_function(f"{OUT} === 'MM:שלום, מה שלומך'", timeout=5000)
    ok('live translation appears while typing (no button)', True)
    ok('debounce: one request for a quickly typed sentence', len(mm_calls) == 1, str(mm_calls))
    ok('request goes he -> en', mm_calls and mm_calls[0][1] == 'he|en', str(mm_calls))
    ok('output direction follows the target language', page.get_attribute('#writeOutput', 'dir') == 'ltr')

    # 3. ממשיכים לכתוב: התרגום הישן מעומעם עד שהחדש מגיע
    reset(); mode['mm'] = 'hold'
    page.type('#writeInput', ' היום', delay=20)
    ok('old translation dimmed while the new one is pending', 'write-stale' in page.get_attribute('#writeOutput', 'class'))
    page.wait_for_timeout(1200); release_held()
    page.wait_for_function(f"{OUT} === 'MM:שלום, מה שלומך היום'", timeout=5000)
    ok('updated translation replaces it, not dimmed', 'write-stale' not in page.get_attribute('#writeOutput', 'class'))

    # 4. השמעה בשפת היעד, ושמירה בהיסטוריה
    page.evaluate('window.__spoken=[]')
    page.click('#writeSpeakBtn'); page.wait_for_timeout(300)
    sp = page.evaluate('window.__spoken')
    ok('speak reads the translation', any(s['text'] == 'MM:שלום, מה שלומך היום' for s in sp), str(sp))
    we = write_entries(page)
    ok('saved in history as a write entry', len(we) == 1 and we[0]['originalText'] == 'שלום, מה שלומך היום' and we[0]['targetLang'] == 'en', str(we))

    # 5. ממשיכים את אותו טקסט: אותה רשומה מתעדכנת, בלי חצאי משפטים
    reset()
    page.type('#writeInput', ' בבוקר', delay=20)
    page.wait_for_function(f"{OUT} === 'MM:שלום, מה שלומך היום בבוקר'", timeout=5000)
    page.click('#writeCopyBtn'); page.wait_for_timeout(200)
    we = write_entries(page)
    ok('continuing the same text updates the same history entry', len(we) == 1 and we[0]['originalText'].endswith('בבוקר'), str([w['originalText'] for w in we]))
    ok('history card labelled "כתיבה"', '✍️ כתיבה' in page.inner_text('#historyList'))

    # 6. בחירת שפה אחרת מתרגמת מחדש מיד
    reset()
    page.select_option('#writeTo', 'ro')
    page.wait_for_function(f"{OUT}.startsWith('MM:')", timeout=5000)
    page.wait_for_timeout(200)
    ok('changing the target re-translates (he -> ro)', any(c[1] == 'he|ro' for c in mm_calls), str(mm_calls))
    ok('target label updates', 'רומנית' in page.inner_text('#writeTargetTag'))

    # 7. "נקה" ואחריו טקסט חדש: רשומה חדשה
    page.click('#writeClearBtn')
    ok('clear empties box and output', page.input_value('#writeInput') == '' and 'יופיע כאן' in page.inner_text('#writeOutput'))
    reset()
    page.type('#writeInput', 'איפה התחנה', delay=20)
    page.wait_for_function(f"{OUT} === 'MM:איפה התחנה'", timeout=5000)
    page.click('#writeCloseBtn')
    ok('close hides the window', not page.is_visible('#writeModal'))
    we = write_entries(page)
    ok('after clear, the new text is a new history entry (saved on close)', len(we) == 3 and we[0]['originalText'] == 'איפה התחנה', str([w['originalText'] for w in we]))

    # 8. פתיחה מחדש: הטקסט והשפות שבחרתי נשארים
    page.click('#writeOpenBtn')
    ok('reopen keeps text and chosen languages', page.input_value('#writeInput') == 'איפה התחנה' and page.input_value('#writeTo') == 'ro')

    # 9. החלפת כיוון: התרגום עובר לחלון הכתיבה
    reset()
    page.click('#writeSwapBtn')
    ok('swap flips languages', page.input_value('#writeFrom') == 'ro' and page.input_value('#writeTo') == 'he')
    ok('swap moves the translation into the text box', page.input_value('#writeInput') == 'MM:איפה התחנה')
    page.wait_for_function(f"{OUT} === 'MM:MM:איפה התחנה'", timeout=5000)
    ok('swapped text translated back (ro -> he)', any(c[1] == 'ro|he' for c in mm_calls), str(mm_calls))
    ok('Hebrew output is right-to-left', page.get_attribute('#writeOutput', 'dir') == 'rtl')

    # 10. זיהוי אוטומטי, ואותה שפה בשני הצדדים
    reset()
    page.select_option('#writeFrom', 'auto'); page.select_option('#writeTo', 'en')
    page.fill('#writeInput', 'Bună ziua')
    page.wait_for_function(f"{OUT} === 'MM:Bună ziua'", timeout=5000)
    ok('auto-detect source works', any(c[1].startswith('Autodetect|') for c in mm_calls), str(mm_calls))
    page.select_option('#writeFrom', 'en'); page.wait_for_timeout(300)
    ok('same language on both sides -> clear message, no request',
       'זהות' in page.inner_text('#writeStatus') and 'יופיע כאן' in page.inner_text('#writeOutput'))

    # 11. כשל: הודעה וכפתור "נסה שוב"
    reset(); mode['mm'] = 'fail'
    page.select_option('#writeFrom', 'he'); page.fill('#writeInput', 'משפט שייכשל')
    page.wait_for_function("!document.getElementById('writeRetryBtn').classList.contains('hidden')", timeout=15000)
    ok('failure -> error message and retry button', page.inner_text('#writeStatus') != '' and 'יופיע כאן' in page.inner_text('#writeOutput'))
    mode['mm'] = 'ok'
    page.click('#writeRetryBtn')
    page.wait_for_function(f"{OUT} === 'MM:משפט שייכשל'", timeout=5000)
    ok('retry translates', page.is_hidden('#writeRetryBtn'))

    # 12. מספר שהשתנה בתרגום: אזהרה, וההשמעה נעצרת
    reset(); mode['mm'] = 'fixed:The train leaves at 11'
    page.fill('#writeInput', 'הרכבת יוצאת ב-10')
    page.wait_for_function(f"{OUT} === 'The train leaves at 11'", timeout=5000)
    ok('number mismatch: warning line inside the window, right away', page.is_visible('#writeNums') and '10' in page.inner_text('#writeNums') and '11' in page.inner_text('#writeNums'))
    page.click('#writeCopyBtn'); page.wait_for_timeout(150)
    ok('number mismatch: copy also warns', 'בדוק מספרים' in page.inner_text('#statusBannerText'))
    page.click('#dismissBannerBtn')
    page.evaluate('window.__spoken=[]'); page.click('#writeSpeakBtn'); page.wait_for_timeout(300)
    ok('number mismatch: speak waits for confirmation', not page.evaluate('window.__spoken') and page.is_visible('#bannerActionBtn'))
    page.click('#dismissBannerBtn')

    # 13. "הגדל" מעל החלון, וכפתור "חזור" סוגר קודם את ההגדלה ואחר כך את החלון
    reset()
    page.fill('#writeInput', 'תודה על העזרה היום')
    page.wait_for_function(f"{OUT} === 'MM:תודה על העזרה היום'", timeout=5000)
    page.click('#writeBigBtn')
    ok('enlarge shows the translation', page.is_visible('#bigTextModal') and page.inner_text('#bigTextContent') == 'MM:תודה על העזרה היום')
    page.go_back(); page.wait_for_timeout(300)
    ok('back closes enlarge first, window stays', not page.is_visible('#bigTextModal') and page.is_visible('#writeModal'))
    page.go_back(); page.wait_for_timeout(300)
    ok('back closes the window', not page.is_visible('#writeModal'))
    page.click('#writeOpenBtn'); page.keyboard.press('Escape'); page.wait_for_timeout(200)
    ok('Escape closes the window', not page.is_visible('#writeModal'))

    # 14. סגירה לפני שהתרגום הגיע: נשמר בכל זאת
    reset(); mode['mm'] = 'hold'
    page.click('#writeOpenBtn'); page.click('#writeClearBtn')
    page.fill('#writeInput', 'סוגרים לפני שהגיע'); page.wait_for_timeout(1300)
    page.click('#writeCloseBtn'); release_held(); page.wait_for_timeout(400)
    we = write_entries(page)
    ok('closed before the reply arrived: still saved to history', we and we[0]['originalText'] == 'סוגרים לפני שהגיע', str([w['originalText'] for w in we]))

    # 15. מקלדת פתוחה: החלון בגובה שמעליה, והכותרת וההסבר מוסתרים
    page.click('#writeOpenBtn')
    page.evaluate('window.__keyboard(420)'); page.wait_for_timeout(100)
    box = page.evaluate("(() => { const r = document.getElementById('writeModal').getBoundingClientRect(); const o = document.getElementById('writeOutBox').getBoundingClientRect(); const s = document.getElementById('writeSpeakBtn').getBoundingClientRect(); return {h: r.height, outBottom: o.bottom, speakBottom: s.bottom}; })()")
    ok('keyboard open: window shrinks to the space above it', abs(box['h'] - 420) < 1, str(box))
    ok('keyboard open: translation and buttons stay above the keyboard', box['outBottom'] <= 420 and box['speakBottom'] <= 420, str(box))
    ok('keyboard open: title hidden to save room', not page.is_visible('#writeTitle'))
    page.evaluate('window.__keyboard(null)'); page.wait_for_timeout(100)
    ok('keyboard closed: title back', page.is_visible('#writeTitle'))
    page.click('#writeCloseBtn')
    ok('closed: no leftover size on the window', page.evaluate("document.getElementById('writeModal').style.height") == '')
    ok('no JS errors', not errs, str(errs))
    ctx.close()

    # 16. טלפון צר (360px): בלי גלילה הצידה, והכפתורים בגודל אצבע
    reset()
    ctx2, page2, errs2 = new_page(b, width=360)
    page2.click('#writeOpenBtn')
    page2.fill('#writeInput', 'בדיקה בטלפון צר')
    page2.wait_for_function(f"{OUT}.startsWith('MM:')", timeout=5000)
    over = page2.evaluate("document.documentElement.scrollWidth > window.innerWidth || [...document.querySelectorAll('#writeModal *')].some(e => { const r = e.getBoundingClientRect(); return r.width && (r.right > window.innerWidth + 1 || r.left < -1); })")
    ok('360px: nothing sticks out sideways', not over)
    small = page2.evaluate("[...document.querySelectorAll('#writeModal button, #writeModal select')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 44 && !e.classList.contains('hit')).map(e => e.id)")
    ok('360px: buttons and lists at least 44px tall', not small, str(small))
    ok('no JS errors (360px)', not errs2, str(errs2))
    ctx2.close()

    # 17. ⇄ לפני שהתרגום הגיע: מחכים לתרגום ורק אז מחליפים (לא מתרגמים את המקור כאילו הוא בשפה השנייה)
    reset()
    ctx3, page3, errs3 = new_page(b)
    page3.click('#writeOpenBtn')
    mode['mm'] = 'hold'
    page3.fill('#writeInput', 'איפה השירותים בבקשה')
    page3.click('#writeSwapBtn'); page3.wait_for_timeout(300)
    ok('swap before translation: languages not flipped yet', page3.input_value('#writeFrom') == 'he')
    mode['mm'] = 'ok'; release_held()
    page3.wait_for_function("document.getElementById('writeFrom').value === 'en'", timeout=5000)
    ok('swap before translation: waits, then swaps with the translated text', page3.input_value('#writeInput') == 'MM:איפה השירותים בבקשה' and page3.input_value('#writeTo') == 'he')
    ok('swap before translation: the original was never sent as English', not any(c[0] == 'איפה השירותים בבקשה' and c[1].startswith('en|') for c in mm_calls), str(mm_calls))
    page3.click('#writeClearBtn'); page3.select_option('#writeFrom', 'he'); page3.select_option('#writeTo', 'en')

    # 18. תשובה שמגיעה כשכבר ממשיכים לכתוב: מוצגת מעומעמת
    reset(); mode['mm'] = 'hold'
    page3.fill('#writeInput', 'אחד'); page3.wait_for_timeout(1200)
    page3.type('#writeInput', ' שתיים', delay=10); release_held(); page3.wait_for_timeout(150)
    ok('late reply while still typing: shown dimmed', page3.inner_text('#writeOutput') == 'MM:אחד' and 'write-stale' in page3.get_attribute('#writeOutput', 'class'))
    mode['mm'] = 'ok'
    page3.wait_for_function(f"{OUT} === 'MM:אחד שתיים'", timeout=5000)
    ok('then the current translation, not dimmed', 'write-stale' not in page3.get_attribute('#writeOutput', 'class'))

    # 19. לחיצה על "השמע" כשהתרגום כבר בדרך: בלי בקשה כפולה
    reset(); mode['mm'] = 'hold'
    page3.fill('#writeInput', 'כמה עולה כרטיס לאוטובוס'); page3.wait_for_timeout(1200)
    n = len(mm_calls)
    page3.evaluate('window.__spoken=[]'); page3.click('#writeSpeakBtn'); page3.wait_for_timeout(200)
    ok('button while translating: no duplicate request', len(mm_calls) == n == 1, str(mm_calls))
    release_held(); page3.wait_for_timeout(300)
    ok('then it speaks the translation', any(x['text'] == 'MM:כמה עולה כרטיס לאוטובוס' for x in page3.evaluate('window.__spoken')))

    # 20. העתקה לפני שהתרגום הגיע: לא מעתיקים ישן, מבקשים ללחוץ שוב
    reset(); mode['mm'] = 'hold'
    page3.fill('#writeInput', 'הודעה חדשה למלון')
    page3.click('#writeCopyBtn'); page3.wait_for_timeout(150)
    ok('copy before translation: asks to tap again', 'לחץ שוב' in page3.inner_text('#statusBannerText') and '✓' not in page3.inner_text('#writeCopyBtn'))
    mode['mm'] = 'ok'; release_held(); page3.wait_for_timeout(300); page3.click('#dismissBannerBtn')

    # 21. הדבקה של טקסט אחר במקום הקודם: התרגום הקודם נשמר בהיסטוריה מיד
    reset()
    page3.click('#writeClearBtn')
    page3.fill('#writeInput', 'הטקסט הראשון שקראתי')
    page3.wait_for_function(f"{OUT} === 'MM:הטקסט הראשון שקראתי'", timeout=5000)
    page3.fill('#writeInput', 'משהו אחר לגמרי')
    we = write_entries(page3)
    ok('pasting other text: the previous translation is saved', we and we[0]['originalText'] == 'הטקסט הראשון שקראתי', str([w['originalText'] for w in we]))
    page3.wait_for_function(f"{OUT} === 'MM:משהו אחר לגמרי'", timeout=5000)
    page3.click('#writeCopyBtn'); page3.wait_for_timeout(150)
    we = write_entries(page3)
    ok('pasting other text: a separate entry, the first one kept', len(we) >= 2 and we[0]['originalText'] == 'משהו אחר לגמרי' and we[1]['originalText'] == 'הטקסט הראשון שקראתי', str([w['originalText'] for w in we]))
    # תיקון באמצע הטקסט: אותה רשומה
    page3.fill('#writeInput', 'משהו אחר לגמרי היום')
    page3.wait_for_function(f"{OUT} === 'MM:משהו אחר לגמרי היום'", timeout=5000)
    page3.click('#writeCopyBtn'); page3.wait_for_timeout(150)
    we2 = write_entries(page3)
    ok('editing the same text keeps one entry', len(we2) == len(we) and we2[0]['originalText'] == 'משהו אחר לגמרי היום')

    # 22. חצאי משפטים מהכתיבה לא נשמרים בזיכרון התרגומים (שמשמש בלי אינטרנט)
    cache = page3.evaluate("localStorage.getItem('tvt_cache_v2') || ''")
    ok('write translations not stored in the offline translation memory', 'משהו אחר לגמרי' not in cache and 'הטקסט הראשון' not in cache)

    # 23. סגירה מיד אחרי התרגום: בדיקת האמינות לא רצה כשהחלון סגור, ורצה כשפותחים שוב
    page3.select_option('#writeTo', 'ro')
    page3.wait_for_function(f"{OUT}.startsWith('MM:')", timeout=5000)
    page3.click('#writeCloseBtn'); page3.wait_for_timeout(2000)
    ok('closed: no verification while the window is closed', page3.is_hidden('#writeVerify'))
    page3.click('#writeOpenBtn')
    page3.wait_for_function("!document.getElementById('writeVerify').classList.contains('hidden')", timeout=6000)
    ok('reopened: verification runs', True)
    ok('no JS errors (fixes)', not errs3, str(errs3))
    ctx3.close()

    # 24. טלפון קטן (360x640) עם מקלדת שמשאירה 300 פיקסלים: הכתיבה, התרגום והכפתורים נכנסים
    reset()
    ctx4, page4, errs4 = new_page(b, width=360, height=640)
    page4.click('#writeOpenBtn')
    page4.fill('#writeInput', 'בדיקה עם מקלדת פתוחה')
    page4.wait_for_function(f"{OUT}.startsWith('MM:')", timeout=5000)
    page4.evaluate('window.__keyboard(300)'); page4.wait_for_timeout(150)
    g = page4.evaluate("""(() => { const b = id => document.getElementById(id).getBoundingClientRect();
      return { modal: b('writeModal').height, input: b('writeInput').bottom, out: b('writeOutput').bottom, speak: b('writeSpeakBtn').bottom,
               kb: document.getElementById('writeModal').classList.contains('write-kb') }; })()""")
    ok('small phone + keyboard: detected even though innerHeight shrank too', g['kb'], str(g))
    ok('small phone + keyboard: text, translation and buttons above the keyboard', g['modal'] == 300 and g['speak'] <= 300 and g['out'] <= 300, str(g))
    page4.evaluate('window.__keyboard(null)'); page4.wait_for_timeout(100)
    ok('small phone: keyboard closed -> normal layout', not page4.evaluate("document.getElementById('writeModal').classList.contains('write-kb')"))
    # טלפון שוכב (640x360): בלי מקלדת, שום דבר לא עולה על דבר אחר
    page4.set_viewport_size({'width': 640, 'height': 360}); page4.evaluate("window.visualViewport.dispatchEvent(new Event('resize'))"); page4.wait_for_timeout(150)
    ov = page4.evaluate("""(() => { const a = document.getElementById('writeMid').getBoundingClientRect(), n = document.querySelector('#writeModal p.write-hide-kb').getBoundingClientRect();
      return { midBottom: a.bottom, noteTop: n.top }; })()""")
    ok('landscape: middle area does not overlap the footnote (window scrolls)', ov['midBottom'] <= ov['noteTop'] + 1, str(ov))
    ok('no JS errors (small phone)', not errs4, str(errs4))
    ctx4.close()
    b.close()

fails = [r[0] for r in results if not r[1]]
print(f'\n{len(results) - len(fails)}/{len(results)} passed. FAILED:', fails)
sys.exit(1 if fails else 0)
