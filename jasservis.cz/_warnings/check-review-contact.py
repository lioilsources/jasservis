"""Public rating cards and direct office contacts. Run with Python Playwright, lxml
and Chromium (set CHROMIUM for a system binary). Only localhost and mocked public
aggregate feeds are used. No mail client opens, no message is sent."""
import json
import os
from collections import Counter
from datetime import datetime, timedelta, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from lxml import html
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / 'wp-content/themes/jasservis-2026'
SERVICE = 'https://jasservis-google-hodnoceni.sleek-bass-5878.chatgpt.site/'
sources = {k: json.loads((ASSETS / (k + '-rating-snapshot.json')).read_text()) for k in ('google', 'firmy')}


def contact_links():
    count = 0
    for f in ROOT.rglob('index.html'):
        if any(s.startswith('_') for s in f.relative_to(ROOT).parts):
            continue
        tree = html.parse(str(f))
        assert not tree.xpath('//*[@id="js-inquiry"]|//script[contains(@src,"inquiry.js")]'), f
        for href in tree.xpath('//a/@href'):
            assert 'sluzba=' not in href or '#poptavka' not in href, (f, href)
            if href.startswith('mailto:admin@jasservis.cz?subject='):
                assert not any(c in href for c in ('\r', '\n', ' ')) and len(urlsplit(href).query) > 8, (f, href)
                count += 1
    assert count > 0
    print(count, 'direct email links verified')


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def run(browser, origin, lang, width, scenario):
    base = origin + '/' + (lang+'/' if lang != 'cs' else '')
    page = browser.new_page(viewport={'width': width, 'height': 850})
    counts = Counter()

    def route(r):
        url = r.request.url
        remote = url.startswith(SERVICE)
        name = urlsplit(url).path.split('/')[-1]
        local_rating = url.startswith(origin + '/') and name in ('google-rating-snapshot.json','firmy-rating-snapshot.json')
        if remote or local_rating:
            k = 'firmy' if name.startswith('firmy') else 'google'
            counts[(k, remote)] += 1
            if scenario == 'offline' and remote or scenario == 'retry' and counts[k,remote] == 1:
                return r.abort()
            if scenario == 'invalid' and k == 'google':
                if remote:
                    rating = {**sources[k], 'profileUrl': sources['firmy']['profileUrl']}
                else:
                    rating = {**sources[k], 'count': 0}
            else:
                rating = {**sources[k], 'count': 70 if remote else 60}
            hours = (60 if scenario == 'stale' or (scenario == 'live' and not remote) else
                     (0.25 if not remote and scenario == 'older-remote' else 1 if remote else 4))
            rating['updatedAt'] = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
            return r.fulfill(json=rating,headers={'Access-Control-Allow-Origin':origin,'Content-Type':'application/json'})
        if not url.startswith(origin + '/') or r.request.method != 'GET' or r.request.resource_type in ('image','media','font'):
            return r.abort()
        return r.continue_()
    page.route('**/*', route)
    try:
        page.goto(base, wait_until='domcontentloaded')
        for k in sources:
            card = page.locator('[data-review-source="' + k + '"]')
            # Inspect the settled choice, including the second request in retry mode.
            if scenario == 'stale' or scenario == 'invalid' and k == 'google':
                expect(card).to_have_attribute('data-rating-state','unavailable')
                expect(card.locator('.review-value')).to_have_count(0)
                expect(card.locator('.review-source-fallback')).to_be_visible()
            else:
                value = card.locator('.review-value')
                expect(value).to_be_visible(timeout=9000)
                expect(value).to_contain_text('60' if scenario in ('offline','older-remote') else '70')
                expect(value.locator('small')).to_be_visible()
            assert card.get_attribute('href').startswith(sources[k]['profileUrl'])
        if scenario == 'offline':
            for path in ('kontakt/?sluzba=diagnostika#poptavka','kontakt/#kontakt-kancelar'):
                page.goto(base + path, wait_until='domcontentloaded')
                office = page.locator('#poptavka')
                expect(office.locator('a[href="mailto:admin@jasservis.cz"]')).to_be_visible()
                expect(office.locator('a[href="tel:+420605399448"]').first).to_be_visible()
                assert page.locator('main form, #js-inquiry').count() == 0
    finally:
        page.close()


if __name__ == '__main__':
    contact_links()
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(ROOT))) as server, sync_playwright() as pw:
        Thread(target=server.serve_forever,daemon=True).start()
        b = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None, args=['--disable-gpu'])
        try:
            for lang in ('cs','en','de'):
                for width in (390,1440):
                    for case in ('offline','live','older-remote','retry','invalid','stale'):
                        run(b,'http://127.0.0.1:'+str(server.server_port),lang,width,case)
                    print(lang, width, 'six rating scenarios and both contact fragments OK', flush=True)
        finally:
            b.close()
            server.shutdown()
