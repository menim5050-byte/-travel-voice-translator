"""Regression tests for the fixes of 2.12.2026 (audit before the trip).
Needs a server: python3 -m http.server 8766 (from the repo root), then: python3 tests/e2e_fixes.py
Unlike the other e2e files, the translation mocks here return text in the real target script,
so the "is it really in the target language" check (looksUntranslated) stays ON.
"""
import os
import json, sys, urllib.parse
from playwright.sync_api import sync_playwright
CHROME = os.environ.get('TVT_CHROME', '/usr/bin/google-chrome')  # נתיב הדפדפן; בלעדיו: ה-Chromium של Playwright

URL = 'http://localhost:8766/index.html'
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('PASS' if cond else 'FAIL'), name, extra)

MOCK = r"""
(() => {
  window.__spoken = [];
  window.__voices = [{lang:'he-IL'},{lang:'en-US'}];
  const synth = { speaking:false, pending:false, getVoices(){ return window.__voices; },
    speak(u){ window.__spoken.push({text:u.text, lang:u.lang});
      setTimeout(()=>{ if (window.__ttsFail) { u.onerror && u.onerror({error:'synthesis-failed'}); return; } u.onstart&&u.onstart(); u.onend&&u.onend(); }, 400); },
    cancel(){}, pause(){}, resume(){}, addEventListener(){} };
  Object.defineProperty(window, 'speechSynthesis', {value: synth, configurable: true});
  window.SpeechSynthesisUtterance = function(t){ this.text = t; };
  window.SpeechRecognition = window.webkitSpeechRecognition = function(){ this.start = () => {}; this.stop = () => {}; this.abort = () => {}; };
  if (localStorage.getItem('tvt_groq_translate') === null) localStorage.setItem('tvt_groq_translate', 'false');
})();
"""
CORS = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
KA = 'ქართული თარგმანი'
mm = {'mode': 'ka', 'calls': []}
gg = {'mode': 'fail', 'calls': []}

def mm_route(route):
    u = route.request.url; mm['calls'].append(u)
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
    q = qs['q'][0]; pair = qs['langpair'][0]
    if mm['mode'] == 'fail': route.abort(); return
    if mm['mode'] == 'echo': out = q
    elif mm['mode'] == 'russian': out = 'Где гостиница'
    elif mm['mode'] == 'num': out = '150 ლარი'
    elif pair.endswith('|ka'): out = KA + ' ' + str(len(q))
    elif pair.endswith('|he'): out = 'תרגום חוזר'
    else: out = 'English text'
    route.fulfill(status=200, headers=CORS, body=json.dumps({'responseData': {'translatedText': out}, 'responseStatus': 200}))

