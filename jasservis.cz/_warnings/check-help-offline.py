#!/usr/bin/env python3
"""Exercise the roadside cache on first visit, reload without network and recovery."""
import argparse
import functools
import http.server
import os
from pathlib import Path
import socket
import threading
from urllib.parse import urljoin

from playwright.sync_api import sync_playwright, expect

parser=argparse.ArgumentParser()
parser.add_argument('engine',choices=('chromium','webkit'))
parser.add_argument('--base')
args=parser.parse_args()
root=Path(os.environ.get('ADVISOR_WEBROOT',Path(__file__).resolve().parents[1])).resolve()
server=None
disconnected=threading.Event()
if not args.base:
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def do_GET(self):
            if disconnected.is_set():
                # Real network failure including the Service Worker's own
                # requests, which Chromium DevTools offline may not cover.
                self.close_connection=True
                self.connection.shutdown(socket.SHUT_RDWR)
                return
            super().do_GET()
        def log_message(self,*_args):
            pass
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(root)))
    threading.Thread(target=server.serve_forever,daemon=True).start()
    base=f'http://127.0.0.1:{server.server_port}/'
else:
    base=args.base.rstrip('/')+'/'
try:
    with sync_playwright() as pw:
        browser=getattr(pw,args.engine).launch(executable_path=os.getenv(args.engine.upper()),
            proxy={'server':os.environ['HTTPS_PROXY']} if base.startswith('https:') and os.getenv('HTTPS_PROXY') else None)
        home=urljoin(base,'pomoc/')
        for w in (390,1280):
            ctx=browser.new_context(viewport={'width':w,'height':820},has_touch=w<500,ignore_https_errors=bool(args.base))
            page=ctx.new_page()
            page.goto(home,wait_until='domcontentloaded',timeout=25000)
            expect(page.locator('#offline-save-status')).to_have_text('Základní rady jsou v tomto prohlížeči uložené i bez internetu.',timeout=20000)
            tunnel=page.locator('#pozar-v-tunelu')
            expect(tunnel.locator('a[href$="porucha-nehoda-pozar-v-tunelu/#article-now"]')).to_be_visible()
            checks=page.locator('#pred-cestou')
            guide=page.locator('#home-install-guide')
            assert 'Otevřít jako webovou aplikaci' in guide.text_content()
            assert 'Pokud se zobrazí přepínač' in guide.text_content()
            tiles=checks.locator('.trip-checks-grid > .trip-check')
            expect(tiles.locator('strong')).to_have_text([
                'Nepropadá mi STK?', 'Mám zaplacenou dálniční známku?', 'Mám aktivní povinné ručení?'
            ])
            expect(tiles.first).to_contain_text('Platnost STK, značka a model podle VIN')
            expect(tiles.first).to_have_attribute('href','../kontrolky-a-vystrazna-hlaseni/#overit-stk')
            expect(tiles.nth(1)).to_have_attribute('href','https://edalnice.gov.cz/cs#validity-section')
            assert checks.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            tops=[tile.bounding_box()['y'] for tile in tiles.all()]
            assert (tops[0]<tops[1]<tops[2] if w<700 else len(set(tops))==1), (w,tops)
            insurance=tiles.nth(2)
            expect(insurance.locator('p')).not_to_be_visible()
            insurance.locator('summary').click()
            expect(insurance.locator('p')).to_contain_text('platba připsaná')
            insurance.locator('summary').click()
            tiles.first.click()
            expect(page.locator('#overit-stk h2')).to_be_visible()
            page.goto(home,wait_until='domcontentloaded')
            page.wait_for_function('!!navigator.serviceWorker.controller')
            assert page.evaluate('navigator.serviceWorker.controller.scriptURL').endswith('/pomoc/offline-worker.js')
            assert page.evaluate('navigator.serviceWorker.ready.then(r=>r.scope)')==home
            # A request bearing a query is not stored. Use a harmless test token.
            page.goto(home+'?test=do-not-store',wait_until='domcontentloaded')
            assert not page.evaluate("caches.keys().then(async names=>{for(const n of names) {const c=await caches.open(n);if((await c.keys()).some(r=>r.url.includes('do-not-store')))return true}return false})")
            def network_failure(route):
                if disconnected.is_set():
                    route.abort('internetdisconnected')
                else:
                    route.continue_()
            if args.base:
                ctx.route(home+'**',network_failure)
            disconnected.set()
            if args.base:
                ctx.set_offline(True)
            response=page.goto(home+'?test=offline#kontrolky-pomoc',wait_until='domcontentloaded',timeout=12000)
            expect(tunnel.locator('a[href="tel:112"]')).to_be_visible()
            expect(tunnel).to_contain_text('únikové cestě')
            expect(tunnel.locator('a.requires-online')).not_to_be_visible()
            assert 'data-help-mode="offline"' in response.text(),(w,'not served from offline cache')
            expect(page.locator('html')).to_have_attribute('data-help-mode','offline')
            expect(page.locator('#offline-copy')).to_be_visible()
            for tel in ('112','1224'):
                expect(page.locator('.urgent-grid a[href="tel:'+tel+'"]')).to_be_visible()
            expect(page.locator('#kontrolky-pomoc .warning-symbol')).to_have_count(6)
            decoded=page.locator('#kontrolky-pomoc summary img').evaluate_all("aa=>Promise.all(aa.map(i=>i.decode().then(()=>i.naturalWidth>0)))")
            assert all(decoded) and len(decoded)==6,(w,decoded)
            page.locator('#kontrolky-pomoc .warning-symbol > summary').first.click()
            page.locator('#kontrolky-pomoc .warning-choice > summary').first.click()
            expect(page.locator('#kontrolky-pomoc .warning-do-stop').first).to_contain_text('Dál nejeďte')
            expect(page.locator('#kontrolky-pomoc .warning-choice a').first).not_to_be_visible()
            page.locator('#porucha-na-ceste > summary').click()
            expect(page.locator('#porucha-na-ceste .offline-step').last).to_contain_text('Nezapínejte zapalování')
            disconnected.clear()
            if args.base:
                ctx.set_offline(False)
            page.goto(home+'?test=recovery',wait_until='domcontentloaded',timeout=15000)
            expect(page.locator('html')).to_have_attribute('data-help-mode','online')
            expect(page.locator('#offline-copy')).not_to_be_visible()
            expect(page.locator('.js-assistant')).to_have_count(1)
            ctx.close()
            print(f'{args.engine} {w}px: live, offline reload, safety actions, six icons, privacy, reconnect',flush=True)
        browser.close()
finally:
    if server:server.shutdown()
