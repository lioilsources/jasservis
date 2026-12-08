"""Exercise both VIN entry points with simulated registry results, never a real VIN."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import re
from pathlib import Path
import sys
from threading import Thread
from playwright.sync_api import sync_playwright, expect

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

def run(origin, engine, *, inline):
    vin='WVWZZZAUZJ0000000'
    cases=(
        ('2027-02-07', 'valid', '7. 2. 2027', '/autoservis/'),
        ('2027-02-06', 'soon', '60 dní', 'mailto:'),
        ('2026-12-09', 'soon', '1 den', 'mailto:'),
        ('2026-12-08', 'soon', 'končí dnes', 'mailto:'),
        ('2026-12-07', 'expired', 'vypršela', 'mailto:'),
        (None, 'unknown', 'nepodařilo ověřit', '/priprava-a-realizace-stk/'),
        ('2027-02-30', 'unknown', 'nepodařilo ověřit', '/priprava-a-realizace-stk/'),
        ('no-match', 'not-found', 'nepodařilo najít', 'mailto:'),
        ('outage', None, 'Údaje se teď nepodařilo ověřit', None),
    )
    with sync_playwright() as pw:
        browser=getattr(pw,engine).launch(executable_path=os.getenv(engine.upper()))
        for mobile in (True,False):
            page=browser.new_page(viewport={'width':390 if mobile else 1200,'height':800},has_touch=mobile,timezone_id='America/Los_Angeles')
            page.clock.set_fixed_time('2026-12-07T23:15:00Z')  # Dec 8 in Prague.
            received=[]
            payload={}
            def allowed(route):
                request=route.request
                if request.url=='https://jasservis-vibe.pages.dev/api/asistent-vin':
                    headers={'access-control-allow-origin':origin.rstrip('/'),'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type'}
                    if request.method=='OPTIONS':
                        return route.fulfill(status=204,headers=headers)
                    assert request.method=='POST'
                    received.append(request.post_data_json)
                    return route.fulfill(status=503 if payload['status']=='unavailable' else 200,headers=headers,json=payload)
                if request.method=='GET' and request.url.startswith(origin) and request.resource_type not in ('image','media','font'):
                    return route.continue_()
                return route.abort()
            page.route('**/*',allowed)
            for until,state,word,link in cases:
                payload.clear()
                if until=='no-match': payload.update(status='not-found')
                elif until=='outage': payload.update(status='unavailable')
                else: payload.update(status='found', brand='VOLKSWAGEN', model='GOLF', stkUntil=until)
                page.goto(origin+'kontrolky-a-vystrazna-hlaseni/',wait_until='domcontentloaded')
                if inline:
                    panel=page.locator('#warning-search')
                    field=panel.locator('#warning-query')
                else:
                    page.locator('.js-assistant').first.click()
                    panel=page.locator('#advisor')
                    field=panel.locator('#ask-text')
                n=len(received)
                field.fill(vin.lower())
                if not inline:
                    field.press('Enter')
                button=panel.get_by_role('button',name='Ověřit model a platnost STK')
                expect(button).to_be_visible()
                if inline:
                    expect(page.locator('#vin-registry-inline-notice')).to_be_visible()
                    expect(button).to_have_attribute('type','submit')
                    expect(panel.get_by_text('Podle typové části VIN', exact=False)).to_be_visible()
                    expect(button).to_have_count(1)
                    assert vin not in page.url
                assert button.bounding_box()['height'] >= 44
                colour=button.evaluate("(b)=>getComputedStyle(b).backgroundColor")
                nums=[int(x) for x in re.findall(r'\d+',colour)[:3]]
                assert len(nums)==3 and nums[0]>225 and 75<nums[1]<195 and nums[2]<150, colour
                assert len(received)==n
                if inline and mobile and until=='2027-02-07':
                    field.press('Enter')
                else:
                    button.click()
                if state:
                    result=panel.locator(f'[data-stk-state="{state}"]')
                    expect(result).to_contain_text(word)
                    href=result.get_by_role('link').get_attribute('href')
                    assert href.startswith(link) and vin not in href and '2027-' not in href and '2026-' not in href
                else:
                    expect(panel.get_by_text(word,exact=False)).to_be_visible()
                    expect(panel.locator('[data-stk-state]')).to_have_count(0)
                assert received[n:]==[{'vin':vin}]
                assert vin not in page.url
                if inline:
                    expect(panel.locator('[data-vin-support]')).to_have_count(2)
                    expect(panel.get_by_role('link', name='Otevřít registr vozidel ČR', exact=False)).to_be_visible()
                    expect(panel.get_by_role('link', name='Kde najdu VIN?', exact=False)).to_be_visible()
            print(('mobile' if mobile else 'desktop')+f' / {"vyhledávání" if inline else "asistent"}: {len(cases)} STK scenarios')
            page.close()
        browser.close()

if __name__=='__main__':
    root=Path(os.environ.get('ADVISOR_WEBROOT',Path(__file__).resolve().parents[1])).resolve()
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root)))
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        for inline in (True, False):
            run(f'http://127.0.0.1:{server.server_port}/',sys.argv[1],inline=inline)
    finally: server.shutdown()