def google_route(route):
    gg['calls'].append(route.request.url)
    if gg['mode'] == 'ka': route.fulfill(status=200, headers=CORS, body=json.dumps([['სად არის სასტუმრო', 'iw']]))
    else: route.abort()

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, headless=True, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 360, 'height': 740}, is_mobile=True, has_touch=True, service_workers='block', locale='he-IL')
    ctx.add_init_script(MOCK)
    page = ctx.new_page()
    errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    page.route('https://api.mymemory.translated.net/**', mm_route)
    page.route('https://clients5.google.com/**', google_route)
    page.goto(URL); page.wait_for_load_state('networkidle')
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    out = lambda: page.inner_text('#outputA')

    # 1. טקסט שחזר בלי תרגום לא מקבל "✓ אומת", לא מוקרא ולא נשמר
    mm['mode'] = 'echo'; gg['mode'] = 'fail'; page.evaluate('window.__spoken = []')
    n_hist = page.locator('#historyList > div').count()
    page.fill('#inputA', 'כמה עולה החדר ללילה'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('verifyA').textContent.includes('לא תורגם')", timeout=15000)
    v = page.inner_text('#verifyA')
    ok('untranslated: clear warning, no ✓', 'לא תורגם' in v and '✓' not in v, v)
    spoken = [x for x in page.evaluate('window.__spoken') if x['text'].strip()]; n_now = page.locator('#historyList > div').count()
    ok('untranslated: not spoken, not in history', not spoken and n_now == n_hist, f'spoken={spoken} history {n_hist}->{n_now}')
    ok('untranslated: Google was tried as well', len(gg['calls']) >= 1)

    # 2. תשובה בשפה אחרת (רוסית במקום גאורגית): עוברים למנוע הבא שמחזיר גאורגית
    mm['mode'] = 'russian'; gg['mode'] = 'ka'
    page.fill('#inputA', 'איפה המלון שלנו'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent === 'სად არის სასტუმრო'", timeout=12000)
    ok('wrong language from one engine -> Georgian from the next', out() == 'სად არის სასტუმრო')

    # 3. תרגום שנכשל מוצג באדום
    mm['mode'] = 'fail'; gg['mode'] = 'fail'
    page.fill('#inputA', 'משפט שייכשל'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').classList.contains('out-failed')", timeout=15000)
    ok('failed translation is shown in red', 'out-failed' in page.get_attribute('#outputA', 'class'))
    page.click('#dismissBannerBtn') if page.is_visible('#dismissBannerBtn') else None

    # 4. אזהרת מספרים לא נדרסת על ידי שגיאת הקראה שמגיעה אחריה
    mm['mode'] = 'num'; page.evaluate("window.__voices = [{lang:'he-IL'},{lang:'en-US'},{lang:'ka-GE'}]; window.__ttsFail = true")
    page.fill('#inputA', 'המחיר 1.50 לארי'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('statusBannerText').textContent.includes('בדוק מספרים')", timeout=10000)
    page.wait_for_timeout(900)
    t = page.inner_text('#statusBannerText')
    ok('number warning (1.50 -> 150) stays when TTS fails after it', 'בדוק מספרים' in t and '1.50' in t, t)
    page.evaluate("window.__voices = [{lang:'he-IL'},{lang:'en-US'}]; window.__ttsFail = false")
    page.click('#dismissBannerBtn') if page.is_visible('#dismissBannerBtn') else None

    # 5. משפטים לשימוש בלי אינטרנט בשפה בלי שיחון
    mm['mode'] = 'ka'; gg['mode'] = 'fail'
    ok('prepare row shown for Georgian', page.is_visible('#prepareRow') and 'אין שיחון מובנה' in page.inner_text('#prepareText'))
    page.click('#prepareBtn')
    page.wait_for_function("document.getElementById('prepareText').textContent.includes('✓')", timeout=120000)
    ok('prepare: all phrases ready', 'מוכנים' in page.inner_text('#prepareText'), page.inner_text('#prepareText'))
    ctx.set_offline(True); page.wait_for_timeout(200)
    ok('offline banner tells the truth for Georgian', 'אין שיחון מובנה' in page.inner_text('#statusBannerText') and 'הוכנו מראש' in page.inner_text('#statusBannerText'), page.inner_text('#statusBannerText'))
    n = len(mm['calls'])
    page.click('#quickPhrasesGrid button >> nth=1'); page.wait_for_timeout(400)
    forward = [u for u in mm['calls'][n:] if 'langpair=he%7Cka' in u]
    ok('offline: prepared Georgian phrase works without a translation request', out().startswith(KA) and not forward, f'{out()} forward={len(forward)}')
    ctx.set_offline(False)
    page.select_option('#langB', 'en'); page.wait_for_timeout(100)
    ok('prepare row hidden for a language with a phrasebook', not page.is_visible('#prepareRow'))
    page.select_option('#langB', 'ka')

    # 6. פנים-אל-פנים בטלפון קטן: בלי גלילה הצידה, שורות הבדיקה בצד של בעל הטלפון, ובתצוגה הגדולה רק הטקסט הפוך
    page.click('#flipModeBtn'); page.wait_for_timeout(300)
    mm['mode'] = 'ka'
    page.fill('#inputA', 'בוקר טוב'); page.click('#sendBtnA'); page.wait_for_timeout(800)
    sw = page.evaluate('document.documentElement.scrollWidth')
    ok('face-to-face 360px Georgian: no sideways scroll', sw <= 360, f'scrollWidth={sw}')
    ok('face-to-face: check lines moved to the owner side', page.evaluate("document.getElementById('f2fInfoA').contains(document.getElementById('verifyA'))"))
    ok('face-to-face: without a Groq key the auto-talk button is hidden', not page.is_visible('#autoTalkBtn'))
    page.click('#bigTextBtnA'); page.wait_for_timeout(200)
    ok('big text for B: text flipped, buttons not', 'face-to-face-flip' in page.get_attribute('#bigTextBody', 'class') and 'face-to-face-flip' not in page.get_attribute('#bigTextModal', 'class'))
    box = page.locator('#bigTextCloseBtn').bounding_box()
    ok('big text close button fully on screen', box and box['x'] >= 0 and box['x'] + box['width'] <= 360, str(box))
    page.click('#bigTextCloseBtn'); page.click('#flipModeBtn'); page.wait_for_timeout(200)
    ok('leaving face-to-face puts the check lines back', page.evaluate("document.getElementById('outBoxA').contains(document.getElementById('verifyA'))"))

    # 7. אזורי לחיצה
    small = page.evaluate("""[...document.querySelectorAll('#quickPhrasesGrid button, #langA, #langB, #phraseActorA, #phraseActorB')]
      .map(e => e.getBoundingClientRect().height).filter(h => h < 43.5).length""")
    ok('main tap targets are at least 44px tall', small == 0, f'{small} smaller')
    ok('no JS errors', not errs, str(errs))
    ctx.close(); b.close()

failed = [n for n, c in results if not c]
print(f"{len(results) - len(failed)}/{len(results)} passed. FAILED: {failed}")
sys.exit(1 if failed else 0)
