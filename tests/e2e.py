import os
import json, re, sys, subprocess, urllib.parse
from playwright.sync_api import sync_playwright
CHROME = os.environ.get('TVT_CHROME', '/usr/bin/google-chrome')  # נתיב הדפדפן; בלעדיו: ה-Chromium של Playwright
URL='http://localhost:8766/index.html'; OUT='tests/out'
errors=[]; results=[]
def ok(name, cond, extra=''):
    results.append((name,bool(cond))); print(('PASS' if cond else 'FAIL'), name, extra)

MOCK = """
(() => {
  window.__tvtSkipScriptCheck = true; // התרגום המדומה הוא "MM:<המקור>"
  window.__spoken=[];
  const synth={speaking:false,pending:false,
    getVoices(){return [{lang:'he-IL'},{lang:'en-US'},{lang:'ru-RU'}];},
    speak(u){window.__spoken.push({text:u.text,lang:u.lang});setTimeout(()=>{u.onstart&&u.onstart();u.onend&&u.onend();},5);},
    cancel(){},pause(){},resume(){},addEventListener(){}};
  Object.defineProperty(window,'speechSynthesis',{value:synth,configurable:true});
  window.SpeechSynthesisUtterance=function(t){this.text=t;};
  window.__srLang=null; window.__srMode='final';
  window.SpeechRecognition=window.webkitSpeechRecognition=function(){
    this.start=()=>{window.__srLang=this.lang;setTimeout(()=>{this.onstart&&this.onstart();
      setTimeout(()=>{
        const r=[Object.assign([{transcript:'איפה המלון שלי'}],{isFinal: window.__srMode==='final'})];
        this.onresult&&this.onresult({resultIndex:0,results:r}); this.onend&&this.onend();},60);},10);};
    this.stop=()=>{};
  };
})();
"""
CORS={'access-control-allow-origin':'*','content-type':'application/json'}
mm_calls=[]; lingva_calls=[]; google_calls=[]; mode={'mm':'ok','lingva':'ok','google':'fail'}
SW_VERSION=re.search(r"const VERSION = '([^']*)'", open('sw.js',encoding='utf-8').read()).group(1)
def mm(route):
    u=route.request.url; mm_calls.append(u)
    q=urllib.parse.parse_qs(urllib.parse.urlparse(u).query)
    text=q['q'][0]
    if mode['mm']=='ok':
        route.fulfill(status=200,headers=CORS,body=json.dumps({'responseData':{'translatedText':'MM:'+text},'responseStatus':200}))
    elif mode['mm']=='quota':
        route.fulfill(status=200,headers=CORS,body=json.dumps({'responseData':{'translatedText':'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY'},'responseStatus':429}))
    else: route.abort()
def google(route):
    google_calls.append(route.request.url)
    if mode['google']=='ok': route.fulfill(status=200,headers=CORS,body=json.dumps([['GG:ok','iw']]))
    else: route.abort()
def lingva(route):
    lingva_calls.append(route.request.url)
    if mode['lingva']=='ok': route.fulfill(status=200,headers=CORS,body=json.dumps({'translation':'LG:ok'}))
    else: route.abort()

