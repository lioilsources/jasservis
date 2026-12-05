"""Reproduce the mobile keyboard/tap sequence and compare quotes to the published
price rows. Defaults to localhost. A requested public origin is only read (GET).
Set CHROMIUM or WEBKIT to the executable if Playwright uses a custom binary.
"""
import argparse
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urljoin, urlsplit
from urllib.request import urlopen

from lxml import html
from playwright.sync_api import sync_playwright, expect

ROOT = Path(os.environ.get('ADVISOR_WEBROOT') or Path(__file__).resolve().parents[1]).resolve()


def run(origin, engine, executable, path):
    with urlopen(origin + 'cenik/', timeout=20) as r:
        prices = html.fromstring(r.read().decode('utf-8'))

    with sync_playwright() as pw:
        browser = getattr(pw, engine).launch(executable_path=executable, headless=True,
            **({'proxy': {'server': os.environ['HTTPS_PROXY']}} if origin.startswith('https:') and os.getenv('HTTPS_PROXY') else {}))
        page = browser.new_page(viewport={'width': 390, 'height': 750}, has_touch=True, is_mobile=True, ignore_https_errors=True)
        page.set_default_timeout(12000)
        page.route('**/*', lambda r: r.continue_() if r.request.method=='GET' and r.request.url.startswith(origin)
                   and r.request.resource_type not in ('image','media','font') else r.abort())
        page.goto(urljoin(origin, path), wait_until='domcontentloaded')
        page.locator('.js-assistant').first.tap()
        dialog = page.locator('#advisor')
        field = dialog.locator('#ask-text')
        submit = dialog.locator('button[type=submit]')
        status = dialog.locator('[role=status]')
        choices = dialog.locator('.advisor-choices')
        initial_placeholder = field.get_attribute('placeholder') or ''
        n = 0

        def ask(text):
            field.fill(text)
            submit.tap()

        def tap(label):
            choices.get_by_role('button', name=label, exact=True).tap()

        def clear():
            dialog.locator('.advisor-new').tap()
            assert field.input_value() == ''
            assert (field.get_attribute('placeholder') or '') == initial_placeholder

        def require_size():
            expect(status).to_contain_text('průměr ráfku')
            expect(field).to_have_value('')
            expect(field).to_have_attribute('placeholder', 'Např. 17 nebo 225/45 R17')

        def quote(row):
            nonlocal n
            row_id = 'polozka-' + row
            tr = prices.get_element_by_id(row_id)
            value = tr.xpath('.//*[@class="approved-price-value"]')[0].text_content().strip()
            unit = tr.xpath('.//*[@class="approved-price-unit"]')[0].text_content().strip()
            expect(status).to_contain_text('Cena za ' + unit + ' je ' + value + ' vč. DPH.')
            first = dialog.locator('li:first-child a')
            expect(first.locator('.advice-price')).to_contain_text(value)
            assert urlsplit(first.get_attribute('href')).fragment == row_id
            assert 'průměr ráfku?' not in status.inner_text()
            assert (field.get_attribute('placeholder') or '') == initial_placeholder
            n += 1

        # Exact sequence from the customer's three photos. Append two keyboard
        # characters, never replace the whole field from the test harness.
        ask('Cena prezuti')
        tap('Přezout pneumatiky')
        require_size()
        submit.tap()
        require_size()
        field.tap()
        field.press('End')
        field.press_sequentially('17')
        expect(field).to_have_value('17')
        submit.tap()
        quote('pneu-18')

        for text, row in [
            ('Cena přezutí pneumatik17','pneu-18'),
            ('cena prezuti pneumatikR17','pneu-18'),
            ('cena prezuti pneu17palcu','pneu-18'),
            ('Cena přezutí pneumatik 225/45ZR17 94W','pneu-18'),
            ('Cena výměny kompletních kol17','kola-vymena-18'),
            ('Cena přezutí pneumatik17 na Audi Q7','pneu-23'),
        ]:
            clear(); ask(text); quote(row)

        for mode, button, row in [('Přezout pneumatiky','R16','pneu-16'), ('Přezout pneumatiky','R17','pneu-18'),
                                  ('Celá kola','R17','kola-vymena-18'), ('Celá kola','R18','kola-vymena-18')]:
            clear(); ask('Cena prezuti'); tap(mode); require_size(); tap(button); quote(row)

        for size,row in [('225/45R17 94V XL','pneu-18'), ('19','pneu-20'), ('21','pneu-23')]:
            clear(); ask('Cena přezutí pneumatik'); require_size(); ask(size); quote(row)

        clear(); ask('Cena prezuti pneumatik v 17 hodin'); require_size()
        clear(); ask('Cena přezutí pneumatik17 a 19')
        expect(status).to_contain_text('Pro tuto kombinaci')
        assert 'Kč' not in status.inner_text()
        assert 'kontakt-kancelar' in dialog.locator('li:first-child a').get_attribute('href')
        for q in ['Přezutí čtyř gum R17 i s rezervním kolem, kolik to stojí?',
                  'Cena přezutí čtyř pneumatik R17 včetně rezervního kola']:
            clear(); ask(q)
            expect(status).to_contain_text('Pro tuto kombinaci')
            assert not dialog.locator('.advice-price').count()
        clear(); ask('Cena přezutí čtyř pneumatik R17 bez rezervního kola'); quote('pneu-18')
        ask('Pardon, vlastně R19'); quote('pneu-20')
        ask('A když mám jen dvě?'); expect(status).to_contain_text('Pro tuto kombinaci')
        assert not dialog.locator('.advice-price').count()
        clear(); ask('Cena přezutí 4 pneumatik R17'); quote('pneu-18')
        ask('Jen dvě'); expect(status).to_contain_text('Pro tuto kombinaci')
        assert not dialog.locator('.advice-price').count()
        # A fresh visit with unavailable price data must never fabricate a price.
        page.reload(wait_until='domcontentloaded')
        page.locator('.js-assistant').first.tap()
        page.route('**/cenik/', lambda r: r.abort())
        ask('Cena přezutí pneumatik17')
        expect(status).to_contain_text('Částku se nepodařilo načíst')
        assert 'Kč' not in status.inner_text()
        assert urlsplit(dialog.locator('li:first-child a').get_attribute('href')).fragment == 'polozka-pneu-18'
        print(engine, path, n, 'price scenarios and 7 checks without a quote passed', flush=True)
        browser.close()


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--origin', help='Public site to test instead of the local copy')
    parser.add_argument('--engine', choices=['chromium','webkit'], default='chromium')
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT))) as server:
        Thread(target=server.serve_forever,daemon=True).start()
        origin = args.origin.rstrip('/')+'/' if args.origin else 'http://127.0.0.1:'+str(server.server_port)+'/'
        try:
            for path in ('', 'kontrolky-a-vystrazna-hlaseni/'):
                run(origin,args.engine,os.environ.get(args.engine.upper()),path)
        finally:
            server.shutdown()
