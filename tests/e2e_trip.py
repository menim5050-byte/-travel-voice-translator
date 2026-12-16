"""Regression tests for the fixes of 3.12.2026 (Hebrew-Georgian conversation, reliability on the road).
Needs a server: python3 -m http.server 8766 (from the repo root), then: python3 tests/e2e_trip.py
Like e2e_fixes.py, the mocks return text in the real target script, so the "is it really in the target language"
check stays ON. All external services are mocked: these tests say nothing about the quality of any real provider.
Browser: TVT_CHROME=/path/to/chrome (default /usr/bin/google-chrome, else Playwright's own Chromium).
"""
import json, os, sys, time, urllib.parse
from playwright.sync_api import sync_playwright

URL = 'http://localhost:8766/index.html'
CHROME = os.environ.get('TVT_CHROME', '/usr/bin/google-chrome')
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('PASS' if cond else 'FAIL'), name, extra)

KEY = 'gsk_' + 'a' * 40
BAD_KEY = 'gsk_' + 'b' * 40
MOCK = r"""
(() => {
  window.__spoken = [];
  window.__voices = [{lang:'he-IL'},{lang:'en-US'},{lang:'ka-GE'}];
  const synth = { speaking:false, pending:false, getVoices(){ return window.__voices; },
    speak(u){ window.__spoken.push({text:u.text, lang:u.lang}); setTimeout(()=>{ u.onstart&&u.onstart(); u.onend&&u.onend(); }, 20); },
    cancel(){}, pause(){}, resume(){}, addEventListener(){} };
  Object.defineProperty(window, 'speechSynthesis', {value: synth, configurable: true});
  window.SpeechSynthesisUtterance = function(t){ this.text = t; };
  window.SpeechRecognition = window.webkitSpeechRecognition = function(){ this.start = () => {}; this.stop = () => {}; this.abort = () => {}; };
  // מיקרופון מדומה: עוצמה לפי window.__level
  window.__level = 0.02; window.__gum = 0;
  const stream = { getTracks: () => [{ stop() { window.__micStopped = true; } }] };
  navigator.mediaDevices.getUserMedia = async () => { window.__gum++; window.__micStopped = false; return stream; };
  window.MediaRecorder = function () {
    this.state = 'inactive'; this.mimeType = 'audio/webm;codecs=opus';
    this.start = () => { this.state = 'recording'; this._t = setInterval(() => this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(3000)], { type: 'audio/webm' }) }), 200); };
    this.stop = () => { clearInterval(this._t); this.state = 'inactive'; setTimeout(() => { this.ondataavailable && this.ondataavailable({ data: new Blob([new Uint8Array(1000)]) }); this.onstop && this.onstop(); }, 20); };
  };
  window.MediaRecorder.isTypeSupported = m => m.startsWith('audio/webm');
  window.AudioContext = function () {
    this.createMediaStreamSource = () => ({ connect() {} });
    this.createAnalyser = () => ({ fftSize: 512, getByteTimeDomainData(b) { const a = Math.round(window.__level * 90); for (let i = 0; i < b.length; i++) b[i] = 128 + (i % 2 ? a : -a); } });
    this.close = () => {};
  };
})();
"""
CORS = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
KA_LETTERS = 'აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ'
HE_LETTERS = 'אבגדהוזחטיכלמנסעפצקרשת'
def tag(i, letters): return ''.join(letters[int(d)] for d in str(i))

S = {}
def reset_state():
    S.clear()
    S.update({'mm_qs': [], 'mm_pairs': [], 'mm_map': {}, 'mm_mode': 'ok', 'gg_mode': 'fail', 'gg_map': {}, 'gg_qs': [],
              'tr': None, 'tr_calls': [], 'batch': None, 'vision': None, 'asr': [], 'asr_calls': [], 'held': [],
              'fx_er': 'ok', 'fx_ecb': 'ok', 'fx_calls': [], 'bad_keys': set(), 'seen': []})
def out_for(q, dst):
    if q not in S['seen']: S['seen'].append(q)
    i = S['seen'].index(q) + 1
    if dst == 'ka': return 'ქართული თარგმანი ' + tag(i, KA_LETTERS)
    if dst in ('iw', 'he'): return 'תרגום עברי ' + tag(i, HE_LETTERS)
    return 'Translation ' + tag(i, 'abcdefghij')

def mm_route(route):
    u = route.request.url
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
    q = qs['q'][0]; src, dst = qs['langpair'][0].split('|')
    S['mm_qs'].append(q)
    S['mm_pairs'].append((q, src, dst))
    if S['mm_mode'] == 'fail': route.abort(); return
    out = S['mm_map'].get(q)
    if out is None: out = q if S['mm_mode'] == 'echo' else out_for(q, dst)
    route.fulfill(status=200, headers=CORS, body=json.dumps({'responseData': {'translatedText': out}, 'responseStatus': 200}))

def google_route(route):
    qs = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)
    q = qs.get('q', [''])[0]; tl = qs.get('tl', [''])[0]; S['gg_qs'].append((q, tl))
    if S['gg_mode'] == 'fail': route.abort(); return
    out = S['gg_map'].get(q)
    if out is None: out = q if S['gg_mode'] == 'echo' else out_for(q, tl)
    route.fulfill(status=200, headers=CORS, body=json.dumps([[out, 'x']]))

def groq_route(route):
    u = route.request.url
    auth = route.request.headers.get('authorization', '').replace('Bearer ', '')
    if auth in S['bad_keys']:
        route.fulfill(status=401, headers=CORS, body=json.dumps({'error': {'message': 'Invalid API Key'}})); return
    if u.endswith('/models'):
        route.fulfill(status=200, headers=CORS, body=json.dumps({'data': [{'id': x} for x in
            ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'whisper-large-v3', 'whisper-large-v3-turbo', 'qwen/qwen3.8-27b']]})); return
    if '/audio/transcriptions' in u:
        S['asr_calls'].append(route.request.post_data_buffer or b'')
        e = S['asr'].pop(0) if S['asr'] else {'language': 'english', 'text': ''}
        body = json.dumps({'language': e['language'], 'text': e['text'], 'duration': 2.0,
                           'segments': e.get('segments') or [{'start': 0, 'end': 2, 'text': e['text'], 'avg_logprob': e.get('lp', -0.1), 'no_speech_prob': 0.01, 'compression_ratio': 1.1}]})
        if e.get('hold'): S['held'].append((route, body)); return
        route.fulfill(status=200, headers=CORS, body=body); return
    body = json.loads(route.request.post_data or '{}')
    msgs = body.get('messages', [])
    first = msgs[0]['content'] if msgs else ''
    if isinstance(first, list):  # צילום
        content, finish = S['vision']()
    elif str(first).startswith('You translate a transcript'):
        content, finish = S['batch'](json.loads(msgs[-1]['content'])), 'stop'
    elif str(first).startswith('You compare two sentences'):
        content, finish = 'SAME', 'stop'
    else:
        S['tr_calls'].append(body)
        content, finish = S['tr'](msgs[-1]['content'], first)
    route.fulfill(status=200, headers=CORS, body=json.dumps({'choices': [{'message': {'role': 'assistant', 'content': content}, 'finish_reason': finish}]}))

