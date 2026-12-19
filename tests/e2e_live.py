"""Browser tests for the experimental live voice translation (js/live.js, js/live-ui.js).
Needs a server: python3 -m http.server 8766 (from the repo root), then: python3 tests/e2e_live.py
Real Chrome with a fake microphone (--use-fake-device-for-media-stream), so the real audio path runs:
AudioContext, the AudioWorklet loaded from a Blob, downsampling to 16kHz and PCM encoding.
Only Google's WebSocket server is fake. These tests say nothing about the real Gemini translation.
Browser: TVT_CHROME=/path/to/chrome (default /usr/bin/google-chrome, else Playwright's own Chromium).
"""
import base64, json, os, sys
from playwright.sync_api import sync_playwright

URL = 'http://localhost:8766/index.html'
CHROME = os.environ.get('TVT_CHROME', '/usr/bin/google-chrome')
results = []
def ok(name, cond, extra=''):
    results.append((name, bool(cond))); print(('PASS' if cond else 'FAIL'), name, extra)

GKEY = 'AQ.' + 'Ab8RN6x_y-z' * 4
# שרת Google מדומה בתוך הדף. window.__plan מחליט מה קורה לכל חיבור.
FAKE_WS = r"""
(() => {
  window.__ws = []; window.__plan = () => 'ok';
  const Real = window.WebSocket;
  class FakeWS {
    constructor(url) {
      if (!String(url).includes('generativelanguage.googleapis.com')) return new Real(url);
      this.url = String(url); this.readyState = 0; this.sent = []; this.binaryType = 'blob'; window.__ws.push(this);
      setTimeout(() => { this.readyState = 1; this.onopen && this.onopen(); }, 5);
    }
    send(x) {
      const d = JSON.parse(x); this.sent.push(d);
      if (d.setup) { const a = window.__plan(this.url, d.setup); setTimeout(() => a === 'ok' ? this.msg({ setupComplete: {} }) : this.end(a.code, a.reason), 10); }
    }
    msg(d) { const buf = new TextEncoder().encode(JSON.stringify(d)).buffer; this.onmessage && this.onmessage({ data: this.binaryType === 'arraybuffer' ? buf : new Blob([buf]) }); }
    end(code, reason = '') { if (this.readyState === 3) return; this.readyState = 3; this.onclose && this.onclose({ code, reason }); }
    close(code = 1005) { this.end(code, ''); }
  }
  window.WebSocket = FakeWS;
})();
"""
PCM_SILENCE = base64.b64encode(b'\x00\x00' * 2400).decode()

def new_page(b, init='', width=390):
    ctx = b.new_context(viewport={'width': width, 'height': 844}, is_mobile=True, has_touch=True, service_workers='block', locale='he-IL', permissions=['microphone'])
    ctx.add_init_script(init + FAKE_WS)
    ctx.route('https://**', lambda r: r.abort())  # שום בקשה החוצה
    page = ctx.new_page()
    errs = []; page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(URL); page.wait_for_load_state('networkidle')
    return ctx, page, errs

WITH_GEMINI = f"if (!localStorage.getItem('tvt_gemini_key')) localStorage.setItem('tvt_gemini_key','{GKEY}');"
FAST = "if (!localStorage.getItem('tvt_live_mode')) localStorage.setItem('tvt_live_mode','fast');"
# מיקרופון שנשלט מהבדיקה: צליל כש-window.__talk=true, שקט כשהוא false. עובר במסלול הקול האמיתי של Chrome.
TONE_MIC = r"""
(() => {
  window.__talk = false;
  navigator.mediaDevices.getUserMedia = async () => {
    const ac = new AudioContext(); const osc = ac.createOscillator(); const g = ac.createGain(); const dst = ac.createMediaStreamDestination();
    osc.frequency.value = 220; g.gain.value = 0; osc.connect(g); g.connect(dst); osc.start(); await ac.resume();
    setInterval(() => { g.gain.value = window.__talk ? 0.5 : 0; }, 20);
    return dst.stream;
  };
})();
"""