with sync_playwright() as p:
    b=p.chromium.launch(executable_path=CHROME if os.path.exists(CHROME) else None,headless=True,args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,is_mobile=True,has_touch=True,locale='he-IL')
    ctx.add_init_script(MOCK)
    page=ctx.new_page()
    page.on('console',lambda m: errors.append(m.text) if m.type=='error' else None)
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route('https://api.mymemory.translated.net/**',mm)
    page.route('https://lingva.ml/**',lingva)
    page.route('https://clients5.google.com/**',google)
    page.route('https://lingva.lunar.icu/**',lambda r:r.abort())
    page.route('https://translate.plausibility.cloud/**',lambda r:r.abort())
    # המפה נפתחת בחלון חדש: היירוט ברמת ה-browser context חל גם עליו (page.route לא)
    maps_urls=[]
    ctx.route('https://www.google.com/maps/**',lambda r:(maps_urls.append(r.request.url),r.fulfill(status=200,body='maps')))

    page.goto(URL); page.wait_for_load_state('networkidle')
    page.screenshot(path=f'{OUT}/m1_home.png',full_page=True)
    ok('rtl+title','מתורגמן' in page.title() and page.evaluate('document.documentElement.dir')=='rtl')
    ok('23 languages per select', page.locator('#langA option').count()==23 and page.locator('#langB option').count()==23)
    ok('quick phrases = 12', page.locator('#quickPhrasesGrid button').count()==12)

    # תרגום מקלדת דרך MyMemory
    page.fill('#inputA','איפה אפשר לאכול ארוחת ערב טובה')
    page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.startsWith('MM:')")
    ok('typed translate via MyMemory', 'MM:איפה אפשר' in page.inner_text('#outputA'))
    page.wait_for_timeout(200)
    ok('TTS en-US', page.evaluate('window.__spoken')[-1]['lang']=='en-US')
    ok('history entry', page.locator('#historyList > div').count()==1)
    ok('langpair he|en', 'langpair=he%7Cen' in mm_calls[-1], mm_calls[-1][-60:])

    # מטמון: אותו משפט פעם שנייה לא פונה לרשת (חיכוך: משנים אות כדי לעקוף lastSource ומחזירים)
    n=len(mm_calls)
    page.fill('#inputA','משפט אחר לגמרי אחד'); page.click('#sendBtnA'); page.wait_for_timeout(300)
    page.fill('#inputA','איפה אפשר לאכול ארוחת ערב טובה'); page.click('#sendBtnA'); page.wait_for_timeout(300)
    ok('cache avoids repeat network call', len(mm_calls)==n+1, f'{len(mm_calls)-n} calls')

    # מכסה נגמרה -> Google עם iw (Lingva הוסר: כל השרתים שלו מתים)
    mode['mm']='quota'; mode['google']='ok'; lingva_calls.clear(); google_calls.clear()
    page.fill('#inputA','איפה אפשר לקנות מתנות לילדים'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent==='GG:ok'")
    ok('fallback to Google on quota', len(google_calls)>=1)
    ok('Google uses iw for Hebrew', 'sl=iw&tl=en' in google_calls[0], google_calls[0][:90])
    ok('Lingva is no longer called', len(lingva_calls)==0)
    ok('quota pauses MyMemory', page.evaluate("!!localStorage.getItem('tvt_mm_skip')"))
    n=len(mm_calls)
    page.fill('#inputA','משפט חדש בזמן שהמכסה נגמרה'); page.click('#sendBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent==='GG:ok'")
    ok('paused MyMemory skipped, Google backup used', len(mm_calls)==n and 'sl=iw&tl=en' in google_calls[-1], google_calls[-1][:90])
    mode['google']='fail'
    page.evaluate("localStorage.removeItem('tvt_mm_skip')")

    # כולם נפלו
    mode['mm']='fail'; mode['google']='fail'
    page.fill('#inputA','משפט שלא נשמר ולא בשיחון בכלל'); page.click('#sendBtnA')
    page.wait_for_function("!document.getElementById('statusBanner').classList.contains('hidden') && document.getElementById('statusBannerText').textContent.includes('לא זמינים')", timeout=15000)
    ok('error banner when all providers fail','לא זמינים' in page.inner_text('#statusBannerText'))
    ok('failed output clears last translation', page.evaluate("document.getElementById('outputA').textContent")=='שגיאה בתרגום.')
    page.click('#dismissBannerBtn')
    mode['mm']='ok'; mode['lingva']='ok'

    # מיקרופון (final) בלי תרגום אוטומטי
    page.click('#micBtnA'); page.wait_for_timeout(400)
    ok('STT he-IL', page.evaluate('window.__srLang')=='he-IL')
    ok('mic text in input, no auto-translate', page.input_value('#inputA')=='איפה המלון שלי' and 'נקלט' in page.inner_text('#interimA'))
    ok('mic button reset after end','mic-listening' not in page.get_attribute('#micBtnA','class'))
    # עם תרגום אוטומטי
    page.check('#autoTranslateOnStop'); page.click('#micBtnA')
    page.wait_for_function("document.getElementById('outputA').textContent.includes('איפה המלון')")
    ok('mic + auto translate', True)
    # עם תוצאה זמנית בלבד (Gemini fallback)
    page.evaluate("window.__srMode='interim'")
    page.fill('#inputA',''); page.click('#micBtnA'); page.wait_for_timeout(500)
    ok('interim-only result still captured', page.input_value('#inputA')=='איפה המלון שלי')
    page.uncheck('#autoTranslateOnStop')

    # שיחון אופליין למשפט מהיר + שפה ללא שיחון
    page.select_option('#langB','es')
    page.click('#quickPhrasesGrid button >> nth=0'); page.wait_for_timeout(400)
    ok('quick phrase he->es goes through network', any('langpair=he%7Ces' in c for c in mm_calls), str(mm_calls[-2:])[-90:])
    page.select_option('#langA','es'); page.select_option('#langB','he')
    n=len(mm_calls)
    page.click('#quickPhrasesGrid button >> nth=0'); page.wait_for_timeout(300)
    ok('es->he quick phrase uses English source, offline phrasebook', page.inner_text('#outputA')=='שלום' and len(mm_calls)==n, page.inner_text('#outputA'))
    page.select_option('#langA','he'); page.select_option('#langB','ru')
    page.click('#quickPhrasesGrid button >> nth=6'); page.wait_for_timeout(250)
    ok('Russian phrase + ru-RU voice', page.inner_text('#outputA')=='Где туалет?' and page.evaluate('window.__spoken')[-1]['lang']=='ru-RU')

    # עוד משפטים
    page.click('#moreToggleBtn')
    ok('more phrases opens', not page.locator('#morePhrases').evaluate("e=>e.classList.contains('hidden')") and page.locator('#morePhrases button').count()>=25)
    page.screenshot(path=f'{OUT}/m2_more.png',full_page=True)
    page.click('#moreToggleBtn')

    # מלון
    page.select_option('#langA','he'); page.select_option('#langB','en')
    page.fill('#hotelInput','Hilton Tel Aviv'); page.click('#hotelGoBtn'); page.wait_for_timeout(300)
    ok('hotel he->en template + address', page.inner_text('#outputA')=='Please take me to this address: Hilton Tel Aviv', page.inner_text('#outputA'))
    ok('hotel opens big text for the driver', page.is_visible('#bigTextModal') and 'Hilton' in page.inner_text('#bigTextContent'))
    page.click('#bigTextCloseBtn')
    page.select_option('#langB','es'); page.click('#hotelGoBtn'); page.wait_for_timeout(500)
    ok('hotel to Spanish: translated template + untouched hotel name', page.inner_text('#outputA').endswith('Hilton Tel Aviv') and page.inner_text('#outputA').startswith('MM:'), page.inner_text('#outputA'))
    page.click('#bigTextCloseBtn')
    page.select_option('#langA','es'); page.select_option('#langB','en'); page.click('#hotelGoBtn'); page.wait_for_timeout(400)
    ok('hotel works when speaker A is not Hebrew', page.inner_text('#outputA')=='Please take me to this address: Hilton Tel Aviv')
    page.click('#bigTextCloseBtn')
    page.select_option('#langA','he'); page.select_option('#langB','en')
    def open_map():
        with ctx.expect_page() as pop:
            page.click('#hotelMapBtn')
        pop.value.wait_for_url('**/maps/search/**', timeout=8000)  # מחכים לכתובת המפה לפני הבדיקה
        url=pop.value.url; pop.value.close()
        return url, urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get('query',[''])[0]
    url,q=open_map()
    ok('maps opens with query', 'maps/search' in url and q=='Hilton Tel Aviv' and 'Hilton%20Tel%20Aviv' in url, url)
    addr='מלון דן, הירקון 99 תל אביב · სასტუმრო რუსთაველი 12'
    page.fill('#hotelInput',addr)
    url,q=open_map()
    ok('maps query keeps spaces and non-Latin letters exactly', q==addr and '%20' in url and ' ' not in url, url)
    ok('maps request intercepted at context level', len(maps_urls)>=2, str(len(maps_urls)))
    page.fill('#hotelInput','Hilton Tel Aviv')

    # פנים-אל-פנים והגדלה
    page.click('#flipModeBtn')
    ok('face-to-face', 'face-to-face-flip' in page.get_attribute('#panelB','class') and 'פעיל' in page.inner_text('#flipModeLabel'))
    ok('face-to-face: each side gets its own translation', page.evaluate("document.getElementById('panelB').contains(document.getElementById('outBoxA')) && document.getElementById('panelA').contains(document.getElementById('outBoxB'))"))
    ok('face-to-face: speaker B side in English', page.inner_text('#micLabelB')=='Tap and speak' and page.inner_text('#titleB')=='Speaker B', page.inner_text('#micLabelB'))
    ok('face-to-face: turn bar and history hidden', not page.is_visible('#turnSection') and not page.is_visible('#historySection'))
    page.evaluate("document.getElementById('switchTurnBtn').click()")
    ok('flip survives turn switch','face-to-face-flip' in page.get_attribute('#panelB','class'))
    page.screenshot(path=f'{OUT}/m3_face.png')
    page.click('#flipModeBtn')
    ok('normal mode restores layout and Hebrew', page.evaluate("document.getElementById('panelA').contains(document.getElementById('outBoxA'))") and page.inner_text('#micLabelB')=='לחץ לדיבור (דובר ב׳)')
    page.click('#bigTextBtnA'); page.wait_for_selector('#bigTextModal:not(.hidden)')
    ok('big text modal shows translation', 'Hilton' in page.inner_text('#bigTextContent'))
    page.screenshot(path=f'{OUT}/m4_big.png')
    page.click('#bigTextCloseBtn')

    # הגדרות + אימייל
    page.click('#settingsBtn'); page.wait_for_selector('#settings[open]')
    info=page.inner_text('#voiceInfo')
    ok('settings voice info', 'עברית: ✓' in info and 'רומנית: ✗' in info, info[:70])
    page.fill('#optEmail','meni@example.com')
    ok('email status shows saved','נשמר' in page.inner_text('#emailStatus'))
    page.screenshot(path=f'{OUT}/m5_settings.png')
    page.click('#closeSettings')
    page.fill('#inputA','משפט עם אימייל להגדלת מכסה'); page.click('#sendBtnA'); page.wait_for_timeout(400)
    ok('email sent as de=', 'de=meni%40example.com' in mm_calls[-1], mm_calls[-1][-50:])

    # העדפות נשמרות
    page.select_option('#langB','ja'); page.uncheck('#autoSpeakToggle')
    page.reload(); page.wait_for_load_state('networkidle')
    ok('prefs persist', page.input_value('#langB')=='ja' and page.input_value('#hotelInput')=='Hilton Tel Aviv' and not page.is_checked('#autoSpeakToggle'))
    page.select_option('#langB','en'); page.check('#autoSpeakToggle')

    # SW + אופליין
    page.wait_for_function("navigator.serviceWorker.ready.then(()=>true)")
    page.reload(); page.wait_for_load_state('networkidle')
    ok('SW controlling', page.evaluate("!!navigator.serviceWorker.controller"))
    cached=page.evaluate(f"caches.open('{SW_VERSION}').then(c=>c.keys()).then(k=>k.map(r=>new URL(r.url).pathname.split('/').pop()||'/'))")
    need={'index.html','manifest.json','styles.css','app.js','languages.js','phrasebook.js','translate.js','speech.js','ui-strings.js','icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png'}
    ok('all assets cached', need<=set(cached), str(sorted(need-set(cached))))
    ctx.set_offline(True)
    page.reload(); page.wait_for_load_state('domcontentloaded')
    ok('offline reload works', 'מתורגמן' in page.inner_text('h1'))
    page.wait_for_function("!document.getElementById('statusBanner').classList.contains('hidden')")
    ok('offline banner shown','אין חיבור' in page.inner_text('#statusBannerText'))
    page.fill('#inputA','איפה השירותים?'); page.click('#sendBtnA'); page.wait_for_timeout(300)
    ok('phrasebook text translates offline', page.inner_text('#outputA')=='Where is the restroom?', page.inner_text('#outputA'))
    page.click('#quickPhrasesGrid button >> nth=1'); page.wait_for_timeout(200)
    ok('quick phrase offline', page.inner_text('#outputA')=='Thank you very much')
    page.fill('#inputA','משפט חדש שאינו בשיחון'); page.click('#sendBtnA'); page.wait_for_timeout(300)
    ok('offline unknown text -> friendly message','בלי רשת' in page.inner_text('#statusBannerText'), page.inner_text('#statusBannerText')[:50])
    page.screenshot(path=f'{OUT}/m6_offline.png')

    # דסקטופ
    ctx.set_offline(False)
    d=b.new_context(viewport={'width':1280,'height':800}); d.add_init_script(MOCK); dp=d.new_page()
    dp.goto(URL); dp.wait_for_load_state('networkidle'); dp.screenshot(path=f'{OUT}/d1_desktop.png')
    b.close()

stamp=subprocess.run([sys.executable,'tools/stamp-sw.py','--check'],capture_output=True,text=True)
ok('sw.js VERSION matches files', stamp.returncode==0, stamp.stdout.strip())
real=[e for e in errors if 'Failed to load resource' not in e and 'ERR_FAILED' not in e and 'net::' not in e]
ok('no JS errors', not real, str(real))
fails=[r[0] for r in results if not r[1]]
print('\nFAILED:',fails); sys.exit(1 if fails else 0)
