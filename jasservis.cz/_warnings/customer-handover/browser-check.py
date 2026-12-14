"""Local-only browser and QR checks, using temporary fake users and speech."""
from pathlib import Path
import tempfile, shutil, sys, time
import os, ssl, urllib.request, socket
from websockets.sync.client import connect
import ctypes as c, numpy as np,subprocess,json
z=c.CDLL('libzbar.so.0')
for name in ['zbar_image_scanner_create','zbar_image_create','zbar_image_first_symbol']:getattr(z,name).restype=c.c_void_p
z.zbar_symbol_get_data.restype=c.c_char_p
scan=c.c_void_p(z.zbar_image_scanner_create())
def read(buf):
 buf=np.ascontiguousarray(buf,dtype=np.uint8)
 img=c.c_void_p(z.zbar_image_create())
 z.zbar_image_set_format(img,int.from_bytes(b'Y800','little'))
 z.zbar_image_set_size(img,buf.shape[1],buf.shape[0])
 z.zbar_image_set_data(img,buf.ctypes.data_as(c.c_void_p),buf.size,None)
 rc=z.zbar_scan_image(scan,img)
 if rc<1:raise ValueError('unreadable')
 result=z.zbar_symbol_get_data(c.c_void_p(z.zbar_image_first_symbol(img))).decode()
 z.zbar_image_destroy(img)
 return result

base=Path(__file__).resolve().parent
stub="""
window.lastSpeech=''; window.playing=false;
class FakeRecognition {
  start(){window.recording=this;this.onstart()}
  stop(){this.onend()}
  abort(){window.recording=null}
}
window.SpeechRecognition=FakeRecognition;
window.SpeechSynthesisUtterance=class {constructor(text){this.text=text}};
Object.defineProperty(window,'speechSynthesis',{value:{
  speak(u){window.lastSpeech=u.text;window.playing=true;window.spokenLang=u.lang},
  cancel(){window.playing=false}
}});
"""

def run(tmp,proc):
    cfg=json.loads(proc.stdout.readline())
    origin=cfg['origin']
    def fixture(path='/test-fixture'):
        r=urllib.request.Request(origin+path,headers={'authorization':cfg['auth']})
        return urllib.request.urlopen(r,context=ssl._create_unverified_context()).read()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        port=sock.getsockname()[1]
    if os.getenv('QT_LOCAL_RENDER'):
        env=dict(os.environ,QTWEBENGINE_REMOTE_DEBUGGING='127.0.0.1:'+str(port))
        cmd=['bash',os.environ['QT_LOCAL_RENDER'],'390','840','qr-start.html','qr-test.png']
    else:
        env=os.environ
        cmd=[shutil.which('chromium') or 'google-chrome','--headless','--disable-gpu',
            '--ignore-certificate-errors','--remote-debugging-address=127.0.0.1',
            '--remote-debugging-port='+str(port),'--user-data-dir='+str(tmp/'profile'),'about:blank']
    browser=subprocess.Popen(cmd,env=env,start_new_session=True,stderr=subprocess.DEVNULL)
    try:
        for i in range(50):
            try:
                tabs=json.load(urllib.request.urlopen('http://127.0.0.1:'+str(port)+'/json/list'))
                addr=next(t['webSocketDebuggerUrl'] for t in tabs if t['type']=='page')
                break
            except Exception:time.sleep(.1)
        else: raise RuntimeError('Local browser unavailable')
        with connect(addr,max_size=10**7,ping_interval=None) as ws:
            check(ws,origin,cfg,fixture)
    finally:
        try: os.killpg(browser.pid,15)
        except ProcessLookupError: pass
        browser.wait()

