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
        with connect(addr,max_size=10**7) as ws:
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
        raise AssertionError((code,errors,js('document.body.innerText.slice(0,320)')))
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
    setcookie('__Host-fixture',cfg['auth'])
    name,value=json.loads(fixture())['staffCookie'].split('=')
    setcookie(name,value)
    nav(origin+'/predani/')
    wait("document.querySelector('details input[name=confirm]')")
    click('details summary');click('details input[name=confirm]');click('details button')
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
    click('.check input');click('article .check+button')
    wait("document.querySelectorAll('.wait').length===2")
    print('OK office, both documents offered')
    cdp('Network.deleteCookies',name=name,url=origin+'/')
    nav(url)
    wait("document.querySelector('#card')?.value.length===20")
    assert js('location.hash')=='' and not json.loads(fixture())['sms']
    width(320)
    click('form button')
    wait("document.querySelector('#otp')")
    sms=json.loads(fixture())['sms']
    assert len(sms)==1 and sms[0]['contact']=='test-a'
    js("document.querySelector('#otp').value="+json.dumps(sms[0]['code']))
    click('form button')
    wait("document.querySelector('h1')?.innerText==='Můj vůz'")
    print('OK QR to SMS to login')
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
    cdp('Page.addScriptToEvaluateOnNewDocument',source=stub)
    posts.clear()
    click('.voice .start')
    wait("document.querySelector('#advisor[open] .js-voice button')?.hidden===false")
    assert js('document.querySelector("#advisor").scrollWidth <= document.querySelector("#advisor").clientWidth+1')
    js("window.field=document.querySelector('#ask-text');window.answer=document.querySelector('#advisor [role=status]');window.fill=x=>{field.value=x;field.dispatchEvent(new Event('input',{bubbles:true}))}")
    def dictate(text):
        click('.js-voice button')
        wait("!!window.recording")
        assert js('recording.lang')=='cs-CZ'
        js('recording.onresult({results:[[{transcript:'+json.dumps(text)+'}]]})')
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
    wait("document.querySelectorAll('.ok').length===2")
    print('OK office receipt')
    # Staff receipt is distinct from the previous customer context.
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
