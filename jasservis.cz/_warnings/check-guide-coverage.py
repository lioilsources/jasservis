"""Offline checks for guide discovery and first links. Uses lxml and Playwright."""
from collections import Counter
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
from threading import Thread
from urllib.parse import urljoin, urlsplit, unquote

from lxml import html
from playwright.sync_api import sync_playwright, expect

ROOT = Path(os.environ.get('ADVISOR_WEBROOT') or Path(__file__).resolve().parents[1]).resolve()
BASE = 'https://jasservis.cz/'
HUB = 'kontrolky-a-vystrazna-hlaseni/'
LANGS = ('', 'en/', 'de/')
CZECH_ONLY = set(json.loads(Path(__file__).with_name('czech-only-guides.json').read_text(encoding='utf-8')))
CASES = """
motor-po-startu-vynechava|Ráno po startu motor vynechává a pak se srovná
motor-15-tsi-cvaka-cuka-za-studena|Octavia 1,5 TSI mi za studena poskakuje při rozjezdu
unik-chladici-kapaliny-vodni-pumpa-termostat|Kolem vodního čerpadla jsou růžové usazeniny
louze-pod-autem|Po jízdě s klimou mi pod vozem kape voda
tlak-pneumatik|Po výměně kol mi hlásí tlak pneu
vyhrivani-sedadla-nefunguje-nebo-prehriva|Kontrolka svítí ale sedačka spolujezdce nehřeje
svetlomety-sviti-nizko-nebo-oslnuji|Po výměně světel vidím jen kousek před auto
slaba-12v-baterie|Vyměnil jsem EFB, je nutná registrace?
start-stop-vyssi-volnobeh-a-hruby-restart|Start-stop mi na semaforech motor nevypíná
elektromobil-neni-pripraveny-k-jizde|Enyaq po startu nezobrazí READY
brzdovy-pedal-ztvrdl-nebo-se-propada|Sedadlo nehřeje, kontrolka svítí a teď mi přestaly fungovat brzdy
kour-nebo-pozar-auta|Nefunguje vyhřívání sedačky a v kabině je kouř
cervena-vystraha-tlaku-oleje|Motor vynechává po startu a svítí červená olejnička
motor-se-prehriva|Z vodní pumpy jsou růžové stopy a motor se přehřívá
defekt-pneumatiky|Po přezutí svítí kontrolka tlaku a na boku gumy mám bouli
brzdovy-pedal-ztvrdl-nebo-se-propada|Golf TDI do kopce přepne do nouzového režimu / Přestaly fungovat brzdy
oleje|Žlutá olejnička / Olej je mezi ryskami
auto-nahodne-ztraci-vykon|TDI občas spadne do nouzáku / Po restartu zase táhne
adblue-scr-p20e8-p20ee-krystalizace-vyhrivani|AdBlue pořád odpočet i po dolití / Hlásí poruchu SCR
klepani-napravy-na-nerovnostech|Na dlažbě od kola něco bouchá / Zprava
""".strip().splitlines()


def read(path):
    return html.fromstring(path.read_text(encoding='utf-8'))