def er_route(route):
    S['fx_calls'].append(route.request.url)
    if S['fx_er'] != 'ok': route.abort(); return
    route.fulfill(status=200, headers=CORS, body=json.dumps({'result': 'success', 'time_last_update_utc': 'Tue, 01 Dec 2026 00:02:31 +0000', 'rates': {'ILS': 1, 'GEL': 0.74, 'EUR': 0.25}}))
def ecb_route(route):
    S['fx_calls'].append(route.request.url)
    if S['fx_ecb'] != 'ok': route.abort(); return
    route.fulfill(status=200, headers=CORS, body=json.dumps({'amount': 1, 'base': 'ILS', 'date': '2026-12-01', 'rates': {'EUR': 0.25, 'USD': 0.27}}))

def new_page(b, init=''):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, service_workers='block', locale='he-IL')
    ctx.add_init_script(init + MOCK)
    # יירוט ברמת ההקשר: חל גם על חלונות שנפתחים מהדף
    ctx.route('https://api.mymemory.translated.net/**', mm_route)
    ctx.route('https://clients5.google.com/**', google_route)
    ctx.route('https://api.groq.com/**', groq_route)
    ctx.route('https://open.er-api.com/**', er_route)
    ctx.route('https://api.frankfurter.app/**', ecb_route)
    page = ctx.new_page()
    errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.goto(URL); page.wait_for_load_state('networkidle')
    return ctx, page, errs

GROQ_OFF = "if (localStorage.getItem('tvt_groq_translate') === null) localStorage.setItem('tvt_groq_translate','false');"
WITH_KEY = f"if (!localStorage.getItem('tvt_groq_key')) localStorage.setItem('tvt_groq_key','{KEY}');"
def dismiss(page):
    if page.is_visible('#dismissBannerBtn'): page.click('#dismissBannerBtn')
    page.evaluate("document.getElementById('statusBannerText').textContent = ''")  # הודעה מוסתרת שומרת את הטקסט הישן
def say(pg, ms=900):
    pg.evaluate('window.__level = 0.5'); pg.wait_for_timeout(ms); pg.evaluate('window.__level = 0.02')
def tap(pg, sel): pg.evaluate(f"document.querySelector('{sel}').click()")
def spoken(pg): return [x['text'] for x in pg.evaluate('window.__spoken') if x['text'].strip()]  # בלי ההקראה הריקה של unlockAudio
def history_count(pg): return pg.locator('#historyList > div').count()
lone_surrogate = lambda s: any(0xD800 <= ord(c) <= 0xDFFF for c in s)  # בפייתון זוג תקין הוא תו אחד; תו בטווח הזה הוא חצי זוג

