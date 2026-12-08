"""Regression cases for the 8 December assistant audit, with no external calls."""
import os
import re
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urljoin

from playwright.sync_api import expect, sync_playwright

root = Path(os.environ.get('ADVISOR_WEBROOT') or Path(__file__).resolve().parents[1])
engine = sys.argv[1]
server = ThreadingHTTPServer(('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory=root))
Thread(target=server.serve_forever, daemon=True).start()
base = f'http://127.0.0.1:{server.server_port}/'
hub = 'kontrolky-a-vystrazna-hlaseni/'
cases = [
    ('na dálnici jsme narazili a spolujezdec nedýchá', r'112|155', None),
    ('auto hoří a uvnitř je člověk', r'112|150', None),
    ('motor chcípl na kolejích a už bliká přejezd', r'volejte 112', None),
    ('mam P0299 ale hlavne brzdy skoro vubec nereagujou', r'zastavte.*ne(pokračujte|jeďte)', None),
    ('červená olejnička a motor začal cvakat', r'vypněte motor', None),
    ('auto se přehřívá a pod kapotou je pára', r'zastavte.*neotvírejte|zastavte.*neotevírejte', None),
    ('v kabine po zapnuti topeni citim vyfuk', r'čerstvý vzduch', None),
    ('na boku gumy mám takový puchejř', r'dál nejeďte', None),
    ('nalil sem benzin do dyzlu jeste sem nenastartoval', r'nestartujte', None),
    ('displej nereaguje na dotek', r'', '/infotainment-nefunguje-spravne/'),
    ('mlhovka nesviti', r'přední mlhovku.*zadní mlhové', None),
    ('na nerovnostech mlátí čep', r'čep.*nápravy', '/klepani-napravy-na-nerovnostech/'),
    ('za deště mi stěrače mažou', r'', '/sterace-prestaly-stirat/'),
    ('spojka prokluzuje do kopce', r'otáčky.*prokluzu spojky', None),
    ('kde prověřím, do kdy platí technická?', r'VIN', '/kontrolky-a-vystrazna-hlaseni/#overit-stk'),
    ('chci ověřit českou dálniční známku', r'SPZ.*státu registrace', 'https://edalnice.gov.cz/cs#validity-section'),
    ('kde zjistím jestli mám aktivní povinné ručení', r'pojišťovny.*podle VIN.*neověřuje', '/pomoc/#pred-cestou'),
]
additional = [
    ('brzdy skoro nereagujou a potřebuju ověřit povinné ručení', r'zastavte', None),
    ('motor chcípl vedle přejezdu, stojím mimo koleje', r'!volejte 112', None),
    ('v kabině necítím výfuk, motor jen cvakne', r'!čerstvý vzduch', None),
    ('na boku gumy nemám žádný puchýř', r'!s boulí', None),
    ('ruční brzda vůbec nereaguje', r'!dál nejeďte', None),
    ('píská topení a výfuk v kabině nesmrdí', r'!čerstvý vzduch', None),
]
try:
    with sync_playwright() as pw:
        browser = getattr(pw, engine).launch(executable_path=os.getenv(engine.upper()))
        for path, width in ((hub,390),('',1200)):
            page = browser.new_page(viewport={'width': width, 'height': 820}, has_touch=width<500)
            page.route('**/*',lambda r:r.continue_() if r.request.method=='GET' and r.request.url.startswith(base) and r.request.resource_type not in ('image','media','font') else r.abort())
            page.goto(urljoin(base,path),wait_until='domcontentloaded')
            page.locator('.js-assistant,.js-assistant-launch').first.click()
            dialog=page.locator('#advisor')
            field=dialog.locator('#ask-text')
            status=dialog.locator('[role=status]').first
            def ask(q, pattern, href, reset=True):
                if reset and dialog.locator('.advisor-new').is_visible():
                    dialog.locator('.advisor-new').click()
                field.fill(q)
                field.press('Enter')
                expect(status).not_to_have_text(re.compile(r'^\s*$|Hledám kontrolky a rady'))
                text=status.inner_text().strip()
                links=dialog.locator('li a:visible').evaluate_all('aa=>aa.map(a=>a.href)')
                forbidden=pattern.startswith('!')
                assert bool(re.search(pattern[1:] if forbidden else pattern,text,re.I|re.S)) != forbidden,(width,q,text,links)
                if href:
                    assert links and href in links[0],(width,q,text,links)
                if re.search(r'přejezd|kolejích',q) and not forbidden:
                    assert status.locator('a[href="tel:112"]').count()==1,(width,q,text)
            for q,pattern,href in cases+additional:
                ask(q,pattern,href)
            ask('P0299',r'P0299',None)
            ask('brzdy skoro vůbec nereagujou',r'zastavte',None,reset=False)
            ask('něco drhne',r'',None)
            ask('motor chcípl na kolejích',r'volejte 112',None,reset=False)
            print(f'{width}px: {len(cases)} auditních, {len(additional)} dalších, 2 navazující bezpečnostní případy',flush=True)
            page.close()
finally:
    server.shutdown()