def audit():
    counts = Counter()
    anchors = {}
    indexes = {}
    for lang in LANGS:
        hub = ROOT / (lang + HUB)
        guides = ROOT / (lang + 'rady-pro-ridice')
        index = json.loads((hub / 'warning-search.json').read_text(encoding='utf-8'))
        slugs = [g['slug'] for g in index['guides']]
        assert len(slugs) == len(set(slugs)) >= 135, lang
        indexes[lang] = index
        published = set()
        for path in [*guides.rglob('index.html'), *hub.rglob('index.html')]:
            page = read(path)
            url = BASE + path.parent.relative_to(ROOT).as_posix() + '/'
            canonical = page.xpath('//link[@rel="canonical"]/@href')
            refresh = page.xpath('//meta[@http-equiv="refresh"]/@content')
            assert len(page.xpath('//title')) == 1, path
            ids = page.xpath('//*[@id]/@id')
            assert len(ids) == len(set(ids)), path
            links = page.xpath('//a/@href|//img/@src|//script/@src|//link[@rel="stylesheet"]/@href')
            if refresh:
                dest = urljoin(url, re.split('url=', refresh[0], flags=re.I)[1])
                assert canonical == [dest.split('#')[0]], (path, canonical, dest)
                assert dest.startswith(BASE + lang), dest
                target = ROOT / urlsplit(dest).path.lstrip('/') / 'index.html'
                assert not read(target).xpath('//meta[@http-equiv="refresh"]'), path
                links.append(dest)
                counts['redirects'] += 1
            else:
                counts['pages'] += 1
                assert len(page.xpath('//h1')) == 1 and canonical == [url], path
                assert not page.xpath('//meta[@name="robots" and contains(@content,"noindex")]'), path
                if not lang and path.parent.parent == guides and path.parent.name in CZECH_ONLY:
                    # A directory is a navigation fallback, never an equivalent translation.
                    assert not page.xpath('//link[@hreflang]'), path
                    for other in LANGS[1:]:
                        translated = ROOT / other / 'rady-pro-ridice' / path.parent.name / 'index.html'
                        assert not translated.exists(), translated
                        switch = page.xpath('//div[@class="language-options"]/a[@lang=$l]/@href', l=other[:2])
                        assert len(switch) == 1 and urljoin(url, switch[0]) == BASE + other + HUB, (path, switch)
                    counts['Czech-only guides'] += 1
                else:
                    for other in LANGS:
                        alt = page.xpath('//link[@hreflang=$l]/@href', l=other[:2] or 'cs')
                        assert alt == [BASE + other + url[len(BASE + lang):]], (path, alt)
                        assert (ROOT / urlsplit(alt[0]).path.lstrip('/') / 'index.html').is_file(), alt
                if path.parent.parent == guides and not path.parent.name.startswith('kontrolky-'):
                    published.add(path.parent.name)
            for link in links:
                x = urlsplit(urljoin(url, link))
                if x.netloc != 'jasservis.cz':
                    continue
                target = ROOT / unquote(x.path.lstrip('/'))
                if target.is_dir():
                    target /= 'index.html'
                assert target.is_file(), (path, link)
                if x.fragment and target.suffix == '.html':
                    if target not in anchors:
                        anchors[target] = set(read(target).xpath('//*[@id]/@id|//a/@name'))
                    assert unquote(x.fragment) in anchors[target], (path, link)
                counts['internal references'] += 1
        assert published == set(slugs), (lang, published.symmetric_difference(slugs))
        seen = set()
        for card in index['cards']:
            target = guides / ('kontrolky-' + card['brand']) / 'index.html'
            if target not in anchors:
                anchors[target] = set(read(target).xpath('//*[@id]/@id'))
            assert card['id'] in anchors[target] and card['id'] not in seen, (lang, card['id'])
            seen.add(card['id'])
            assert (ROOT / card['image']).is_file(), card['image']
            counts['cards'] += 1
        assert len(seen) >= 248, lang
    cs = {g['slug'] for g in indexes['']['guides']}
    assert CZECH_ONLY <= cs, CZECH_ONLY - cs
    for other in LANGS[1:]:
        assert {g['slug'] for g in indexes[other]['guides']} == cs - CZECH_ONLY, other
    print(dict(counts), flush=True)
    return indexes


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def browser_checks(indexes, origin):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
        for lang, index in indexes.items():
            page = browser.new_page(viewport={'width': 390, 'height': 844})
            page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(origin) else r.abort())
            page.goto(origin + lang + HUB)
            page.locator('.ask-js').first.click()
            tests = [(g['slug'], [g['title']]) for g in index['guides']]
            if not lang:
                tests.extend((s, q.split(' / ')) for s, q in (row.split('|') for row in CASES))
            for slug, turns in tests:
                page.locator('.advisor-new').first.evaluate('el => el.click()')
                for i, turn in enumerate(turns):
                    page.fill('#ask-text', turn)
                    page.press('#ask-text', 'Enter')
                    if i + 1 < len(turns):
                        page.wait_for_function("""() => {
                            const m = document.querySelector('#advisor [role=status]').innerText;
                            return !!m && !m.startsWith('Hledám');
                        }""", timeout=3000)
                first = page.locator('#advisor ul a').first
                expected = origin + lang + 'rady-pro-ridice/' + slug + '/'
                expect(first, str(turns)).to_have_js_property('pathname', urlsplit(expected).path, timeout=3000)
                fragment = first.evaluate('a => a.hash.slice(1)')
                if fragment:
                    doc = read(ROOT / urlsplit(expected).path.lstrip('/') / 'index.html')
                    assert doc.xpath('//*[@id=$id]', id=unquote(fragment)), (slug, fragment)
            print(lang or 'cs/', len(tests), 'first links verified', flush=True)
            page.close()
        browser.close()


if __name__ == '__main__':
    data = audit()
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(ROOT))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            browser_checks(data, f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