def section_1(b):
    ctx, page, errs = new_page(b)
    ok('entry: live section is on the main screen', page.is_visible('#liveSection') and '(ניסיוני)' in page.inner_text('#liveSection'))
    page.click('#liveOpenBtn')
    ok('open: full-screen window, key hint shown without a Gemini key', page.is_visible('#liveModal') and page.is_visible('#liveKeyHint'))
    page.click('#liveMeBtn')
    page.wait_for_timeout(200)
    ok('no key: clear message, nothing sent to Google', 'מפתח Gemini' in page.inner_text('#liveStatus') and page.evaluate('window.__ws.length') == 0)
    page.click('#liveKeyBtn')
    ok('key button opens settings at the Gemini key', page.evaluate("document.getElementById('settings').open") and page.evaluate("document.activeElement && document.activeElement.id") == 'optGeminiKey')
    page.fill('#optGeminiKey', GKEY)
    page.click('#closeSettings')
    page.wait_for_timeout(300)
    ok('after saving a key in settings the hint goes away', not page.is_visible('#liveKeyHint'))
    page.go_back(); page.wait_for_timeout(300)
    ok('phone back button closes the window, the app stays', not page.is_visible('#liveModal') and page.url.endswith('index.html'))
    ok('no page errors', not errs, errs)
    ctx.close()

