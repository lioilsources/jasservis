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

ROOT = Path(os.environ.get('ADVISOR_WEBROOT') or Path(__file__).resolve().parents[1]).resolve()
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
    # A bare model name leads first to that model's driver guide, then to the brand service page.
    first = 1 if (len(urls) > 1 and link.startswith('/servis-') and re.search(r'/rady-pro-ridice/[a-z0-9-]+/$', urls[0])
                  and text.startswith('Postupy podle návodu k obsluze najdete v prvním odkazu.')) else 0
    assert urls and link in urls[first] and message.casefold() in text.casefold(), (expected, text, urls)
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


def check_dialog(page, origin):
    """Verify short replies in sequence, including price qualifiers and reset."""
    dialog = page.locator('#advisor')
    choices = dialog.locator('.advisor-choices')
    request = dialog.locator('.advisor-request')
    field = dialog.locator('#ask-text')
    total = 0

    def ask(question, expected):
        nonlocal total
        check(page, origin, question, expected)
        assert dialog.evaluate('e => e.scrollWidth <= e.clientWidth + 1'), question
        total += 1

    def choose(label, target):
        nonlocal total
        choices.get_by_role('button', name=label, exact=True).click(timeout=2000)
        dialog.locator('li:first-child a').wait_for(timeout=2000)
        assert target in dialog.locator('li:first-child a').get_attribute('href'), label
        total += 1

    def draft(*terms):
        body = request.locator('.advisor-draft').text_content(timeout=1500)
        assert all(term in body for term in ('VIN', 'nájezd', *terms)), body
        assert 'PRIVATE' not in body and 'P12000' not in body, body
        assert request.locator('a,form,input,select,textarea').count() == 0

    page.set_viewport_size({'width': 320, 'height': 690})
    ask('Oktávka při předjíždění přestala táhnout', '/auto-ztraci-vykon/~Jaký máte motor')
    ask('2.0 TDI', '/auto-nahodne-ztraci-vykon/~restartu')
    ask('ano', '/auto-nahodne-ztraci-vykon/~nouzový režim')
    ask('Passat dolil jsem močovinu a pořád to píše 800 km', '#practice-scr-after-refill')
    choose('Závada SCR', '/adblue-scr-p20e8-p20ee-krystalizace-vyhrivani/#article-detail-1')
    ask('TDI při předjíždění ztrácí výkon', '/auto-nahodne-ztraci-vykon/')
    ask('svítí červená olejnička', '/cervena-vystraha-tlaku-oleje/~vypněte motor')
    ask('Webasto přes mobil funguje přes ovladač ne', '#article-section-1')
    ask('nesvítí vůbec', '#article-section-2~baterii')
    ask('Webasto přes mobil funguje přes ovladač ne', '#article-section-1')
    ask('bliká červeně', '#article-section-2~počet bliknutí')
    ask('Oktávka při předjíždění přestala táhnout', '/auto-ztraci-vykon/~Jaký máte motor')
    ask('je to diesel', '/auto-ztraci-vykon/~restartu')
    ask('ne, pořád netáhne', '/auto-ztraci-vykon/~zavolejte asistenci')
    ask('TDI při předjíždění ztrácí výkon a po restartu nejede', '/auto-nahodne-ztraci-vykon/~zavolejte asistenci')
    ask('Webasto přes mobil funguje přes ovladač ne', '#article-section-1')
    ask('bliká červená olejnička', '/cervena-vystraha-tlaku-oleje/~vypněte motor')
    ask('blbne mi automat dsg', '/prevodovky-dsg-s-tronic/')
    draft('diagnostiku převodovky DSG')
    ask('a kolik to stojí?', '#polozka-diagnostika-dsg')
    ask('cuká to při řazení S-tronic', '/prevodovky-dsg-s-tronic/')
    draft('diagnostiku převodovky S tronic')
    ask('potrebuju seridit geometrii a svetla', '#kontakt-kancelar')
    draft('seřízení geometrie a světel')
    assert [url.split('/')[-2] for url in dialog.locator('li a').evaluate_all('links => links.map(a => a.href)')][1:] == ['geometrie-vozidla', 'serizeni-svetlometu']
    ask('potrebuju technickou a emise', '/priprava-a-realizace-stk/')
    ask('kolik to stojí?', '#polozka-stk-vyrizeni')
    ask('mate otevreno v sobotu', '#oteviraci-doba~Po–Pá 9:00–18:00')
    ask('kde vas najdu a kam mam zavolat', '#adresa-provozovny~Statenice')
    calls = dialog.locator('[role=status] a')
    assert calls.evaluate_all('links => links.map(a => a.href)') == ['tel:+420605399448', 'tel:+420608313437']
    ask('chci se objednat na pondeli', '#kontakt-kancelar~VIN, aktuální nájezd a stručný popis závady')
    draft('termín v servisu na pondělí', 'popis závady')
    ask('objednat na středu', '#kontakt-kancelar~na středu')
    draft('termín v servisu na středu')
    ask('objednat na sobotu', '#kontakt-kancelar~zavřeno')
    assert 'sobotu' not in request.locator('.advisor-draft').text_content()
    ask('zxqwvbnm', '/kompletni-diagnostika-vaseho-vozu/~+420 605 399 448')
    assert calls.count() == 1 and calls.first.get_attribute('href') == 'tel:+420605399448'
    assert not request.locator('details').count()
    ask('P0301 PRIVATE', '/motor-po-startu-vynechava/')
    ask('A kolik to stojí?', '/kompletni-diagnostika-vaseho-vozu/~samotné opravy')
    choose('Cena diagnostiky', '#polozka-diagnostika-odis')
    ask('A co oprava?', '#kontakt-kancelar~VIN')
    draft('P0301', 'řídicí jednotka')
    ask('A můžu s tím jet?', '/motor-po-startu-vynechava/~bezpečnosti')
    assert request.locator('details').count() == 0
    ask('Co vám mám poslat?', '#kontakt-kancelar~VIN')
    draft('P0301')
    assert request.locator('details[open]').count() == 1
    ask('P12000', '/co-znamena-chybovy-kod/~protokolu')
    draft('diagnostiku vozu')
    assert not choices.locator('button').count()
    ask('Svítí mazání', '/cervena-vystraha-tlaku-oleje/~barvu')
    ask('Je červená', '/cervena-vystraha-tlaku-oleje/~vypněte')
    assert not request.locator('details').count()
    ask('sviti olejnicka', '/cervena-vystraha-tlaku-oleje/~barvu')
    choose('Žlutá nebo oranžová', '#zluta-olejnicka')
    ask('Nejde odbrzdit', '/parkovaci-brzda-nejde-uvolnit/~Drží parkovací brzda, nebo nejde volič')
    assert request.locator('details').count() == 0
    choose('Volič zůstal v P', '#article-selector-stuck-in-park')
    ask('Nejde odbrzdit auto', '/parkovaci-brzda-nejde-uvolnit/~Drží parkovací brzda, nebo nejde volič')
    choose('Drží parkovací brzda', '/parkovaci-brzda-nejde-uvolnit/')
    ask('Nejde odbrzdit', '/parkovaci-brzda-nejde-uvolnit/~Drží parkovací brzda, nebo nejde volič')
    ask('Po bouračce se spolujezdec zranil a nejde nastartovat', '/dopravni-nehoda-v-cesku/#article-now~volejte hned 112')
    assert dialog.locator('[role=status] a[href="tel:112"]').count() == 1
    assert request.locator('details').count() == 0 and not choices.locator('button').count()
    ask('Cena kalibrace', '#polozka-kalibrace-asistent')
    ask('kolik za kameru?', '#polozka-kalibrace-asistent')
    draft('kamery')
    ask('Cena kalibrace', '#polozka-kalibrace-asistent')
    ask('přední kamery', '#polozka-kalibrace-asistent')
    ask('a oboji', '#polozka-kalibrace-asistent~jeden systém')
    draft('kamery a radaru', 'skla')
    choose('Světlomety', '#cena-serizeni-svetlometu')
    ask('Matrix', '#polozka-svetlomety-matrix')
    choose('LED', '#polozka-svetlomety-led')
    ask('cena diagnostiky automatu', '#kontakt-kancelar~VIN')
    ask('S tronic', '#polozka-diagnostika-dsg')
    ask('a výměna oleje', '#kontakt-kancelar~VIN')
    draft('S tronic', 'Poslední výměna oleje')
    ask('Kdy měnit olej v DSG?', '/udrzba-dsg-s-tronic/')
    ask('Kolik by to stálo?', '#kontakt-kancelar~VIN')
    draft('DSG')
    ask('cena klimatizace', '#cenik-klimatizace')
    ask('r1234yf', '#polozka-klima-r1234yf~nezahrnuje')
    draft('R1234YF')
    ask('cena geometrie', '#polozka-geometrie-standard')
    ask('po opravě 1 nápravy', '#polozka-geometrie-oprava')
    ask('P0301', '/motor-po-startu-vynechava/')
    ask('Hoří mi auto', '/kour-nebo-pozar-auta/~112')
    assert not request.locator('details').count()
    ask('P173500 P173600', '/co-znamena-chybovy-kod/~společnou příčinu')
    assert not choices.locator('button').count()
    ask('cena diagnostiky DSG', '#polozka-diagnostika-dsg')
    ask('C110300', '/co-znamena-chybovy-kod/~název řídicí jednotky a přesný text závady')
    assert not choices.get_by_role('button', name='Cena kalibrace').count()
    ask('Cena kalibrace radaru', '#polozka-kalibrace-asistent~Rozsah kalibrace')
    ask('C110BF0', '/co-znamena-chybovy-kod/~název řídicí jednotky a přesný text závady')
    assert not choices.get_by_role('button', name='Cena kalibrace').count()
    ask('P0299 a P12000', '/co-znamena-chybovy-kod/~neověřen')
    draft('P0299')
    assert choices.locator('button').count() == 1
    choose('P0299', '/auto-ztraci-vykon/')
    ask('P20E800', '/adblue-scr-p20e8-p20ee-krystalizace-vyhrivani/#article-detail-1~název řídicí jednotky a přesný text závady')
    ask('cena výměny oleje v motoru PRIVATE', '#kontakt-kancelar~VIN')
    ask('A co s filtry?', '#kontakt-kancelar~VIN')
    draft('motorového oleje a filtrů')
    ask('i v DSG', '#kontakt-kancelar~VIN')
    draft('motorového oleje a filtrů', 'v převodovce DSG')
    ask('jak se k vám objednám', '#kontakt-kancelar~VIN')
    draft('motorového oleje a filtrů', 'v převodovce DSG')
    ask('cena výměny motorového oleje u VW Golf DSG', '#kontakt-kancelar~VIN')
    assert 'v převodovce DSG' not in request.locator('.advisor-draft').text_content()
    ask('cena geometrie + kalibrace radaru', '#kontakt-kancelar~VIN')
    draft('kontrolu geometrie', 'kalibraci radaru')
    ask('chci se objednat na kalibraci radaru', '#kontakt-kancelar')
    draft('kalibraci radaru')
    ask('cena kalibrace', '#polozka-kalibrace-asistent')
    ask('po výměně čelního skla', '#polozka-kalibrace-asistent~skla')
    ask('a kolik by mě to stálo?', '#polozka-kalibrace-asistent~skla')
    draft('přední kamery po výměně skla')
    ask('cena seřízení světel', '#cena-serizeni-svetlometu')
    ask('mám Matrix LED', '#polozka-svetlomety-matrix')
    ask('cena rozvodů', '#kontakt-kancelar~VIN')
    ask('mám 2.0 TDI', '#polozka-rozvody-tdi~práce')
    ask('i s materiálem?', '#kontakt-kancelar~VIN')
    draft('rozvodů pro motor TDI')
    ask('cena rozvodů i s pumpou 1.5 TSI', '#kontakt-kancelar~VIN')
    draft('vodního čerpadla', 'TSI')
    ask('kolik za přezutí', '#cenik-pneuservis~druhou sadu')
    ask('18', '#cenik-pneuservis~druhou sadu')
    ask('mám celá kola', '#polozka-kola-vymena-18~zvlášť')
    draft('kompletních kol R18')
    choose('Přezout pneumatiky', '#polozka-pneu-18')
    draft('pneumatik na ráfcích R18')
    ask('mám Audi Q7', '#polozka-pneu-23')
    draft('pneumatik na ráfcích R18', 'velké SUV')
    choose('Celá kola', '#polozka-kola-vymena-23')
    ask('cena pneuservisu', '#cenik-pneuservis')
    choose('Přezout pneumatiky', '#cenik-pneuservis')
    ask('225/45R17', '#polozka-pneu-18')
    choose('Velké SUV', '#polozka-pneu-23')
    ask('cena přezutí pneu na SUV R18', '#cenik-pneuservis')
    ask('mám Kodiaq', '#polozka-pneu-18')
    ask('cena diagnostiky DSG', '#polozka-diagnostika-dsg')
    ask('je to na počkání?', '#kontakt-kancelar~60 minut')
    draft('diagnostiku převodovky DSG')
    ask('P0299', '/auto-ztraci-vykon/')
    ask('a kolik stojí oprava?', '#kontakt-kancelar~VIN')
    draft('P0299')
    ask('P173500 P173600', '/co-znamena-chybovy-kod/')
    ask('cena diagnostiky', '#kontakt-kancelar~VIN')
    draft('diagnostiku vozu')
    ask('svítí červená olejnička', '/cervena-vystraha-tlaku-oleje/~vypněte')
    assert not request.locator('details').count()
    ask('Long', '/servisni-intervaly/#longlife~Myslíte LongLife')
    assert dialog.locator('li a').count() == 3
    choose('Výběr oleje', '/oleje/#longlife')
    ask('po kolika km?', '/kdy-menit-motorovy-olej/#article-chapter-3')
    ask('A kolik to stojí?', '#kontakt-kancelar~VIN')
    draft('olejového servisu LongLife')
    ask('P246300', '/co-znamena-chybovy-kod/~název řídicí jednotky a přesný text závady')
    dialog.locator('.advisor-new').click()
    assert field.input_value() == '' and not request.locator('details').count()
    ask('chci se objednat', '#kontakt-kancelar')
    assert 'P246300' not in request.locator('.advisor-draft').text_content()
    ask('P0301', '/motor-po-startu-vynechava/')
    dialog.locator('.close-advisor').click()
    page.locator('.js-assistant').click()
    assert field.input_value() == '' and not request.locator('details').count()
    ask('Co vám mám poslat?', '/kompletni-diagnostika-vaseho-vozu/')
    assert 'P0301' not in dialog.inner_text()
    ask('sviti mi kure na pasiku', '/kompletni-diagnostika-vaseho-vozu/~trvale nebo bliká')
    assert not request.locator('details').count()
    ask('blika', '/sviti-nebo-blika-kontrolka-motoru/')
    ask('cuká při řazení na oktávce', '/prevodovky-dsg-s-tronic/~typ převodovky')
    draft('kontrolu převodovky')
    ask('a kolik to stojí?', '/cenik/~typ převodovky')
    assert not dialog.locator('a[href*="#polozka-"]').count()
    ask('dsgcko', '#polozka-diagnostika-dsg')
    ask('R134a', '/opravy-diagnostika-plneni-klimatizaci/')
    ask('R1234yf', '#polozka-klima-r1234yf~chladivo')
    ask('LED', '/serizeni-svetlometu/')
    choose('Cena seřízení', '#polozka-svetlomety-led')
    ask('rozhozený radar na pašíku', '/serizeni-kalibrace-jizdnich-asistentu/')
    choose('Cena kalibrace', '#polozka-kalibrace-asistent')
    ask('čištění sání', '/dekarbonizace-motoru/')
    ask('a kolik?', '/dekarbonizace-motoru/~VIN')
    draft('čištění motoru')
    ask('kde vas najdu', '#adresa-provozovny')
    assert not request.locator('details').count()
    ask('cena vymeny oleje v zadni rozvodovce', '#kontakt-kancelar~pohonu všech kol')
    draft('oleje v rozvodovce')
    ask('cena vymeny oleje quattro ultra', '#kontakt-kancelar~pohonu všech kol')
    draft('oleje v pohonu všech kol')
    ask('cena oleje do haldexu', '#kontakt-kancelar~pohonu všech kol')
    draft('oleje ve spojce Haldex')
    ask('blika zhaveni a sviti dpf', '/cisteni-vyfukovych-plynu/~nezkoušejte')
    assert not request.locator('details').count()
    print(f'{total} conversation steps verified')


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
                # An isolated case must not become a reply to the preceding question.
                page.evaluate("document.querySelector('.advisor-new').click()")
                check(page, origin, question, expected)
            except AssertionError as error:
                errors.append(f'{question}: {error}')
        check_dialog(page, origin)
        # Use a real pointer on a centred desktop dialog. requestSubmit()
        # cannot detect a button moving between pointerdown and pointerup.
        page.set_viewport_size({'width': 1280, 'height': 800})
        page.locator('.advisor-new').click(timeout=3000)
        field = page.locator('#ask-text')
        submit = page.locator('#advisor form button[type=submit]')
        field.fill('TDI při předjíždění ztrácí výkon')
        submit.click()
        page.locator('#advisor .advisor-choices button').first.wait_for(timeout=3000)
        field.fill('ano')
        page.locator('#advisor-suggestions [role=option]').first.wait_for(timeout=3000)
        submit.click()
        page.locator('#advisor [role=status]').filter(has_text='Návrat výkonu').wait_for(timeout=3000)
        browser.close()
        server.shutdown()
        print(f'{len(questions)} queries, {len(errors)} errors')
        if errors:
            raise SystemExit('\n'.join(errors))


if __name__ == '__main__':
    main()