# ---------- 1. טקסט שלא תורגם: "Thank you" לגאורגית, ורוסית לרומנית ----------
def section_1(b):
    reset_state()
    ctx, page, errs = new_page(b, GROQ_OFF)
    page.select_option('#langA', 'en'); page.select_option('#langB', 'ka')
    S['mm_mode'] = 'echo'; S['gg_mode'] = 'echo'
    n_hist = history_count(page); page.evaluate('window.__spoken = []')
    page.fill('#inputA', 'Thank you'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('verifyA').textContent.includes('לא תורגם')", timeout=15000)
    cls = page.get_attribute('#outputA', 'class') or ''
    ok('en->ka "Thank you" unchanged: flagged as not translated', 'לא תורגם' in page.inner_text('#verifyA') and 'out-failed' in cls, page.inner_text('#verifyA'))
    ok('untranslated result has no Georgian language label', page.get_attribute('#outputA', 'lang') is None)
    ok('untranslated: not spoken, not in history', not spoken(page) and history_count(page) == n_hist)
    page.click('#bigTextBtnA'); page.wait_for_timeout(150)
    ok('untranslated: big text (driver view) does not show it', not page.is_visible('#bigTextModal'))
    dismiss(page)
    page.select_option('#langB', 'ro')
    S['mm_mode'] = 'ok'; S['mm_map'] = {'Thank you for the lovely dinner': 'Спасибо за ужин'}; S['gg_mode'] = 'ok'; S['gg_map'] = {'Thank you for the lovely dinner': 'Спасибо за ужин'}
    page.fill('#inputA', 'Thank you for the lovely dinner'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('verifyA').textContent.includes('לא תורגם')", timeout=15000)
    ok('en->ro answered in Russian: flagged as not translated', 'רומנית' in page.inner_text('#verifyA'), page.inner_text('#verifyA'))
    ok('no JS errors (section 1)', not errs, str(errs))
    ctx.close()


# ---------- 2. כרטיס הנהג: מנוע שמחזיר רוסית לגאורגית ----------
def section_2(b):
    reset_state()
    ctx, page, errs = new_page(b, GROQ_OFF)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    S['mm_map'] = {'Please take me to this address:': 'Пожалуйста, отвезите меня по этому адресу:'}; S['gg_mode'] = 'fail'
    hotel = 'Hotel რუსთაველი 12, Tbilisi'
    page.fill('#hotelInput', hotel); page.click('#hotelGoBtn')
    page.wait_for_selector('#bigTextModal:not(.hidden)', timeout=15000)
    big, label = page.inner_text('#bigTextContent'), page.inner_text('#bigTextLangLabel')
    ok('driver card: no Russian text under a Georgian title', 'Пожалуйста' not in big and 'גאורגית' not in label, f'{label} | {big}')
    ok('driver card: English template, marked English, hotel name exactly as typed', big == 'Please take me to this address: ' + hotel and 'אנגלית' in label, f'{label} | {big}')
    page.click('#bigTextCloseBtn')
    S['mm_map'] = {'Please take me to this address:': 'გთხოვთ, წამიყვანეთ ამ მისამართზე:'}
    page.click('#hotelGoBtn'); page.wait_for_selector('#bigTextModal:not(.hidden)', timeout=15000)
    ok('driver card: a real Georgian template is used and labelled Georgian', page.inner_text('#bigTextContent') == 'გთხოვთ, წამიყვანეთ ამ მისამართზე: ' + hotel and 'גאורגית' in page.inner_text('#bigTextLangLabel'))
    page.click('#bigTextCloseBtn')
    ok('no JS errors (section 2)', not errs, str(errs))
    ctx.close()


# ---------- 3. מספרים נבדקים לפני הקראה ----------
def section_3(b):
    reset_state()
    ctx, page, errs = new_page(b, GROQ_OFF)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    S['mm_map'] = {'זה עולה 50 לארי': 'ეს ღირს 15 ლარი', 'בחוץ −5° הלילה': 'გარეთ ღამით 5°', 'נפגשים בשעה 14:30': 'ვხვდებით 14:30-ზე'}
    page.check('#autoSpeakToggle'); page.evaluate('window.__spoken = []')
    page.fill('#inputA', 'זה עולה 50 לארי'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('statusBannerText').textContent.includes('בדוק מספרים')", timeout=10000)
    t = page.inner_text('#statusBannerText')
    ok('50 -> 15: warning shows source and result numbers', 'במקור' in t and '50' in t and 'בתרגום' in t and '15' in t, t)
    page.wait_for_timeout(300)
    ok('50 -> 15: NOT spoken automatically (even with "translate and speak")', not spoken(page), str(spoken(page)))
    ok('50 -> 15: explicit "speak anyway" action offered', page.is_visible('#bannerActionBtn') and 'הקרא' in page.inner_text('#bannerActionBtn'))
    page.click('#bannerActionBtn'); page.wait_for_timeout(200)
    ok('"speak anyway" speaks the translation', spoken(page) == ['ეს ღირს 15 ლარი'])
    page.evaluate('window.__spoken = []')
    page.click('#sendBtnA'); page.wait_for_timeout(400)  # אותו משפט: הקראה חוזרת ישירה
    ok('repeat of the same sentence (direct speak path) is also held', not spoken(page) and 'בדוק מספרים' in page.inner_text('#statusBannerText'))
    dismiss(page)
    page.evaluate('window.__spoken = []')
    page.fill('#inputA', 'בחוץ −5° הלילה'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('statusBannerText').textContent.includes('בדוק מספרים')", timeout=10000)
    t = page.inner_text('#statusBannerText')
    ok('−5° -> 5°: flagged (sign kept in the source numbers) and not spoken', '−5' in t and 'בתרגום: \u20665\u2069' in t and not spoken(page), t)
    dismiss(page)
    page.evaluate('window.__spoken = []')
    page.fill('#inputA', 'נפגשים בשעה 14:30'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.includes('14:30')", timeout=10000); page.wait_for_timeout(300)
    ok('matching time 14:30: spoken, no number warning', spoken(page) == ['ვხვდებით 14:30-ზე'] and 'בדוק מספרים' not in page.inner_text('#statusBannerText'))
    page.uncheck('#autoSpeakToggle')
    ok('no JS errors (section 3)', not errs, str(errs))
    ctx.close()


# ---------- 4. החלפת שפת יעד אחרי תרגום: התוצאה הקודמת לא נשארת תחת התווית החדשה ----------
def section_4(b):
    reset_state()
    ctx, page, errs = new_page(b, GROQ_OFF)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    S['mm_map'] = {}
    page.fill('#inputA', 'בוקר טוב לכולם'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.startsWith('ქართული')", timeout=10000)
    page.select_option('#langB', 'ru'); page.wait_for_timeout(150)
    ok('target changed ka -> ru: Georgian result cleared from the box', 'ქართული' not in page.inner_text('#outputA') and 'רוסית' in page.inner_text('#targetTagA'), page.inner_text('#outputA'))
    page.click('#bigTextBtnA'); page.wait_for_timeout(150)
    ok('target changed: big text does not show the old Georgian', not page.is_visible('#bigTextModal') and 'אין עדיין תרגום' in page.inner_text('#statusBannerText'))
    page.click('#copyBtnA'); page.wait_for_timeout(150)
    ok('target changed: copy does not copy the old Georgian', 'אין עדיין תרגום' in page.inner_text('#statusBannerText'))
    ok('no JS errors (section 4)', not errs, str(errs))
    ctx.close()


# ---------- 5. אימות: Google שבודק את עצמו אינו "מנוע נוסף" ----------
def section_5(b):
    reset_state()
    ctx, page, errs = new_page(b, GROQ_OFF)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    S['mm_mode'] = 'fail'; S['gg_mode'] = 'ok'
    S['gg_map'] = {'איפה התחנה הקרובה': 'სად არის უახლოესი სადგური', 'სად არის უახლოესი სადგური': 'איפה התחנה הקרובה'}
    page.fill('#inputA', 'איפה התחנה הקרובה'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent === 'სად არის უახლოესი სადგური'", timeout=15000)
    page.wait_for_function("['תואם', 'אומת', 'לא הצלחתי'].some(w => document.getElementById('verifyA').textContent.includes(w))", timeout=15000)
    v = page.inner_text('#verifyA')
    ok('translated by Google, back-translated by Google: no "verified by another engine"', 'אומת במנוע נוסף' not in v and 'אותו מנוע' in v and 'Google' in v, v)
    ok('no JS errors (section 5)', not errs, str(errs))
    ctx.close()


# ---------- 6. Groq: תשובה קטועה, החלפת מפתח, הקשר ופרטיות ----------
def section_6(b):
    reset_state()
    def tr_default(text, sysmsg):
        if text == 'איפה התחנה המרכזית של האוטובוסים בעיר': return 'სად', 'length'
        return 'გმადლობთ ' + tag(len(S['tr_calls']), KA_LETTERS), 'stop'
    S['tr'] = tr_default
    ctx, page, errs = new_page(b, WITH_KEY)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    src = 'איפה התחנה המרכזית של האוטובוסים בעיר'
    S['mm_map'] = {src: 'სად არის ქალაქის ცენტრალური ავტობუსის სადგური'}
    page.fill('#inputA', src); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.startsWith('სად')", timeout=15000); page.wait_for_timeout(300)
    ok('Groq cut off (finish_reason=length, one Georgian word): not accepted, fallback used', page.inner_text('#outputA') == 'სად არის ქალაქის ცენტრალური ავტობუსის სადგური', page.inner_text('#outputA'))
    page.reload(); page.wait_for_load_state('networkidle'); S['mm_mode'] = 'fail'
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    page.fill('#inputA', src); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.startsWith('სად')", timeout=15000); page.wait_for_timeout(300)
    ok('later from memory: the full translation, never the cut-off word', page.inner_text('#outputA') == 'სად არის ქალაქის ცენტრალური ავტობუსის სადგური', page.inner_text('#outputA'))
    S['mm_mode'] = 'ok'
    # הקשר: נשלח כברירת מחדל, וכבוי בהגדרה
    page.fill('#inputA', 'שלום, הזמנו חדר'); page.click('#sendBtnA'); page.wait_for_timeout(600)
    sys_ctx = S['tr_calls'][-1]['messages'][0]['content']
    ok('context: earlier sentences are sent with the Groq request by default', 'Earlier in this conversation' in sys_ctx)
    page.click('#settingsBtn'); page.wait_for_selector('#settings[open]')
    priv = page.inner_text('#privacyInfo')
    ok('privacy text: up to 3 earlier sentences (Groq) and hotel + 2 sentences (Whisper)', 'עד 3 משפטים קודמים' in priv and 'שם המלון ועד 2 משפטים קודמים' in priv and 'נשמר רק בטלפון' in priv and 'נשלח עם הבקשה' in priv, priv[:200])
    page.uncheck('#optSendContext'); page.click('#closeSettings')
    page.fill('#inputA', 'יש לכם מקום לעוד לילה'); page.click('#sendBtnA'); page.wait_for_timeout(600)
    ok('context switched off: no earlier sentences sent', 'Earlier in this conversation' not in S['tr_calls'][-1]['messages'][0]['content'] and S['tr_calls'][-1]['messages'][-1]['content'] == 'יש לכם מקום לעוד לילה')
    # Whisper בלי הקשר: לא שם המלון ולא משפטים קודמים
    page.fill('#hotelInput', 'Hotel Rustaveli')
    page.evaluate("localStorage.setItem('tvt_stt_engine', JSON.stringify('whisper'))"); page.reload(); page.wait_for_load_state('networkidle')
    page.check('#autoTranslateOnStop')
    S['asr'].append({'language': 'hebrew', 'text': 'תודה רבה'})
    tap(page, '#micBtnA'); page.wait_for_timeout(500); say(page)
    page.wait_for_function(f"document.getElementById('inputA').value === 'תודה רבה'", timeout=8000)
    ok('context switched off: Whisper gets no hotel name and no earlier sentences', b'name="prompt"' not in S['asr_calls'][-1] and b'Rustaveli' not in S['asr_calls'][-1])
    page.evaluate("localStorage.setItem('tvt_stt_engine', JSON.stringify('phone')); localStorage.setItem('tvt_send_context', 'true')")
    # מפתח שגוי -> שגיאת הרשאה -> מפתח חדש: החדש נוסה מיד
    S['bad_keys'] = {BAD_KEY}
    page.evaluate(f"localStorage.setItem('tvt_groq_key', '{BAD_KEY}')"); page.reload(); page.wait_for_load_state('networkidle')
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    page.fill('#inputA', 'משפט עם מפתח שגוי'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.startsWith('ქართული')", timeout=15000)
    ok('bad Groq key: falls back to the regular services', page.inner_text('#outputA').startswith('ქართული თარგმანი'))
    page.click('#settingsBtn'); page.wait_for_selector('#settings[open]')
    page.fill('#optGroqKey', KEY); page.click('#saveGroqBtn')
    page.wait_for_function("document.getElementById('groqStatus').textContent.includes('עובד')", timeout=8000)
    page.click('#closeSettings')
    n_tr = len(S['tr_calls']); S['mm_qs'].clear()
    page.fill('#inputA', 'משפט עם המפתח החדש'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.startsWith('გმადლობთ')", timeout=15000)
    ok('new valid key: Groq used right away (not stuck in the old key pause)', len(S['tr_calls']) > n_tr and not [q for q in S['mm_qs'] if q == 'משפט עם המפתח החדש'])
    ok('no JS errors (Groq)', not errs, str(errs))
    ctx.close()


# ---------- 7. מצב האזנה: כל שורה נבדקת לבד, הסדר נשמר ----------
def section_7(b):
    reset_state()
    SEG = ['გამარჯობა, მოგესალმებით', 'სად არის სადგური', 'მადლობა დახმარებისთვის']
    S['asr_default'] = None
    def batch_reply(items):
        return json.dumps({'t': ['שלום, ברוכים הבאים', 'Где вокзал', 'תודה על העזרה']})
    S['batch'] = batch_reply
    single = {'mode': 'ok'}
    def tr_listen(text, sysmsg):
        if single['mode'] == 'ok': return 'איפה התחנה', 'stop'
        return 'Где вокзал', 'stop'
    S['tr'] = tr_listen
    ctx, page, errs = new_page(b, WITH_KEY)
    def listen_once():
        S['asr'].append({'language': 'georgian', 'text': ' '.join(SEG), 'segments': [
            {'start': 0, 'end': 2, 'text': SEG[0], 'avg_logprob': -0.1}, {'start': 5, 'end': 7, 'text': SEG[1], 'avg_logprob': -0.1}, {'start': 10, 'end': 12, 'text': SEG[2], 'avg_logprob': -0.1}]})
        if page.is_visible('#listenSetupToggle'): page.click('#listenSetupToggle')
        page.evaluate("document.querySelector('#listenDurations button').dataset.sec='2'")
        page.click('#listenDurations button >> nth=0')
        tap(page, '#listenStartBtn')
        page.wait_for_function("document.getElementById('listenStatus').textContent.includes('הסתיים')", timeout=15000)
        return [r.inner_text() for r in page.locator('#listenRows > div').all() if r.is_visible()]
    page.click('#listenOpenBtn'); page.wait_for_timeout(150)
    rows = listen_once()
    singles = [c['messages'][-1]['content'] for c in S['tr_calls']]
    ok('listen: Russian item in the batch is retranslated on its own, order kept', len(rows) == 3 and rows[0].startswith('שלום, ברוכים הבאים') and rows[1].startswith('איפה התחנה') and rows[2].startswith('תודה על העזרה'), ' | '.join(r.replace('\n', ' / ') for r in rows))
    ok('listen: only the suspect row was sent again', singles == [SEG[1]], str(singles))
    # משפט אחר באמצע (התרגום הקודם כבר בזיכרון), וכל המנועים מחזירים רוסית
    SEG[1] = 'სად არის ავტობუსის გაჩერება'
    single['mode'] = 'russian'; S['tr_calls'].clear(); S['mm_map'] = {SEG[1]: 'Где автобусная остановка'}; S['gg_mode'] = 'fail'
    rows = listen_once()
    ok('listen: a row that stays in the wrong language is marked, not shown as a translation', len(rows) == 3 and 'לא תורגם' in rows[1] and 'Где' not in rows[1] and rows[0].startswith('שלום') and rows[2].startswith('תודה'), ' | '.join(r.replace('\n', ' / ') for r in rows))
    ok('listen: the suspect row keeps its original text', SEG[1] in rows[1])
    ok('no JS errors (listen)', not errs, str(errs))
    ctx.close()


# ---------- 8. צילום: תרגום ריק, תשובה קטועה, JSON קטוע, ומחירים מ-Frankfurter ----------
def section_8(b):
    reset_state()
    from PIL import Image
    img_path = '/tmp/tvt_trip_sign.png'; Image.new('RGB', (600, 300), 'white').save(img_path)
    vis = {'mode': 'empty'}
    def vision():
        m = vis['mode']
        if m == 'empty': return json.dumps({'language': 'ka', 'original': 'სასტუმრო', 'translation': '', 'prices': [], 'note': ''}, ensure_ascii=False), 'stop'
        if m == 'length': return json.dumps({'language': 'ka', 'original': 'სასტუმრო', 'translation': 'מלון'}, ensure_ascii=False), 'length'
        if m == 'broken': return '{"language":"ka","original":"სასტუმრო","translation":"מל', 'stop'
        return json.dumps({'language': 'ka', 'original': 'ყავა 5 ₾\nნამცხვარი 4 €', 'translation': 'קפה 5 ₾\nעוגה 4 €',
                           'prices': [{'amount': 5, 'currency': 'GEL', 'text': '5 ₾', 'item': 'קפה'}, {'amount': 4, 'currency': 'EUR', 'text': '4 €', 'item': 'עוגה'}], 'note': ''}, ensure_ascii=False), 'stop'
    S['vision'] = vision
    ctx, page, errs = new_page(b, WITH_KEY)
    page.check('#autoSpeakToggle'); page.evaluate('window.__spoken = []'); n_hist = history_count(page)
    page.set_input_files('#galleryInput', img_path)
    page.wait_for_function("document.getElementById('camStatus').textContent.includes('זוהה טקסט')", timeout=10000)
    ok('photo, empty translation: "text found, translation not received"', 'התרגום לעברית לא התקבל' in page.inner_text('#camStatus'), page.inner_text('#camStatus'))
    ok('photo, empty translation: the Georgian original is NOT shown as the Hebrew translation', 'სასტუმრო' not in page.locator('#camTranslation').text_content() and 'תרגום לעברית:' not in page.inner_text('#camTargetTag'))
    ok('photo, empty translation: original still accessible, retry offered', page.locator('#camOriginal').text_content() == 'სასტუმრო' and page.evaluate("document.getElementById('camOriginal').closest('details').open") and page.is_visible('#camRetryBtn'))
    ok('photo, empty translation: not saved, not spoken', history_count(page) == n_hist and not spoken(page))
    page.click('#camBigBtn'); page.wait_for_timeout(150)
    ok('photo, empty translation: big text does not show the original as a translation', not page.is_visible('#bigTextModal'))
    vis['mode'] = 'length'; page.click('#camRetryBtn')
    page.wait_for_function("document.getElementById('camStatus').textContent.includes('נקטעה')", timeout=10000)
    ok('photo, cut-off reply (finish_reason=length): error + retry, no partial result', page.is_visible('#camRetryBtn') and history_count(page) == n_hist)
    vis['mode'] = 'broken'; page.click('#camRetryBtn')
    page.wait_for_function("document.getElementById('camStatus').textContent.includes('לא תקינה')", timeout=10000)
    ok('photo, cut-off JSON: raw JSON never shown as the translation', '{' not in page.locator('#camTranslation').text_content() and page.is_visible('#camRetryBtn'))
    S['fx_er'] = 'fail'; vis['mode'] = 'ok'; page.click('#camRetryBtn')
    page.wait_for_function("document.getElementById('camPriceList').children.length === 2 && !document.getElementById('camRatesInfo').textContent.includes('טוען')", timeout=10000)
    info, prices = page.inner_text('#camRatesInfo'), page.inner_text('#camPriceList')
    ok('prices: Frankfurter rate -> Frankfurter credit and its date, not ExchangeRate-API', 'Frankfurter' in info and 'ExchangeRate' not in info and '01.12.2026' in info, info)
    ok('prices: shekel amount marked as an estimate', 'הערכה' in info and '≈ ₪16' in prices, prices.replace('\n', ' | '))
    ok('prices: GEL missing from the ECB list -> "no rate", nothing invented', '(GEL: אין שער)' in prices, prices.replace('\n', ' | '))
    page.evaluate("localStorage.setItem('tvt_fx', JSON.stringify({ rates: { ILS: 1, GEL: 0.74 }, ts: Date.now() - 3 * 86400e3, updated: 'Sat, 28 Nov 2026 00:02:31 +0000', source: 'er' }))")
    S['fx_ecb'] = 'fail'
    page.evaluate("document.getElementById('galleryInput').value = ''"); page.set_input_files('#galleryInput', img_path)  # אותה תמונה שוב
    # The previous photo may already say "old": wait for the provider from this photo.
    page.wait_for_function("document.getElementById('camRatesInfo').textContent.includes('ExchangeRate-API')", timeout=10000)
    info, prices = page.inner_text('#camRatesInfo'), page.inner_text('#camPriceList')
    ok('prices: old cached rate without network -> marked old, ExchangeRate-API credit (its source)', 'ישן' in info and 'ExchangeRate-API' in info and '≈ ₪6.76' in prices, f'{info} | {prices}')
    S['fx_ecb'] = 'ok'
    page.evaluate("document.getElementById('galleryInput').value = ''")
    page.set_input_files('#galleryInput', img_path)
    page.wait_for_function("document.getElementById('camPriceList').textContent.includes('≈ ₪16')", timeout=10000)
    info = page.inner_text('#camRatesInfo')
    gel = page.locator('#camRatesInfo [data-currency="GEL"]').all_text_contents()
    eur = page.locator('#camRatesInfo [data-currency="EUR"]').all_text_contents()
    ok('mixed photo: GEL keeps its old date and provider', len(gel) == 1 and all(t in gel[0] for t in ['ישן','28.11.2026','ExchangeRate-API']), info)
    ok('mixed photo: EUR uses backup only', len(eur) == 1 and 'Frankfurter' in eur[0] and '01.12.2026' in eur[0] and 'ExchangeRate' not in eur[0], info)
    ok('no JS errors (photo)', not errs, str(errs))
    ctx.close()


# ---------- 9. Whisper: תמלול באיחור, החלפת שפה, עצירה ידנית והחלפת דובר ----------
def section_9(b):
    reset_state()
    ctx, page, errs = new_page(b, WITH_KEY + GROQ_OFF + "localStorage.setItem('tvt_stt_engine', JSON.stringify('whisper'));")
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka'); page.check('#autoTranslateOnStop')
    def release_held():
        while S['held']:
            r, body = S['held'].pop(0)
            try: r.fulfill(status=200, headers=CORS, body=body)
            except Exception: pass
    S['asr'] += [{'language': 'hebrew', 'text': 'המשפט הראשון', 'hold': True}, {'language': 'hebrew', 'text': 'המשפט השני'}]
    tap(page, '#micBtnA'); page.wait_for_timeout(500); say(page)
    page.wait_for_function("document.getElementById('interimA').textContent.includes('מתמלל')", timeout=6000)
    tap(page, '#micBtnA'); page.wait_for_timeout(500); say(page)
    page.wait_for_function("document.getElementById('inputA').value === 'המשפט השני' && document.getElementById('outputA').textContent.startsWith('ქართული')", timeout=10000)
    out2 = page.inner_text('#outputA')
    release_held(); page.wait_for_timeout(1200)
    ok('late transcript (two answers in reverse order): old text does not overwrite the new one', page.input_value('#inputA') == 'המשפט השני' and page.inner_text('#outputA') == out2, page.input_value('#inputA'))
    ok('late transcript: never translated', 'המשפט הראשון' not in S['mm_qs'])
    # החלפת שפה באמצע תמלול
    S['asr'].append({'language': 'hebrew', 'text': 'משפט לפני החלפת השפה', 'hold': True})
    tap(page, '#micBtnA'); page.wait_for_timeout(500); say(page)
    page.wait_for_function("document.getElementById('interimA').textContent.includes('מתמלל')", timeout=6000)
    page.select_option('#langB', 'ro'); release_held(); page.wait_for_timeout(1200)
    ok('languages switched during transcription: nothing written or translated, clear message', page.input_value('#inputA') != 'משפט לפני החלפת השפה' and 'משפט לפני החלפת השפה' not in S['mm_qs'] and 'השפות הוחלפו' in page.inner_text('#statusBannerText'), page.inner_text('#statusBannerText'))
    page.select_option('#langB', 'ka'); dismiss(page)
    # עצירה ידנית תקינה
    S['asr'].append({'language': 'hebrew', 'text': 'עצירה ידנית תקינה'})
    tap(page, '#micBtnA'); page.wait_for_timeout(500); page.evaluate('window.__level = 0.5'); page.wait_for_timeout(700)
    tap(page, '#micBtnA'); page.evaluate('window.__level = 0.02')
    page.wait_for_function("document.getElementById('inputA').value === 'עצירה ידנית תקינה'", timeout=8000); page.wait_for_timeout(400)
    ok('manual stop: transcribed and translated normally', 'עצירה ידנית תקינה' in S['mm_qs'])
    # החלפת דובר: המשפט של דובר א׳ נשאר ומתורגם
    S['asr'] += [{'language': 'hebrew', 'text': 'משפט לגיטימי של דובר א'}]
    tap(page, '#micBtnA'); page.wait_for_timeout(500); page.evaluate('window.__level = 0.5'); page.wait_for_timeout(700)
    tap(page, '#micBtnB'); page.evaluate('window.__level = 0.02')
    page.wait_for_function("document.getElementById('inputA').value === 'משפט לגיטימי של דובר א'", timeout=8000); page.wait_for_timeout(500)
    ok('speaker switch: the previous speaker\'s sentence is kept and translated', 'משפט לגיטימי של דובר א' in S['mm_qs'])
    tap(page, '#micBtnB'); page.wait_for_timeout(600)
    # ביטחון נמוך בגאורגית: "הקלט שוב" או "תרגם בכל זאת" לפני שליחה
    S['asr'].append({'language': 'georgian', 'text': 'სად არის სადგური', 'lp': -1.0})
    n_mm = len(S['mm_qs'])
    tap(page, '#micBtnB'); page.wait_for_timeout(500); say(page)
    page.wait_for_selector('#interimB button[data-choice="go"]', timeout=8000)
    page.wait_for_timeout(400)
    ok('low confidence (Georgian): text shown, NOT sent before choosing', page.input_value('#inputB') == 'სად არის სადგური' and len(S['mm_qs']) == n_mm and page.is_visible('#interimB button[data-choice="again"]'))
    bt = page.inner_text('#statusBannerText')
    ok('low confidence: score not presented as a measured accuracy', 'לא דיוק שנמדד' in bt and '37%' in bt, bt)
    page.click('#interimB button[data-choice="go"]')
    page.wait_for_function("document.getElementById('outputB').textContent.startsWith('תרגום עברי')", timeout=8000)
    ok('"translate anyway" translates it', 'სად არის სადგური' in S['mm_qs'])
    S['asr'].append({'language': 'georgian', 'text': 'ერთი წამით', 'lp': -1.0})
    tap(page, '#micBtnB'); page.wait_for_timeout(500); say(page)
    page.wait_for_selector('#interimB button[data-choice="again"]', timeout=8000)
    g0 = page.evaluate('window.__gum'); page.click('#interimB button[data-choice="again"]'); page.wait_for_timeout(400)
    ok('"record again" starts a new recording', page.evaluate('window.__gum') == g0 + 1 and 'mic-listening' in page.get_attribute('#micBtnB', 'class') and 'ერთი წამით' not in S['mm_qs'])
    tap(page, '#micBtnB'); page.wait_for_timeout(600)
    ok('no JS errors (Whisper)', not errs, str(errs))
    ctx.close()


# ---------- 10. זיהוי דובר אוטומטי: "דן" בתוך משפט גאורגי, ובחירה כשעמום ----------
def section_10(b):
    reset_state()
    ctx, page, errs = new_page(b, WITH_KEY + GROQ_OFF)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    S['asr'].append({'language': 'hebrew', 'text': 'მე და דן ვეძებთ სასტუმროს რუსთაველზე'})
    page.click('#autoTalkBtn'); page.wait_for_timeout(600); say(page)
    page.wait_for_function("document.getElementById('outputB').textContent.startsWith('תרגום עברי')", timeout=10000)
    ok('Georgian sentence with the Hebrew name "דן": speaker B (Georgian), not A', 'דובר ב׳' in page.inner_text('#autoTalkStatus') and 'მე და דן ვეძებთ სასტუმროს რუსთაველზე' in S['mm_qs'], page.inner_text('#autoTalkStatus'))
    S['asr'].append({'language': 'hebrew', 'text': 'დილა דן'})
    page.click('#autoTalkBtn'); page.wait_for_timeout(600); say(page)
    page.wait_for_selector('#autoTalkStatus button[data-choice="B"]', timeout=10000)
    ok('ambiguous (short, mixed, Whisper says Hebrew): asks who spoke, sends nothing yet', 'დილა דן' not in S['mm_qs'] and page.is_visible('#autoTalkStatus button[data-choice="A"]'))
    page.click('#autoTalkStatus button[data-choice="B"]')
    page.wait_for_function("document.getElementById('inputB').value === 'დილა דן'", timeout=8000); page.wait_for_timeout(600)
    ok('after choosing speaker B: translated from Georgian to Hebrew', ('დილა דן', 'ka', 'he') in S['mm_pairs'])
    ok('no JS errors (auto speaker)', not errs, str(errs))
    ctx.close()


# ---------- 11. בדיקת מוכנות: תשובה בשפה שגויה אינה ✓, וכמה משפטים הוכנו ----------
def section_11(b):
    reset_state()
    S['tr'] = lambda text, sysmsg: ('Excuse me, where is the nearest station?', 'stop')
    ctx, page, errs = new_page(b, WITH_KEY)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    page.click('#settingsBtn'); page.wait_for_selector('#settings[open]')
    page.click('#readyBtn')
    page.wait_for_function("!document.getElementById('readyBtn').disabled && document.getElementById('readySummary').textContent !== 'בודק...'", timeout=20000)
    rows = {r.locator('span.font-semibold').inner_text(): (r.get_attribute('data-level'), r.inner_text()) for r in page.locator('#readyList > div').all()}
    groq_row = next((v for k, v in rows.items() if k.startswith('תרגום Groq')), (None, ''))
    mm_row = next((v for k, v in rows.items() if 'MyMemory' in k), (None, ''))
    book_row = next((v for k, v in rows.items() if k.startswith('שיחון בלי רשת')), (None, ''))
    ok('readiness: provider answering in English for Georgian is not marked OK', groq_row[0] == 'warn' and 'גאורגית' in groq_row[1], str(groq_row))
    ok('readiness: provider answering in Georgian is OK', mm_row[0] == 'ok', str(mm_row))
    ok('readiness: offline phrases shown as "prepared X of N"', 'הוכנו 0 מתוך' in book_row[1], str(book_row))
    ok('no JS errors (readiness)', not errs, str(errs))
    ctx.close()


# ---------- 12. שיתוף: הודעה ארוכה מ-4,000 תווים עם משפט מזהה בסוף ואימוג׳י ליד הגבול ----------
def section_12(b):
    reset_state()
    S['tr'] = lambda text, sysmsg: ('ქართული ' + ('END-7731 ' if 'END-7731' in text else '') + tag(len(text), KA_LETTERS), 'stop')
    ctx, page, errs = new_page(b, WITH_KEY)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    sent = 'זה משפט רגיל בהודעה ששותפה מוואטסאפ. '
    long = sent * (3990 // len(sent))
    long = long + 'א' * (3997 - len(long)) + ' 👨‍👩‍👧 ' + sent * 20 + 'המשפט המזהה בסוף: END-7731.'
    page.evaluate("""async t => { const c = await caches.open('share-inbox');
      await c.put('./__shared-meta', new Response(JSON.stringify({ text: t, hasImage: false }), { headers: { 'Content-Type': 'application/json' } })); }""", long)
    page.goto(URL + '?shared=1'); page.wait_for_load_state('networkidle')
    page.wait_for_function("document.getElementById('statusBannerText').textContent.includes('לתרגם')", timeout=8000)
    t = page.inner_text('#statusBannerText')
    ok('long shared text: told in advance it will be translated in parts', 'חלקים' in t and '2' in t, t)
    page.click('#bannerActionBtn')
    page.wait_for_function("document.getElementById('outputA').textContent.includes('END-7731')", timeout=20000)
    sent_texts = [c['messages'][-1]['content'] for c in S['tr_calls']]
    ok('long shared text: the identifying last sentence was translated (nothing silently cut)', any('END-7731' in x for x in sent_texts) and 'END-7731' in page.inner_text('#outputA'))
    ok('long shared text: no request over 4,000 units and no broken emoji', all(len(x.encode('utf-16-le')) // 2 <= 4000 for x in sent_texts) and not any(lone_surrogate(x) for x in sent_texts) and any('👨‍👩‍👧' in x for x in sent_texts), str([len(x) for x in sent_texts]))
    ok('long shared text: whole message in the input, emoji intact', '👨‍👩‍👧' in page.input_value('#inputA') and 'END-7731' in page.input_value('#inputA'))
    ok('no JS errors (share)', not errs, str(errs))
    ctx.close()


# ---------- 13. מפות: יירוט ברמת ההקשר, והכתובת נשמרת עם רווחים ואותיות לא לטיניות ----------
def section_13(b):
    reset_state()
    ctx, page, errs = new_page(b, GROQ_OFF)
    maps = []
    ctx.route('https://www.google.com/maps/**', lambda r: (maps.append(r.request.url), r.fulfill(status=200, body='maps')))
    addr = 'სასტუმრო რუსთაველი 12, תל אביב'
    page.fill('#hotelInput', addr)
    with ctx.expect_page() as pop:
        page.click('#hotelMapBtn')
    pop.value.wait_for_url('**/maps/search/**', timeout=8000)
    q = urllib.parse.parse_qs(urllib.parse.urlparse(pop.value.url).query).get('query', [''])[0]
    ok('maps: query keeps spaces and non-Latin letters exactly', q == addr and '%20' in pop.value.url, pop.value.url)
    pop.value.close()
    ctx.close()


def section_14(b):
    reset_state()
    ctx, page, errs = new_page(b, GROQ_OFF)
    page.select_option('#langA','he'); page.select_option('#langB','ka')
    page.check('#autoSpeakToggle')
    def send(src, out):
        S['mm_map'][src] = out
        page.evaluate('window.__spoken = []')
        page.fill('#inputA', src); page.press('#inputA','Enter')
        page.wait_for_function("out => document.getElementById('outputA').textContent === out", arg=out, timeout=7000)
    def stale_action(label):
        visible = page.is_visible('#bannerActionBtn')
        page.evaluate('window.__spoken = []; document.getElementById("bannerActionBtn").click()')
        page.wait_for_timeout(200)
        ok(label, not visible and not spoken(page), str(spoken(page)))
    send('המחיר הוא 50 לארי', 'ეს ღირს 15 ლარი')
    ok('unsafe price held before replacement', not spoken(page) and page.is_visible('#bannerActionBtn'))
    send('נפגשים בשעה 14:30', 'ვხვდებით 14:30-ზე')
    page.wait_for_function("window.__spoken.some(x => x.text.includes('14:30'))", timeout=4000)
    stale_action('new sentence removes old speech action')
    send('המחיר הוא 60 לארי', 'ეს ღირს 20 ლარი')
    page.select_option('#langB','en')
    stale_action('target change removes old speech action')
    page.select_option('#langB','ka')
    send('זה לא עולה כסף', 'ეს ღირს 50 ლარი')
    page.wait_for_timeout(300)
    ok('new price is held with explicit choice', not spoken(page) and page.is_visible('#bannerActionBtn'))
    page.fill('#inputA','משפט אחר')
    stale_action('editing input revokes old speech action')
    send('תודה רבה','Thanks')
    page.wait_for_timeout(300)
    ok('short English greeting not labelled or spoken as Georgian', not spoken(page) and not page.get_attribute('#outputA','lang'))
    page.evaluate("window.__voices=[{lang:'en-US'}]")
    send('כן בבקשה', 'დიახ გთხოვთ')
    page.evaluate("window.__voices.push({lang:'ka-GE'})")
    page.wait_for_timeout(1200)
    ok('voice available shortly after first lookup: exactly one automatic request', spoken(page) == ['დიახ გთხოვთ'], str(spoken(page)))
    page.evaluate("window.__voices=[{lang:'en-US'}]")
    send('תרגום לפני החלפה', 'ძველი პასუხი')
    page.select_option('#langB','en')
    page.evaluate("window.__voices.push({lang:'ka-GE'})")
    page.wait_for_timeout(1100)
    ok('late voice cannot speak after target switch', not spoken(page))
    page.select_option('#langB','ka')
    page.evaluate("window.__voices=[{lang:'en-US'}]")
    send('הקראה ללא קול מתאים', 'სხვა პასუხი')
    page.wait_for_timeout(1100)
    ok('no matching Georgian voice: no wrong-language fallback', not spoken(page))
    page.click('#speakOutBtnA'); page.wait_for_timeout(300)
    ok('manual speech still available', spoken(page) == ['სხვა პასუხი'])
    ok('no JS errors (additional checks)', not errs, str(errs))
    ctx.close()


def section_15(b):
    # סקירה 16.12.2026: במצב "דברו" הרציף, קול גאורגי שנטען באיחור הוקרא בזמן שההקלטה הבאה כבר רצה
    reset_state()
    init = WITH_KEY + GROQ_OFF + "localStorage.setItem('tvt_autotalk_loop','true'); localStorage.setItem('tvt_autoSpeak','1');"
    ctx, page, errs = new_page(b, init)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    if not page.is_checked('#autoSpeakToggle'): page.check('#autoSpeakToggle')
    page.evaluate("""() => {
      window.__voices = [{lang:'he-IL'},{lang:'en-US'}];
      window.__t = [];
      const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (...a) => { window.__t.push(['mic', performance.now()]); return g(...a); };
      const sp = window.speechSynthesis.speak.bind(window.speechSynthesis);
      window.speechSynthesis.speak = u => { if (u.text.trim()) window.__t.push(['speak', performance.now()]); sp(u); };
    }""")
    S['mm_map']['שלום לכולם'] = 'გამარჯობა ყველას'
    S['asr'].append({'language': 'hebrew', 'text': 'שלום לכולם'})
    page.click('#autoTalkBtn'); page.wait_for_timeout(600); say(page)
    page.wait_for_function("document.getElementById('outputA').textContent === 'გამარჯობა ყველას'", timeout=10000)
    page.wait_for_timeout(150)
    page.evaluate("window.__voices.push({lang:'ka-GE'})")
    page.wait_for_function("window.__t.filter(x => x[0] === 'mic').length >= 2", timeout=10000)
    log = page.evaluate('window.__t')
    speaks = [t for k, t in log if k == 'speak']
    mics = [t for k, t in log if k == 'mic']
    ok('late Georgian voice: the translation is spoken once', len(speaks) == 1, str(log))
    ok('late Georgian voice: the next recording starts only after the speech started', bool(speaks) and mics[1] > speaks[0], str(log))
    page.click('#autoTalkBtn')  # עצירה
    ok('no JS errors (late voice in the conversation loop)', not errs, str(errs))
    ctx.close()


def section_16(b):
    # סקירה 16.12.2026: כיבוי "הקראה אוטומטית" בזמן שניסיון הקראה ממתין השאיר את "דברו" תקוע ל-30 שניות
    reset_state()
    init = WITH_KEY + GROQ_OFF + "localStorage.setItem('tvt_autotalk_loop','true'); localStorage.setItem('tvt_autoSpeak','1');"
    ctx, page, errs = new_page(b, init)
    page.select_option('#langA', 'he'); page.select_option('#langB', 'ka')
    if not page.is_checked('#autoSpeakToggle'): page.check('#autoSpeakToggle')
    page.evaluate("""() => {
      window.__voices = [{lang:'he-IL'},{lang:'en-US'}];
      window.__t = [];
      const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (...a) => { window.__t.push(['mic', performance.now()]); return g(...a); };
    }""")
    S['mm_map']['שלום לכולם'] = 'გამარჯობა ყველას'
    S['asr'].append({'language': 'hebrew', 'text': 'שלום לכולם'})
    page.click('#autoTalkBtn'); page.wait_for_timeout(600); say(page)
    page.wait_for_function("document.getElementById('outputA').textContent === 'გამარჯობა ყველას'", timeout=10000)
    t0 = page.evaluate('performance.now()')
    page.uncheck('#autoSpeakToggle')  # בתוך 0.65 שניות, כשניסיון ההקראה עוד ממתין
    try:
        page.wait_for_function("window.__t.filter(x => x[0] === 'mic').length >= 2", timeout=6000)
        waited = page.evaluate('window.__t.filter(x => x[0] === "mic")[1][1]') - t0
    except Exception:
        waited = None
    ok('turning auto-read off during a pending retry: the conversation goes on within 3 s', waited is not None and waited < 3000, str(waited))
    page.click('#autoTalkBtn')
    ok('no JS errors (auto-read off during a retry)', not errs, str(errs))
    ctx.close()


SECTIONS = [section_1, section_2, section_3, section_4, section_5, section_6, section_7, section_8, section_9, section_10, section_11, section_12, section_13, section_14, section_15, section_16]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, headless=True, args=['--no-sandbox'])
    only = os.environ.get('TVT_SECTIONS')  # למשל TVT_SECTIONS=3,9 להרצה של חלק מהסעיפים
    for fn in SECTIONS:
        if only and fn.__name__.split('_')[1] not in only.split(','): continue
        try: fn(b)
        except Exception as e:  # סעיף שנפל נרשם ככישלון, והסעיפים הבאים ממשיכים לרוץ
            ok(f'{fn.__name__} completed', False, f'{type(e).__name__}: {str(e).splitlines()[0][:160]}')
    b.close()

failed = [n for n, c in results if not c]
print(f"{len(results) - len(failed)}/{len(results)} passed. FAILED: {failed}")
sys.exit(1 if failed else 0)
