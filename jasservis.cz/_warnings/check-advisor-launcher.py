import os, threading
from functools import partial
from pathlib import Path
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[1]
class Server(SimpleHTTPRequestHandler):
 def log_message(self,*a):pass
s=ThreadingHTTPServer(('127.0.0.1',0),partial(Server,directory=ROOT));threading.Thread(target=s.serve_forever,daemon=True).start()
base=os.getenv('ORIGIN') or f'http://127.0.0.1:{s.server_port}'
def middle(b):
 r=b.bounding_box();return round(r['x']+r['width']/2),round(r['y']+r['height']/2)
def rect(b):return b.bounding_box()
with sync_playwright() as pw:
 kw=dict(executable_path=os.environ.get('CHROMIUM'))
 if base.startswith('https'):kw['proxy']={'server':os.environ['HTTPS_PROXY']}
 b=pw.chromium.launch(**kw)
 for width,path,touch,reduced in [(1280,'/',False,'no-preference'),(360,'/pomoc/',True,'no-preference'),(360,'/rady-pro-ridice/karticka-rychle-pomoci/',True,'reduce'),(1280,'/de/kontrolky-a-vystrazna-hlaseni/',False,'no-preference')]:
  p=b.new_page(viewport={'width':width,'height':750},has_touch=touch,reduced_motion=reduced)
  p.route('**/*',lambda r:r.continue_() if r.request.method=='GET' and r.request.url.startswith(base+'/') else r.abort())
  p.goto(base+path,wait_until='domcontentloaded',timeout=45000)
  btn=p.locator('body > .js-assistant');dlg=p.locator('#advisor')
  expect(btn).to_have_class(__import__('re').compile('can-move'));assert btn.count()==1
  if touch: cdp=p.context.new_cdp_session(p)
  def drag(tx,ty):
   x,y=middle(btn)
   if touch:
    cdp.send('Input.dispatchTouchEvent',{'type':'touchStart','touchPoints':[{'x':x,'y':y}]})
    for i in range(1,9):
     cdp.send('Input.dispatchTouchEvent',{'type':'touchMove','touchPoints':[{'x':round(x+(tx-x)*i/8),'y':round(y+(ty-y)*i/8)}]})
    cdp.send('Input.dispatchTouchEvent',{'type':'touchEnd','touchPoints':[]})
   else:
    p.mouse.move(x,y);p.mouse.down();p.mouse.move(tx,ty,steps=8);p.mouse.up()
  original=rect(btn)
  drag(73,525)
  expect(dlg).not_to_be_visible()
  assert abs(middle(btn)[0]-73)<3,(path,original,rect(btn))
  btn.tap() if touch else btn.click()
  expect(dlg).to_be_visible()
  expect(dlg.locator('#ask-text')).to_be_visible(timeout=16000)
  assert dlg.evaluate("e=>getComputedStyle(e).borderTopWidth+' '+getComputedStyle(e).borderTopColor")=='1px rgb(255, 107, 26)',path
  motion=dlg.locator('.friend').evaluate("e=>getComputedStyle(e).animationName")
  assert motion==('none' if path=='/pomoc/' or reduced=='reduce' else 'advisor-greeting'),(path,motion)
  dlg.locator('.close-advisor').click()
  expect(dlg).not_to_be_visible()
  assert abs(middle(btn)[0]-73)<3
  btn.focus();btn.press('Shift+ArrowRight')
  assert abs(middle(btn)[0]-105)<3,(path,middle(btn))
  btn.press('Shift+Home')
  assert abs(rect(btn)['x']-original['x'])<3
  if path=='/pomoc/':
   emergency=p.locator('main a[href="tel:112"]').first
   emergency.scroll_into_view_if_needed()
   x,y=middle(emergency)
   before=rect(btn);drag(x,y);expect(dlg).not_to_be_visible()
   assert abs(rect(btn)['x']-before['x'])<3,(rect(btn),before)
  drag(2,2)
  assert rect(btn)['x']>=11 and rect(btn)['y']>=11,rect(btn)
  print(width,path,'drag, tap, keyboard, orange border, motion',motion,'OK',flush=True)
  p.close()