def section_2(b):
    ctx, page, errs = new_page(b, WITH_GEMINI + FAST)
    page.click('#liveOpenBtn')
    page.click('#liveMeBtn')
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('דבר עכשיו')", timeout=8000)
    ws = page.evaluate("({url: window.__ws[0].url, setup: window.__ws[0].sent[0].setup})")
    ok('me: connects with gemini-4-live-translate, target English', ws['setup']['model'] == 'models/gemini-4-live-translate' and ws['setup']['generationConfig']['translationConfig']['targetLanguageCode'] == 'en', json.dumps(ws['setup'])[:160])
    ok('me: the button turns into stop', page.inner_text('#liveMeBtn [data-role=label]').strip() == '⏹ עצור' and page.get_attribute('#liveMeBtn', 'aria-pressed') == 'true')
    # המיקרופון המדומה של Chrome: בדיקה שהקול האמיתי עובר את כל הדרך
    page.wait_for_function("window.__ws[0].sent.filter(m => m.realtimeInput).length >= 5", timeout=8000)
    chunks = page.evaluate("window.__ws[0].sent.filter(m => m.realtimeInput).slice(0, 5).map(m => ({mime: m.realtimeInput.audio.mimeType, n: atob(m.realtimeInput.audio.data).length}))")
    ok('real audio path: worklet -> 16kHz PCM chunks of ~100ms', all(c['mime'] == 'audio/pcm;rate=16000' and 3000 <= c['n'] <= 3400 for c in chunks), chunks)
    rate = page.evaluate("""(async () => { const w = window.__ws[0]; const t0 = performance.now(); const n0 = w.sent.length; await new Promise(r => setTimeout(r, 2000));
        const bytes = w.sent.slice(n0).filter(m => m.realtimeInput).reduce((s, m) => s + atob(m.realtimeInput.audio.data).length, 0);
        return bytes / 2 / ((performance.now() - t0) / 1000); })()""")
    ok('real audio path: about 16000 samples per second (not too fast/slow)', 13500 < rate < 18500, rate)
    # הצליל של המיקרופון המדומה מגיע בפעימות, אז מחכים לפעימה
    moved = page.evaluate("""() => new Promise(r => { const t0 = Date.now(); (function f() { const w = parseFloat(document.getElementById('liveMeterBar').style.width) || 0;
        if (w > 0) r(w); else if (Date.now() - t0 > 3000) r(0); else setTimeout(f, 30); })(); })""")
    ok('meter moves with the fake mic tone', moved > 0, moved)
    # תשובה מהשרת: תמלול + קול
    page.evaluate("""w => { const s = window.__ws[0];
        s.msg({ serverContent: { inputTranscription: { text: 'שלום, ' } } });
        s.msg({ serverContent: { inputTranscription: { text: 'כמה זה עולה?' } } });
        s.msg({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: '%s' } }] }, outputTranscription: { text: 'Hello, how much ' } } });
        s.msg({ serverContent: { outputTranscription: { text: 'is it?' }, turnComplete: true } }); }""" % PCM_SILENCE)
    page.wait_for_timeout(200)
    rows = page.evaluate("[...document.querySelectorAll('#liveRows [data-role=tr]')].map(p => ({tr: p.textContent, src: p.nextElementSibling.textContent}))")
    ok('row: translation big, original small, joined from pieces', rows == [{'tr': 'Hello, how much is it?', 'src': 'שלום, כמה זה עולה?'}], rows)
    ok('row: tagged with the direction (arrow points from speaker to language in RTL)', 'אני ← אנגלית' in page.inner_text('#liveRows'))
    # עצירה רכה: המיקרופון נסגר מיד, סוף התרגום עוד מגיע, ואז החיבור נסגר
    page.click('#liveMeBtn')
    page.wait_for_timeout(150)
    ok('stop: button back to start at once, stream-end sent', 'אני מדבר' in page.inner_text('#liveMeBtn') and page.evaluate("window.__ws[0].sent.some(m => m.realtimeInput && m.realtimeInput.audioStreamEnd)"))
    n = page.evaluate("window.__ws[0].sent.length"); page.wait_for_timeout(500)
    ok('stop: no more audio is sent', page.evaluate("window.__ws[0].sent.length") == n)
    page.evaluate("() => { const s = window.__ws[0]; s.msg({ serverContent: { inputTranscription: { text: 'ועוד משהו' } } }); s.msg({ serverContent: { outputTranscription: { text: 'And one more thing' }, turnComplete: true } }); }")
    page.wait_for_timeout(150)
    ok('stop: a translation that arrives after the tap is still shown', 'And one more thing' in page.inner_text('#liveRows'))
    page.wait_for_function("window.__ws[0].readyState === 3", timeout=6000)
    ok('stop: socket closed after the last translation', True)
    # הצד השני -> עברית
    page.click('#liveThemBtn')
    page.wait_for_function("window.__ws.length === 2 && document.getElementById('liveStatus').textContent.includes('דבר עכשיו')", timeout=8000)
    ok('them: new connection with target Hebrew', page.evaluate("window.__ws[1].sent[0].setup.generationConfig.translationConfig.targetLanguageCode") == 'he')
    # מעבר ישיר לכיוון השני בלי לעצור
    page.click('#liveMeBtn')
    page.wait_for_function("window.__ws.length === 3", timeout=8000)
    page.wait_for_function("window.__ws[1].readyState === 3", timeout=6000)
    ok('switching sides: old connection finishes and closes, new one opens', page.evaluate("window.__ws[1].sent.some(m => m.realtimeInput && m.realtimeInput.audioStreamEnd)"))
    page.wait_for_timeout(300)
    # ניתוק באמצע
    page.evaluate("window.__ws[2].end(1011, 'Internal error')")
    page.wait_for_timeout(200)
    ok('drop mid-session: message + buttons reset', 'נותק' in page.inner_text('#liveStatus') and page.get_attribute('#liveMeBtn', 'aria-pressed') == 'false')
    diag = page.evaluate("document.getElementById('liveDiagText').textContent")
    ok('technical details show model, auth and close code', 'gemini-4-live-translate' in diag and 'auth: key' in diag and '1011' in diag, diag)
    page.click('#liveCopyBtn')
    page.click('#liveClearBtn')
    ok('clear: rows gone, empty note back', page.locator('#liveRows [data-role=tr]').count() == 0 and page.is_visible('#liveEmpty'))
    ok('no page errors', not errs, errs)
    ctx.close()

