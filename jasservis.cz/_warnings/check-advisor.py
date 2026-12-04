"""Local regression check. Requires lxml, playwright and Chromium.

Run python3 _warnings/check-advisor.py in jasservis.cz. Set CHROMIUM to
use a local executable instead of the Playwright browser. No live queries.
Each fixture lists the expected first link, optional ~message fragment,
then alternative questions separated by |. Explicit cases take precedence.
"""
from functools import lru_cache, partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
from threading import Thread
import unicodedata
from urllib.parse import urlparse

from lxml import html
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HUB = 'kontrolky-a-vystrazna-hlaseni/'
RATES = html.parse(str(ROOT / 'cenik/index.html'))


def normalize(value):
    text = unicodedata.normalize('NFD', value.lower())
    return ' '.join(re.findall('[a-z0-9]+', ''.join(c for c in text if not unicodedata.combining(c))))


def cases():
    examples = {}

    def add(question, expected):
        examples.setdefault(normalize(question), (question, expected))

    for line in Path(__file__).with_name('advisor-cases.txt').read_text(encoding='utf8').splitlines():
        expected, *questions = line.split('|')
        for question in questions:
            add(question, expected)

    hub = html.parse(str(ROOT / HUB / 'index.html'))
    for entry in hub.xpath('//*[@data-dtc]'):
        for code in entry.get('data-dtc').split():
            add(code, entry.xpath('.//a/@href')[0].removeprefix('..') + '~' + code)
    for article in json.loads((ROOT / HUB / 'warning-search.json').read_text(encoding='utf8'))['guides']:
        add(article['title'], '/' + article['slug'] + '/')
    data = json.loads(hub.xpath('//*[@id="advisor-data"]/text()')[0])
    for slug, phrases in data['phrases'].items():
        for phrase in sorted(phrases.split('|'), key=len, reverse=True)[:3]:
            add(phrase, '/' + slug + '/')
    for row in RATES.xpath('//tr[starts-with(@id,"polozka-")]'):
        # Wheel sizes alone cannot distinguish tyres from complete wheels.
        if not re.match(r'polozka-(t\d+-|kola-vymena-|pneu-\d)', row.get('id')):
            add('Kolik stojí ' + row[0].text_content().strip() + '?', '#' + row.get('id'))
    return examples.values()


@lru_cache(None)
def fragments(path):
    return set(html.parse(str(ROOT / path.lstrip('/') / 'index.html')).xpath('//@id'))


def check(page, origin, question, expected):
    text, urls = page.evaluate("""async question => {
      const field = document.querySelector('#ask-text');
      const status = document.querySelector('#advisor [role=status]');
      field.value = question;
      field.dispatchEvent(new Event('input', {bubbles:true}));
      field.form.requestSubmit();
      for (let i=0; i<300 && (!status.innerText || status.innerText.includes('Hledám kontrolky')); i++)
        await new Promise(resolve => setTimeout(resolve, 10));
      return [status.innerText, Array.from(document.querySelectorAll('#advisor li a'), a => a.href)];
    }""", question)
    link, _, message = expected.partition('~')
    assert urls and link in urls[0] and message.casefold() in text.casefold(), (expected, text, urls)
    assert len(urls) == len(set(urls)), urls
    for url in urls:
        assert url.startswith(origin), url
        u = urlparse(url)
        ids = fragments(u.path)
        assert not u.fragment or u.fragment in ids, url
    if link.startswith('#polozka-'):
        row = RATES.xpath('//tr[@id=$id]', id=link[1:])[0]
        amount = row.xpath('.//*[@class="approved-price-value"]')[0].text_content().strip()
        unit = row.xpath('.//*[@class="approved-price-unit"]')[0].text_content().strip()
        shown = page.locator('#advisor li:first-child .advice-price').inner_text(timeout=2000)
        assert shown.split() == f'{amount} vč. DPH / {unit}'.split(), shown
    if message == 'VIN':
        assert all('#polozka-' not in url for url in urls), urls


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    handler = partial(QuietHandler, directory=str(ROOT))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever, daemon=True).start()
        origin = f'http://127.0.0.1:{server.server_port}/'
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--disable-gpu'])
        page = browser.new_page(viewport={'width': 390, 'height': 760})
        errors = []
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.goto(origin + HUB)
        page.locator('.js-assistant').click()
        page.wait_for_selector('#advisor[open] #ask-text')
        questions = cases()
        for question, expected in questions:
            try:
                check(page, origin, question, expected)
            except AssertionError as error:
                errors.append(f'{question}: {error}')
        browser.close()
        server.shutdown()
        print(f'{len(questions)} queries, {len(errors)} errors')
        if errors:
            raise SystemExit('\n'.join(errors))


if __name__ == '__main__':
    main()