def check(ws,origin,cfg,fixture):
    counter=0
    errors=[]
    posts=[]
    def cdp(method,**params):
        nonlocal counter
        counter+=1
        ws.send(json.dumps(dict(id=counter,method=method,params=params)))
        while True:
            r=json.loads(ws.recv(timeout=10))
            if r.get('method')=='Runtime.exceptionThrown':
                errors.append(r['params']['exceptionDetails'].get('exception',{}).get('description','error'))
            if r.get('method')=='Network.requestWillBeSent':
                req=r['params']['request']
                if req['method']=='POST':posts.append(req.get('postData'))
            if r.get('id')==counter:
                if 'error' in r: raise RuntimeError(r['error'])
                return r['result']
    def js(code):
        value=cdp('Runtime.evaluate',expression=code,returnByValue=True,awaitPromise=True,userGesture=True)
        if 'exceptionDetails' in value:raise RuntimeError(value['result'].get('description'))
        return value['result'].get('value')
    def wait(code,timeout=5):
        start=time.monotonic()
        while time.monotonic()-start<timeout:
            try:
                if js("!!("+code+")"):return
            except RuntimeError:pass
            time.sleep(.06)
        raise AssertionError((code,errors,js("document.querySelector('#advisor')?.innerText.slice(0,360) || document.body.innerText.slice(0,320)")))
    def setcookie(name,value):
        assert cdp('Network.setCookie',url=origin+'/',name=name,value=value,secure=True,httpOnly=True,path='/',sameSite='Strict')['success']
    def nav(url):
        cdp('Page.navigate',url=url)
    def click(selector):
        js('document.querySelector('+json.dumps(selector)+').click()')
    def width(w):
        cdp('Emulation.setDeviceMetricsOverride',width=w,height=850,deviceScaleFactor=1,mobile=False)
        wait('innerWidth==='+str(w)+' && document.documentElement.scrollWidth <= innerWidth+1')
    cdp('Network.enable');cdp('Page.enable');cdp('Runtime.enable')
    print(js('navigator.userAgent'))
    # Read only the four synthetic files. Run the existing field comparison
    # separately in the browser so XML parsing uses a real DOMParser.
    demo=base/'../../sprava-ukazka/import'
    extracted=subprocess.check_output(['node','--input-type=module','-e',"""
        import {readPDF} from './reader.mjs';
        import {readFileSync} from 'node:fs';
        const docs={};
        for(const [name,invoice] of [['faktura',true],['servis',false],['rozpor',true],['jiny-vuz',false]]){
          const bytes=readFileSync('vzory/'+name+'.pdf');
          docs[name]=await readPDF(new Blob([bytes]),invoice);
          if(!docs[name].text.includes('Fiktivní vzor'))throw Error('Use demo files only');
          await import('node:assert/strict').then(m=>m.rejects(readPDF(new Blob([bytes]),!invoice)));
        }
        console.log(JSON.stringify(docs));
    """],cwd=demo,text=True)
    parsed=json.loads(extracted)
    results=js('(()=>{'+(demo/'porovnani.js').read_text()+'\nconst t='+json.dumps(parsed)+r"""
      const a=t.faktura,b=t.servis;
      const changed=(find,to)=>({...b,text:b.text.replace(find,to)});
      const cases=[
        [a,b],[a,null,true],[a,null],[a,b,true],[a,t['jiny-vuz']],[t.rozpor,b],
        [{...a,xml:''},b],[{...a,text:a.text.replace('firma 52','firma 521')},b],
        [a,changed('42350 km','42355 km')],[a,changed('80000052','80000053')],
        [a,changed('2026-10-12','2026-10-13')],[a,changed('2026-10-12','2026-02-31')],
        [a,changed('TMBTEST','TMBTESI')],[a,changed('TMBTEST','TMBTESQ')],
        [a,changed('TMBTEST','TMBTESO')],[a,{text:b.text+'\nVIN TMBTEST0000000002'}],
        [{...a,xml:a.xml.replace('<DocumentType>1','<DocumentType>2')},b]
      ];
      return cases.map(args=>{
        try {return ImportCheck.compare(...args).issues.map(i=>i.key).join('|')||'ok';}
        catch(e){return 'hold';}
      });
    })()""")
    assert results==['ok','ok','hold','hold','vin','amount','hold','recipient','km','id','date',
                     'hold','hold','hold','hold','hold','hold'],results
    print('OK 17 invoice/DSP checks and 4 wrong file types')
    setcookie('__Host-fixture',cfg['auth'])
    name,value=json.loads(fixture())['staffCookie'].split('=')
    setcookie(name,value)
    nav(origin+'/predani/')
    wait("document.querySelector('details input[name=confirm]')")
    assert js("document.body.innerText.includes('Čeká na kontrolu') && document.body.innerText.includes('TEST-HOLD')")
    assert js("!Array.from(document.querySelectorAll('article')).find(a=>a.innerText.includes('TEST-HOLD')).querySelector('button')")
    print('OK unverified item held in office without handover action')
    review="input[value=review-transfer]+input+button"
    assert js("document.body.innerText.includes('První příjem vozu')")
    width(320)
    click('input[value=recent]')
    click('article form input[value=arrival] ~ label input[type=checkbox]')
    click('input[value=arrival] ~ button')
    wait("document.body.innerText.includes('Při prvním příjmu')")
    fixture('/test-intake')
    nav(origin+'/predani/')
    wait("document.querySelector('input[value=review-transfer]')")
    print('OK first visit with recent sale, missing time and no previous owner')
    click(review)
    wait("document.querySelector('#workOrder')")
    assert js("document.body.innerText.includes('DSP-77') && document.body.innerText.includes('Test A')")
    width(320)
    click('.links a')
    wait("document.querySelector('input[value=review-transfer]')")
    click(review)
    wait("document.querySelector('#workOrder')")
    js("document.querySelector('#workOrder').value='ORDER-77'")
    click('.check input');click('.links button')
    wait("document.body.innerText.includes('Kontrola potvrzena')")
    assert not js("document.querySelector('input[value=review-transfer]')")
    assert js("document.querySelectorAll('input[value=offer]').length===1 && document.querySelectorAll('input[name=grant]').length===2")
    print('OK sale review, cancel, confirm at 320px, original documents only')
    click('.closure summary')
    js("""const closeCase=Array.from(document.querySelectorAll('.action-close')).find(d=>d.innerText.includes('TEST-HOLD'));
       closeCase.id='closeCase';closeCase.open=true;""")
    width(320)
    click('#closeCase input[value=incomplete]')
    js("""document.querySelector('#closeCase input[name=note]').value='Chybí podklad';
       document.querySelector('#closeCase input[name=workOrder]').value='TEST-01'""")
    click('#closeCase input[name=confirm]');click('#closeCase button')
    wait("document.querySelector('.closed')")
    assert 'TEST-HOLD' not in js('document.body.textContent')
    print('OK permanent closure from the staff screen at 320px')
    click('article details summary');click('article details input[name=confirm]');click('article details button')
    wait('document.querySelector("svg")')
    # Decode the rendered SVG geometry independently of the QR encoder.
    points=js("document.querySelector('svg path').getAttribute('d')")
    import re
    pixels=np.full((45,45),255,dtype=np.uint8)
    for x,y in re.findall(r'M(\d+) (\d+)h',points): pixels[int(y),int(x)]=0
    url=read(pixels.repeat(6,0).repeat(6,1))
    assert url.startswith(origin+'/predani/aktivace/#')
    assert url.split('#')[1]==js('document.querySelector("article strong").innerText').replace(' ','')
    print('OK QR and manual code agree')
    click('article a')
    wait("document.querySelector('.check input')")
    # Deliver the offer, then lose the reply. Keep the receipt endpoint
    # offline for ten seconds. Simulate the connection coming back.
    js("""window.normal=window.fetch;window.offerCalls=0;window.probes=0;window.lost=false;
      window.fetch=async (url,options)=>{
        const op=options.body.get('op');
        if(op==='offer'){
          offerCalls++;const r=await normal(url,options);window.lost=r.status===204;
          throw new TypeError('simulated lost reply');
        }
        if(op==='delivery'){probes++;throw new TypeError('simulated outage')}
        return normal(url,options);
      }""")
    click('.check input');click('article .check+button')
    wait("window.lost && window.probes>0")
    assert js("!document.querySelector('input[value=offer]') && sessionStorage.getItem('jas-offer-pending').length===36")
    time.sleep(10)
    assert js("offerCalls===1 && probes>=2")
    js("window.fetch=normal;window.dispatchEvent(new Event('online'))")
    wait("document.querySelectorAll('.record .wait').length===2")
    assert not js("sessionStorage.getItem('jas-offer-pending')")
    assert len([p for p in posts if p and p.startswith('op=offer&')])==1
    print('OK lost reply after commit, 10s simulated outage, receipt without duplicate offer')
    print('OK office, both documents offered')
    # Fresh staff session with no browser state from the form.
    js("sessionStorage.clear();localStorage.clear();window.oldOffice=true")
    name,value=json.loads(fixture('/test-fresh-staff'))['staffCookie'].split('=')
    setcookie(name,value)
    nav(origin+'/predani/')
    wait("!window.oldOffice && document.querySelectorAll('.record .wait').length===2")
    assert js("Array.from(document.querySelectorAll('.record')).every(r=>r.innerText.includes('Předání ·') && r.innerText.includes('Dílna'))")
    assert not js("document.querySelector('input[value=offer]')")
    width(320)
    print('OK fresh staff session, sender and time without local receipt, no repeat action')
    cdp('Network.deleteCookies',name=name,url=origin+'/')
    # A previous registration can still be present on a replacement phone.
    setcookie('__Host-jas-renew','a'*64)
    nav(origin+'/predani/aktivace/?nova=1')
    wait("document.querySelector('#renew button') && document.querySelector('#card')")
    nav(url)
    wait("document.querySelector('#card')?.value.length===20")
    assert js('location.hash')=='' and not json.loads(fixture())['sms']
    width(320)
    assert js("!document.querySelector('#renew') && document.querySelectorAll('form button').length===1")
    click('#card + button')
    wait("document.querySelector('#otp')")
    assert posts[-1]=='op=start&card='+url.split('#')[1]
    print('OK scanned card takes priority over old registration')
    sms=json.loads(fixture())['sms']
    assert len(sms)==1 and sms[0]['contact']=='test-a'
    # Leave the form to read the incoming SMS. Reopening the application
    # must neither expose vehicle details nor dispatch a second message.
    nav(origin+'/predani/')
    wait("document.querySelector('article a')?.getAttribute('href')==='./aktivace/'")
    click('article a')
    wait("document.querySelector('#otp')")
    assert 'Škoda Fabia' not in js('document.body.innerText')
    assert json.loads(fixture())['sms']==sms
    # A QR scan while the previous challenge is active must still show
    # the scanned card and wait for an explicit new request.
    nav(origin+'/predani/')
    wait("document.querySelector('article a')")
    nav(url)
    wait("document.querySelector('#card')?.value.length===20 && !location.hash")
    assert js("document.querySelector('#card').value")==url.split('#')[1]
    assert json.loads(fixture())['sms']==sms
    nav(origin+'/predani/aktivace/')
    wait("document.querySelector('#otp')")
    print('OK leave and resume SMS, QR while pending, no duplicate send')
    wrong='000000' if sms[0]['code']!='000000' else '999999'
    js("document.querySelector('#otp').value="+json.dumps(wrong))
    click('form button')
    wait("document.querySelector('[role=alert]') && document.querySelector('#otp')")
    assert 'Můj vůz' not in js('document.body.innerText')
    js("document.querySelector('#otp').value="+json.dumps(sms[0]['code']))
    click('form button')
    wait("document.querySelector('h1')?.innerText==='Můj vůz'")
    assert 'TEST-HOLD' not in js('document.body.textContent')
    print('OK QR to SMS to login, held item not disclosed')
    user=next(c['value'] for c in cdp('Network.getCookies',urls=[origin+'/'])['cookies'] if c['name']==name)
    hide="window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))"
    show="window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))"
    choice="document.querySelector('input[name=grant]')"
    click('input[name=grant]')
    js(hide)
    assert 'Fabia' not in js('document.body.innerText')
    js(show)
    wait("document.body.innerText.includes('Škoda Fabia')")
    assert not js(choice+'.checked')
    click('input[name=grant]')
    print('OK hide and recheck on return, unchanged selection')
    click('article form button')
    wait("document.body.innerText.includes('Servisní knížka (1)') && document.body.innerText.includes('Faktury za opravy (1)')")
    for w in [320,360,414,1280]: width(w)
    for i,typ in enumerate(['servis','faktura']):
        href=js("document.querySelectorAll('.links a:last-child')["+str(i)+"].href")
        jar='; '.join(c['name']+'='+c['value'] for c in cdp('Network.getCookies',urls=[href])['cookies'])
        assert href.startswith(origin+'/predani/?doc=')
        req=urllib.request.Request(href,headers={'Cookie':jar})
        data=urllib.request.urlopen(req,context=ssl._create_unverified_context()).read()
        assert bytes(data)==(base/'../../sprava-ukazka/import/vzory'/(typ+'.pdf')).read_bytes()
    print('OK acceptance, two original sample PDFs, 4 widths')
    width(360)
    # Reopen the same real application with different platform capabilities.
    voiceUrl=js('document.querySelector(".voice .start").href')
    for listen,speak,message in [
        (False,False,'nepodporuje hlasové funkce'),
        (False,True,'Diktování není dostupné'),
        (True,False,'Předčítání není dostupné')]:
        script=stub
        if not listen: script+="window.SpeechRecognition=window.webkitSpeechRecognition=undefined;"
        if not speak: script+="window.SpeechSynthesisUtterance=undefined;"
        token=cdp('Page.addScriptToEvaluateOnNewDocument',source=script)['identifier']
        nav(voiceUrl)
        wait('document.querySelector("#advisor[open] .js-voice")?.innerText.includes('+json.dumps(message)+')')
        assert js("!document.querySelector('#ask-text').readOnly")
        assert js("!document.querySelector('.js-voice button').hidden")==listen
        js("""const testInput=document.querySelector('#ask-text');
            testInput.value='Mi hoří auto jako ve filmu';
            testInput.dispatchEvent(new Event('input',{bubbles:true}))""")
        click('#advisor form button[type=submit]')
        wait("document.querySelector('#advisor [role=status]').innerText.includes('112')")
        assert js("!document.querySelector('#advisor [role=status]+button').hidden")==speak
        cdp('Page.removeScriptToEvaluateOnNewDocument',identifier=token)
        nav(origin+'/predani/')
        wait("document.querySelector('.voice .start')")
        print('OK fallback',listen,speak)
    cdp('Page.addScriptToEvaluateOnNewDocument',source=stub)
    posts.clear()
    click('.voice .start')
    wait("document.querySelector('#advisor[open] .js-voice button')?.hidden===false")
    assert js('document.querySelector("#advisor").scrollWidth <= document.querySelector("#advisor").clientWidth+1')
    for w in [320,360,414,1280]:
        width(w)
        assert js('document.querySelector("#advisor").scrollWidth <= document.querySelector("#advisor").clientWidth+1'),w
    width(360)
    js("window.field=document.querySelector('#ask-text');window.answer=document.querySelector('#advisor [role=status]');window.fill=x=>{field.value=x;field.dispatchEvent(new Event('input',{bubbles:true}))}")
    def dictate(text):
        wait("document.querySelector('#advisor[open] .js-voice button')?.matches(':not([hidden]):not(:disabled)')")
        click('.js-voice button')
        wait("!!window.recording")
        assert js('recording.lang')=='cs-CZ'
        js('recording.onresult({results:[[{transcript:'+json.dumps(text)+'}]]})')
    # Discard late results after cancellation. A network interruption is
    # different: keep the unfinished text accessible for manual correction.
    js("fill('Rozpracovaný dotaz')")
    dictate('stará slova')
    js('window.oldRecognition=recording')
    click('.js-voice button:nth-of-type(3)')
    js("oldRecognition.onresult({results:[[{transcript:'zpožděný výsledek'}]]});oldRecognition.onend()")
    assert js('field.value')=='Rozpracovaný dotaz'
    print('OK delayed result after cancel')
    js("fill('V tunelu')")
    dictate('mi hoří auto')
    js("window.dispatchEvent(new Event('offline'))")
    assert js('recording===null && !field.readOnly && !playing')
    assert js('field.value')=='V tunelu mi hoří auto', 'offline lost transcript'
    assert not js('answer.innerText.trim()')
    click('.js-voice button:nth-of-type(4)')
    wait("!document.querySelector('.js-voice button').hidden")
    print('OK offline preserves transcript, retry without resubmitting')
    # A slow verification may finish after a cancellation. Never start the mic.
    js("""window.normalFetch=fetch;window.fetch=(url,options)=>new Promise(resolve=>{
      window.releaseCheck=()=>resolve(new Response(JSON.stringify({active:true})))
    })""")
    click('.js-voice button')
    wait('!!window.releaseCheck')
    click('.js-voice button:nth-of-type(3)')
    js('window.fetch=normalFetch;releaseCheck()')
    assert js('recording===null && !field.readOnly')
    print('OK late permission after user cancelled')
    js("fill('Původní text')")
    dictate('Zrušit test')
    click('.js-voice button:nth-of-type(3)')
    assert js('field.value')=='Původní text'
    js("fill('')")
    dictate('Nefunguje mi rádio')
    js("recording.onerror({error:'not-allowed'})")
    wait("document.querySelector('.js-voice').innerText.includes('Mikrofon není povolen')")
    js("fill('')")
    dictate('Už stojím, svítí červená olejnička.')
    click('.js-voice button:nth-of-type(2)')
    assert js('field.value')=='Už stojím, svítí červená olejnička.'
    assert not js('answer.innerText.trim()') and not js('playing')
    print('OK Czech dictation, cancellation, denied microphone, no auto-submit')
    js("fill('V tunelu mi hoří auto jako ve filmu')")
    click('#advisor form button[type=submit]')
    wait("answer.innerText.includes('112')")
    text=js('answer.innerText')
    print('Tunnel:',text)
    assert any(t in text.lower() for t in ['značen','značk','únikov'])
    click('#advisor [role=status]+button')
    wait("playing")
    assert js('spokenLang')=='cs-CZ' and '1 1 2' in js('lastSpeech')
    click('#advisor [role=status]+button')
    assert not js('playing')
    assert posts and all(x=='op=voice&vehicle=car' for x in posts),posts
    print('OK edited transcript, tunnel, manual read, stop, no raw voice query to server')
    # A changed question must cancel the previous spoken answer.
    click('#advisor [role=status]+button')
    wait('playing')
    js("fill('Další dotaz')")
    wait('!playing')
    js("fill('')")
    dictate('zkouška přerušení')
    click('#advisor .close-advisor')
    wait('recording===null && !field.readOnly && !field.value')
    click('.ask-js')
    wait("document.querySelector('#advisor[open] .js-voice button')?.hidden===false")
    print('OK change of question, close and reopen dialog')
    cases=[
        'Ve filmu hoří auto',
        'Mi hoří auto jako ve filmu',
        'Stojíme a z auta šlehají plameny.',
        'Jedeme a zpod kapoty šlehají plameny.',
        'Už stojím, svítí červená olejnička.',
        'Jedu a rozsvítila se červená olejnička.',
        'Mám defekt, stojím bezpečně na parkovišti.',
        '… olejnička',
        'Na dálnici mám defekt.',
        'Auto najednou táhne ke straně.'
    ]
    expected=[
        [],['112','opusťte'],['opusťte','112'],['zastavte','opusťte','112'],
        ['zůstaňte stát','vypněte','nestartujte','1224'],['zastavte','vypněte','nestartujte','1224'],
        ['nejeďte','1224'],['barvu','červená','žlutá'],['svodidla','112','neměňte'],['zpomalte','zastavte','odtah']]
    for query,required in zip(cases,expected,strict=True):
        js('document.querySelector(".advisor-new").click()')
        js("fill('')")
        dictate(query)
        click('.js-voice button:nth-of-type(2)')
        assert js('field.value')==query
        click('#advisor form button[type=submit]')
        wait("answer.innerText.trim() && !answer.innerText.startsWith('Hledám')")
        answer_text=js('answer.innerText')
        if not required: assert not re.search('112|150|opusťte',answer_text)
        if 'parkovišti' in query: assert 'svodidla' not in answer_text and '112' not in answer_text
        assert all(w in answer_text.lower() for w in required),(query,answer_text)
        print('OK',query)
    print('11 Czech cases incl. tunnel passed')
    for query in ['Na dálnici mám defekt a hoří mi auto','Nemám defekt na dálnici','Na dálnici jsem píchnul pneumatiku']:
        js('document.querySelector(".advisor-new").click()')
        js('fill('+json.dumps(query)+')')
        click('#advisor form button[type=submit]')
        wait("answer.innerText.trim() && !answer.innerText.startsWith('Hledám')")
        text=js('answer.innerText')
        print(query,text[:220])
        if 'hoří' in query: assert '112' in text and 'opusťte' in text.lower()
        elif 'Nemám' in query: assert 'svodidla' not in text
        else: assert 'svodidla' in text
    dictate('ještě test')
    fixture('/test-disable')
    wait("document.querySelector('.js-voice').innerText.includes('není pro tento vůz aktivní')",22)
    assert js('recording===null && !field.readOnly && document.querySelector(".js-voice button").hidden')
    js("document.querySelector('.advisor-new').click();fill('Ve filmu hoří auto')")
    click('#advisor form button[type=submit]')
    wait("answer.innerText.includes('související')")
    print('OK active dictation interrupted after revocation, text accessible')
    setcookie(name,value)
    nav(origin+'/predani/')
    wait("document.querySelectorAll('.record .ok').length===2")
    print('OK office receipt')
    # A different cookie must not resurrect the previous staff screen.
    js(hide)
    setcookie(name,user)
    js(show)
    wait("document.body.innerText.includes('Přehled se změnil')")
    assert 'Test A' not in js('document.body.textContent')
    assert not js("document.querySelector('article')")
    nav(origin+'/predani/')
    wait("document.querySelector('section') && document.body.innerText.includes('Faktury za opravy (1)')")
    # Simulate a delayed response for a page that is no longer visible.
    js("""window.normalFetch=window.fetch;
        window.fetch=(...args)=>new Promise(resolve=>{window.finish=()=>resolve(new Response(null,{status:204}))})""")
    js(hide);js(show);wait('window.finish')
    js(hide);js("finish();window.fetch=normalFetch")
    assert 'Škoda Fabia' not in js('document.body.innerText')
    js(show);wait("document.body.innerText.includes('Škoda Fabia')")
    js("window.dispatchEvent(new Event('offline'))")
    wait("document.body.innerText.includes('offline')")
    assert not js("document.querySelector('section, a[href*=doc]')")
    nav(origin+'/predani/')
    wait("document.body.innerText.includes('Faktury za opravy (1)')")
    print('OK switched account, delayed result, offline')
    fixture('/test-withdraw')
    wait("document.body.innerText.includes('Přehled se změnil')",27)
    assert not js("document.querySelector('section, a[href*=doc]')")
    nav(origin+'/predani/')
    wait("document.body.innerText.includes('Faktury za opravy (0)')")
    assert 'Servisní knížka (1)' in js('document.body.innerText')
    lead=json.loads(fixture('/test-late'))['lead'].split('=')[1]
    def restore_service():
        setcookie(name,value)
        nav(origin+'/predani/')
        wait("document.querySelector('.action-propose')")
        click('.action-propose summary')
        width(320)
        click('.action-propose input[value=order]')
        js("document.querySelector('.action-propose input[name=workOrder]').value='TEST-01'")
        click('.action-propose input[name=confirm]');click('.action-propose button')
        wait("document.body.innerText.includes('Čeká na schválení druhým')")
        assert not js("document.querySelector('.action-approve')")
        setcookie(name,user);nav(origin+'/predani/')
        wait("document.body.innerText.includes('Zatím tu nemáte přidělený vůz')")
        setcookie(name,lead);nav(origin+'/predani/')
        wait("document.querySelector('.action-approve')")
        click('.action-approve summary');width(320)
        js("document.querySelector('.action-approve input[name=workOrder]').value='TEST-01'")
        click('.action-approve input[name=confirm]');click('.action-approve button')
        wait("document.querySelector('.revoke')")
        setcookie(name,user);nav(origin+'/predani/')
        wait("document.body.innerText.includes('Servisní knížka (1)')")
    restore_service()
    print('OK late transfer, proposal, customer blocked until supervisor approval')
    # A disputed intake must invalidate even an already approved restoration.
    setcookie(name,value);nav(origin+'/predani/')
    wait("document.querySelector('.action-dispute')")
    js("""const dispute=Array.from(document.querySelectorAll('.action-dispute')).find(
        d=>d.querySelector('summary').textContent.includes('TEST-01'));
        dispute.id='disputed';dispute.parentElement.open=true;dispute.open=true;""")
    width(320)
    js("document.querySelector('#disputed input[name=workOrder]').value='TEST-01'")
    click('#disputed input[name=confirm]');click('#disputed button')
    wait("document.body.innerText.includes('Čeká na schválení vedoucím')")
    assert not js("document.querySelector('.action-confirm-intake, .action-propose, .revoke')")
    setcookie(name,lead);nav(origin+'/predani/')
    wait("document.querySelector('.action-confirm-intake')")
    click('.action-confirm-intake summary');width(320)
    js("document.querySelector('.action-confirm-intake input[name=workOrder]').value='TEST-01'")
    click('.action-confirm-intake input[name=confirm]');click('.action-confirm-intake button')
    wait("!document.querySelector('.action-confirm-intake') && document.querySelector('#office-inbox')")
    assert not js("document.querySelector('.action-propose, .revoke')")
    setcookie(name,user);nav(origin+'/predani/')
    wait("document.body.innerText.includes('Zatím tu nemáte přidělený vůz')")
    assert not js("document.querySelector('a[href*=doc]')")
    fixture('/test-recheck')
    restore_service()
    print('OK disputed intake, separate confirmation and fresh review before access')
    # Use the actual staff screens to revoke one accepted DSP. Cancel first.
    setcookie(name,value)
    nav(origin+'/predani/')
    wait("document.querySelectorAll('.record .ok').length===1 && document.querySelector('.revoke')")
    width(320)
    click('.revoke summary')
    click('.revoke input[value=recipient]')
    click('.revoke button')
    wait("document.querySelector('input[value=revoke]') && document.body.innerText.includes('Nesprávný příjemce')")
    assert 'Test A' in js('document.body.innerText') and 'Záznam DSP' in js('document.body.innerText')
    width(320)
    click('.links a')
    wait("document.querySelectorAll('.record .ok').length===1 && document.querySelector('.revoke')")
    click('.revoke summary')
    click('.revoke input[value=document]')
    click('.revoke button')
    wait("document.querySelector('input[value=revoke]') && document.body.innerText.includes('Nesprávný dokument')")
    click('input[name=confirm]')
    click('.links button')
    wait("document.body.innerText.includes('Zatím tu nejsou žádné schválené dokumenty')")
    setcookie(name,user)
    nav(origin+'/predani/')
    wait("document.body.innerText.includes('Zatím tu nemáte přidělený vůz')")
    assert not js("document.querySelector('section, a[href*=doc]')")
    print('OK staff cancels then revokes accepted DSP, customer links gone')
    js(hide)
    fixture('/test-loss')
    js(show)
    wait("document.body.innerText.includes('Přihlášení skončilo')")
    assert not js("document.querySelector('section, a[href*=doc]')")
    assert 'Fabia' not in js("document.body.textContent")
    print('OK automatic withdrawal detection and subsequent phone block')
    assert not errors,errors

with tempfile.TemporaryDirectory() as tmpdir:
    tmp=Path(tmpdir)
    # Use an isolated copy of the static Czech hub, never public pages.
    src=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else base.parent.parent
    for part in ['kontrolky-a-vystrazna-hlaseni','wp-content/themes']:
        shutil.copytree(src/part,tmp/part)
    subprocess.run(['node',str(base/'prepare-voice.mjs'),str(tmp)],check=True)
    key,cert=tmp/'tls.key',tmp/'tls.crt'
    subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-keyout',str(key),'-out',str(cert),'-days','1','-nodes','-subj','/CN=localhost'],check=True,stderr=subprocess.DEVNULL)
    proc=subprocess.Popen(['node',str(base/'preview-fixture.mjs'),str(key),str(cert),str(tmp)],stdout=subprocess.PIPE)
    try: run(tmp,proc)
    finally:
        proc.terminate()
        proc.wait()