def section_3(b):
    # מפתח לא מתקבל בחיבור ישיר -> מפתח זמני (בקשת auth_tokens מדומה)
    ctx, page, errs = new_page(b, WITH_GEMINI + FAST + "localStorage.removeItem('tvt_live_auth');")
    calls = []
    def tok(route):
        calls.append({'headers': route.request.headers, 'body': json.loads(route.request.post_data or '{}'), 'url': route.request.url})
        route.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'}, body=json.dumps({'name': 'auth_tokens/xyz'}))
    ctx.route('https://generativelanguage.googleapis.com/v1beta/auth_tokens', tok)
    page.evaluate("() => { window.__plan = url => url.includes('?key=') ? { code: 1007, reason: 'API key not valid. Please pass a valid API key.' } : 'ok'; }")
    page.click('#liveOpenBtn'); page.click('#liveMeBtn')
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('דבר עכשיו')", timeout=8000)
    ok('auth fallback in the browser: token request with the key in a header', len(calls) == 1 and calls[0]['headers'].get('x-goog-api-key') == GKEY and GKEY not in calls[0]['url'])
    ok('auth fallback: second socket uses the token', 'BidiGenerateContentConstrained?access_token=auth_tokens%2Fxyz' in page.evaluate("window.__ws[1].url"))
    page.click('#liveMeBtn')
    # מכסה מלאה
    page.evaluate("() => { window.__plan = () => ({ code: 1011, reason: 'You exceeded your current quota' }); }")
    page.click('#liveThemBtn')
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('המכסה')", timeout=8000)
    ok('quota: Hebrew message, buttons reset', page.get_attribute('#liveThemBtn', 'aria-pressed') == 'false')
    ok('no page errors', not errs, errs)
    ctx.close()

def section_4(b):
    # מסך צר (360px): בלי גלילה הצידה, והכפתורים לא נחתכים
    ctx, page, errs = new_page(b, WITH_GEMINI, width=360)
    ok('main screen 360px: no sideways scroll', page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"))
    page.click('#liveOpenBtn')
    over = page.evaluate("[...document.querySelectorAll('#liveModal button, #liveModal p, #liveModal h2')].filter(e => e.offsetParent && e.getBoundingClientRect().right > window.innerWidth + 1).map(e => e.id || e.tagName)")
    ok('live window 360px: nothing sticks out', not over and page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), over)
    h = page.evaluate("document.getElementById('liveMeBtn').getBoundingClientRect().height")
    ok('buttons are big enough to tap (44px+)', h >= 44, h)
    page.screenshot(path='tests/out/live-360.png') if os.path.isdir('tests/out') else None
    # מסך נמוך עם "פרטים טכניים" פתוחים: אפשר לגלול עד הסוף
    page.set_viewport_size({'width': 360, 'height': 560})
    page.evaluate("() => { document.querySelector('#liveModal details').open = true; document.getElementById('liveDiagText').textContent = 'x\\n'.repeat(30); }")
    page.evaluate("() => { const b = document.getElementById('liveBody'); b.scrollTop = b.scrollHeight; }")
    bottom = page.evaluate("() => { const ps = document.querySelectorAll('#liveBody > p'); return ps[ps.length - 1].getBoundingClientRect().bottom; }")
    ok('low screen + details open: window scrolls, the last note is reachable', bottom <= 560 + 1, bottom)
    page.set_viewport_size({'width': 360, 'height': 844})
    # מצב פנים-אל-פנים מסתיר את הכניסה, כמו את שאר הכלים
    page.click('#liveCloseBtn')
    page.click('#flipModeBtn')
    ok('face-to-face mode hides the entry like the other tools', not page.is_visible('#liveSection'))
    ok('no page errors', not errs, errs)
    ctx.close()


def section_5(b):
    # משפט שלם (ברירת המחדל), עם מיקרופון שנשלט מהבדיקה
    ctx, page, errs = new_page(b, WITH_GEMINI + TONE_MIC)
    page.click('#liveOpenBtn')
    ok('mode: "full sentence" is the default, with an explanation', page.get_attribute('#liveModeSentence', 'aria-pressed') == 'true' and 'שנייה של שקט' in page.inner_text('#liveModeHint'))
    page.click('#liveMeBtn')
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('מקשיב')", timeout=8000)
    ok('sentence: status says listening', True)
    page.wait_for_timeout(600)
    audio = "() => window.__ws[0].sent.filter(m => m.realtimeInput && m.realtimeInput.audio)"
    loud = "m => { const b = atob(m.realtimeInput.audio.data); let mx = 0; for (let i = 1; i < b.length; i += 2) mx = Math.max(mx, Math.abs((b.charCodeAt(i) << 24) >> 24)); return mx > 8; }"
    page.evaluate("window.__talk = true")
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('שומע')", timeout=4000)
    ok('sentence: talking -> "hearing"', True)
    page.wait_for_timeout(1500)
    loud_while_talking = page.evaluate(f"({audio})().filter({loud}).length")
    ok('sentence: voice is held while talking (not sent yet)', loud_while_talking == 0, loud_while_talking)
    page.evaluate("window.__talk = false")
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('מתרגם')", timeout=4000)
    page.wait_for_timeout(800)
    loud_after = page.evaluate(f"({audio})().filter({loud}).length")
    ok('sentence: after 1s of silence the whole sentence is sent (~1.5s of voice)', 12 <= loud_after <= 20, loud_after)
    page.evaluate("""() => { const s = window.__ws[0]; const pcm = btoa(String.fromCharCode(...new Uint8Array(9600)));
        s.msg({ serverContent: { inputTranscription: { text: 'משפט שלם' } } });
        s.msg({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: pcm } }] }, outputTranscription: { text: 'A full sentence.' } } });
        s.msg({ serverContent: { turnComplete: true } }); }""")
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('משמיע')", timeout=3000)
    ok('sentence: translation plays -> "playing"', 'A full sentence.' in page.inner_text('#liveRows'))
    page.wait_for_function("document.getElementById('liveStatus').textContent.includes('מקשיב')", timeout=4000)
    ok('sentence: after playing, back to listening', True)
    diag = page.evaluate("document.getElementById('liveDiagText').textContent")
    ok('sentence: technical details show mode, bursts and the 24kHz player', 'mode: sentence' in diag and 'bursts 1' in diag and 'play: 24000Hz' in diag, diag)
    # מעבר ל"מהיר" באמצע: החיבור מתחלף מיד
    page.click('#liveModeFast')
    page.wait_for_function("window.__ws.length === 2 && document.getElementById('liveStatus').textContent.includes('דבר עכשיו')", timeout=8000)
    ok('switching to fast mid-session reconnects in fast mode, same side', page.get_attribute('#liveModeFast', 'aria-pressed') == 'true' and page.get_attribute('#liveMeBtn', 'aria-pressed') == 'true' and page.evaluate("localStorage.getItem('tvt_live_mode')") == 'fast')
    page.click('#liveMeBtn')
    ok('no page errors', not errs, errs)
    ctx.close()

SECTIONS = [section_1, section_2, section_3, section_4, section_5]

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None, headless=True,
                          args=['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
    for fn in SECTIONS:
        try: fn(b)
        except Exception as e:
            ok(f'{fn.__name__} completed', False, f'{type(e).__name__}: {str(e).splitlines()[0][:200]}')
    b.close()

failed = [n for n, c in results if not c]
print(f"{len(results) - len(failed)}/{len(results)} passed. FAILED: {failed}")
sys.exit(1 if failed else 0)
