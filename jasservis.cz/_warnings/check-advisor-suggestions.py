"""Check actual typing, touch and keyboard use. The optional public origin is read-only."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os, re, sys
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

def run(origin, engine):
    with sync_playwright() as pw:
        launch = dict(executable_path=os.getenv(engine.upper()))
        if origin.startswith('https') and os.getenv('HTTPS_PROXY'):
            launch['proxy'] = {'server':os.environ['HTTPS_PROXY']}
        browser = getattr(pw, engine).launch(**launch)
        for lang, path, prefix, price, guide in [
            ('cs','','di','diagnostika-odis','maz'),('cs','kontrolky-a-vystrazna-hlaseni/','di','diagnostika-odis','kal'),
            ('cs','cenik/','di','diagnostika-odis','prez'),('en','en/','di','diagnostika-odis','tyr'),
            ('de','de/kontrolky-a-vystrazna-hlaseni/','di','diagnostika-odis','rei')]:
            page = browser.new_page(viewport={'width':360,'height':720},is_mobile=True,has_touch=True,ignore_https_errors=True)
            errors=[];sent=[]
            def allowed(r):
                if r.request.method=='GET' and r.request.url.startswith(origin) and r.request.resource_type not in ('image','media','font'):
                    sent.append(r.request.url)
                    r.continue_()
                else: r.abort()
            page.route('**/*',allowed)
            page.on('pageerror',lambda e: errors.append(str(e)))
            page.goto(origin+path,wait_until='domcontentloaded',timeout=45000)
            page.locator('.js-assistant').first.tap()
            d=page.locator('#advisor'); f=d.locator('#ask-text'); opts=d.get_by_role('option')
            f.press_sequentially(prefix[0]); expect(opts.first).to_be_visible()
            f.press_sequentially(prefix[1]); expect(opts).to_have_count(4)
            assert all(x in ' '.join(opts.all_inner_texts()).lower() for x in ('odis','dsg'))
            assert d.locator('.advisor-shortcuts:visible,.advisor-request:visible,.examples:visible,ul a:visible').count()==0
            assert not f.get_attribute('aria-activedescendant')
            opts.filter(has_text='ODIS').first.tap()
            expect(opts).to_have_count(0)
            first=d.locator('li:first-child a');expect(first.locator('.advice-price')).to_be_visible(timeout=15000)
            assert urlsplit(first.get_attribute('href')).fragment=='polozka-'+price
            assert not d.locator('.advisor-shortcuts').is_visible()
            assert not d.locator('.advisor-choices button:visible').count()
            assert f.input_value()==''
            d.locator('.advisor-extra > summary').tap()
            expect(d.locator('.advisor-shortcuts')).to_be_visible()
            d.locator('.advisor-new').tap()
            f.fill(guide);expect(opts.first).to_be_visible()
            f.fill('P03');expect(opts.first).to_contain_text('P03')
            f.press('ArrowDown'); assert f.get_attribute('aria-activedescendant')
            f.press('Escape');expect(opts).to_have_count(0);assert d.is_visible() and f.input_value()=='P03'
            f.fill('diag');f.press('ArrowDown');f.press('ArrowDown');f.press('Enter')
            expect(d.locator('li:first-child a .advice-price')).to_be_visible()
            f.fill('xxzzqqrr');expect(opts).to_have_count(0)
            f.fill(prefix);expect(opts.first).to_be_visible();f.fill('');expect(opts).to_have_count(0)
            # The quoted denial must not trigger fire, but confirmed smoke from
            # another part must still show immediate advice in a longer query.
            absent, mixed, fire, clarify = {
                'cs': ('Kouř z palubky nevidím', 'Pod kapotou nevidím kouř, ale od levého předního kola se valí hustý kouř', 'Požár auta: co udělat hned', 'Co se právě děje'),
                'en': ('Smoke from behind the dashboard is not visible', 'No smoke from behind the dashboard, but thick smoke is coming from the left front wheel', 'Vehicle fire: what to do now', 'What is happening now'),
                'de': ('Rauch aus dem Armaturenbrett sehe ich nicht', 'Ich sehe keinen Rauch aus dem Armaturenbrett, aber Rauch kommt vom linken Vorderrad', 'Fahrzeugbrand: sofortige Maßnahmen', 'Was passiert gerade'),
            }[lang]
            status = d.locator('[role=status]').first
            f.fill(absent)
            expect(opts.filter(has_text=fire)).to_have_count(0)
            f.press('Enter')
            expect(status).to_contain_text(clarify)
            expect(status.locator('a[href="tel:150"],a[href="tel:112"]')).to_have_count(0)
            d.locator('.advisor-new').tap()
            f.fill(mixed)
            expect(opts.first).to_contain_text(fire)
            f.press('ArrowDown');f.press('Enter')
            expect(status.locator('a[href="tel:150"]')).to_be_visible()
            expect(status.locator('a[href="tel:112"]')).to_be_visible()
            d.locator('.advisor-new').tap()
            if lang=='cs' and path=='kontrolky-a-vystrazna-hlaseni/':
                for typed,first_step,article in [
                    ('Stojíme a z auta šlehají plameny.', 'Všichni ihned bezpečně opusťte', 'kour-nebo-pozar-auta'),
                    ('Jedeme a zpod kapoty šlehají plameny.', 'Jakmile je to bezpečné, zastavte.', 'kour-nebo-pozar-auta'),
                    ('V tunelu mi hoří auto jako ve filmu', 'Bezpečně zastavte.', 'porucha-nehoda-pozar-v-tunelu'),
                    ('Hoří mi auto v tunelu, včera svítilo ABS', 'Bezpečně zastavte.', 'porucha-nehoda-pozar-v-tunelu'),
                    ('Jsme v tunelu a zpod kapoty šlehají plameny.', 'Bezpečně zastavte.', 'porucha-nehoda-pozar-v-tunelu'),
                    ('V tunelu zpod kapoty nešlehají plameny, ale hoří zadní kolo.', 'Bezpečně zastavte.', 'porucha-nehoda-pozar-v-tunelu'),
                    ('V tunelu zpod kapoty nešlehají plameny, hoří zadní kolo.', 'Bezpečně zastavte.', 'porucha-nehoda-pozar-v-tunelu'),
                    ('Na videu hoří auto, ale teď z našeho auta šlehají plameny.', 'Pokud ještě jedete, bezpečně zastavte.', 'kour-nebo-pozar-auta'),
                ]:
                    f.fill(typed)
                    alert=d.locator('.advisor-hints [aria-live]')
                    expect(alert).to_be_visible()
                    expect(alert).to_have_text(re.compile('^'+re.escape(first_step)))
                    f.press('Enter')
                    expect(status).to_have_text(re.compile('^'+re.escape(first_step)))
                    expect(status.locator('a[href="tel:112"]')).to_be_visible()
                    expect(d.locator('a[href*="'+article+'/#article-now"]').first).to_be_visible()
                    d.locator('.advisor-new').tap()
                for typed in (
                    'Ve filmu hoří auto',
                    'Ve filmu hoří auto v tunelu',
                    'Ve filmu mi hoří auto jako ve filmu',
                    'Ve filmu z auta šlehají plameny.',
                    'V počítačové hře stojíme a z auta šlehají plameny.',
                    'Včera z auta šlehaly plameny.',
                    'Zpod kapoty nešlehají plameny.',
                    'V tunelu zpod kapoty nešlehají plameny.',
                    'Co kdyby z auta šlehaly plameny?',
                ):
                    f.fill(typed)
                    expect(d.locator('.advisor-hints [aria-live]')).to_be_hidden()
                    f.press('Enter')
                    expect(status).not_to_have_text(re.compile(r'^Hledám'))
                    expect(status).not_to_contain_text(re.compile(r'(?:volejte|volat) (?:150|112)|opusťte vůz',re.I))
                    expect(d.locator('a[href="tel:112"],a[href="tel:150"]')).to_have_count(0)
                    d.locator('.advisor-new').tap()
                for typed in ('Mi hoří auto jako ve filmu', 'Včera svítilo ABS, teď hoří mi motor'):
                    f.fill(typed)
                    expect(d.locator('.advisor-hints [aria-live]')).to_contain_text('opusťte vůz')
                    f.press('Enter')
                    expect(status).to_contain_text('opusťte vůz')
                    expect(status.locator('a[href="tel:112"]')).to_be_visible()
                    expect(d.locator('li a').first).to_have_attribute('href',re.compile('kour-nebo-pozar-auta'))
                    d.locator('.advisor-new').tap()
                for typed,pattern in (
                    ('Už stojím, svítí červená olejnička.', r'^Zůstaňte stát.*vypněte.*Znovu nestartujte.*1224.*zadření'),
                    ('Jedu a rozsvítila se červená olejnička.', r'^Bezpečně zastavte a ihned vypněte motor.*Znovu nestartujte.*1224.*zadření'),
                    ('Mám defekt, stojím bezpečně na parkovišti.', r'^Na poškozené pneumatice dál nejeďte.*mimo provoz.*asistenční službu.*1224'),
                    ('Stojím a svítí mi červená olejnička.', r'^Zůstaňte stát\..*vypněte\. Znovu nestartujte\. Zavolejte asistenční službu'),
                    ('Jedu a svítí mi červená olejnička.', r'^Bezpečně zastavte a ihned vypněte motor\. Znovu nestartujte\. Zavolejte asistenční službu'),
                    ('Už stojíme v tunelu a hoří nám auto.', r'^Všichni ihned opusťte vůz.*únikové cestě.*112'),
                    ('Mám defekt a stojím na bezpečném parkovišti.', r'^Na poškozené pneumatice dál nejeďte.*asistenční službu.*1224'),
                    ('Stojím na parkovišti a mám defekt, auto hoří.', r'opusťte vůz'),
                ):
                    f.fill(typed)
                    expect(d.locator('.advisor-hints [aria-live]')).to_contain_text(re.compile(pattern))
                    f.press('Enter')
                    expect(status).to_contain_text(re.compile(pattern))
                    if '1224' in pattern:
                        expect(d.locator('a[href*="pomoc/"]').first).to_be_visible()
                        expect(d.locator('a[href="tel:112"],a[href="tel:150"]')).to_have_count(0)
                        expect(status).not_to_contain_text('112')
                        article = 'defekt-pneumatiky' if 'defekt' in typed else 'cervena-vystraha-tlaku-oleje'
                        expect(d.locator('a[href*="'+article+'/"]').first).to_be_visible()
                    d.locator('.advisor-new').tap()
                f.fill('… olejnička')
                f.press('Enter')
                expect(status).to_have_text(re.compile(r'^Kontrolku zkontrolujte až po bezpečném zastavení\. Jakou barvu.*Znovu nestartujte.*nízkou hladinu.*blikání.*snímače'))
                expect(d.locator('a[href*="pomoc/"]').first).to_be_visible()
                d.locator('.advisor-new').tap()
                for typed in (
                    'Brzdu prošlápnu až na podlahu.', 'Brzda jde až na podlahu.',
                    'Proslapnu brzdu az na podlahu', 'Brzdím až na podlaze.',
                    'Musím brzdu několikrát našlapat aby to brzdilo.',
                    'Brzda jde na doraz a skoro nebrzdím.', 'Za jízdy mi ztvrdl brzdový pedál.',
                ):
                    f.fill(typed)
                    expect(d.locator('.advisor-hints [aria-live]')).to_contain_text('dál nejeďte')
                    f.press('Enter')
                    expect(status).to_contain_text('dál nejeďte')
                    expect(status).to_contain_text('asistenci')
                    expect(d.locator('li a').first).to_have_attribute('href',re.compile('brzdovy-pedal-ztvrdl-nebo-se-propada'))
                    d.locator('.advisor-new').tap()
                for typed,first in (
                    ('Auto najednou táhne ke straně.', 'Pevně držte volant'),
                    ('Za jízdy mi auto náhle táhne doleva.', 'Pevně držte volant'),
                    ('Auto mi najednou tahne doprava', 'Pevně držte volant'),
                    ('Už stojím, auto najednou táhne doprava.', 'Zůstaňte stát'),
                ):
                    f.fill(typed)
                    expect(d.locator('.advisor-hints [aria-live]')).to_contain_text(first)
                    f.press('Enter')
                    expect(status).to_contain_text(re.compile('^'+first+'.*Dál nejeďte.*1224'))
                    expect(d.locator('li a').first).to_have_attribute('href',re.compile('auto-tahne-ke-strane/.*#article-sudden-pull'))
                    expect(d.locator('a[href*="pomoc/"]').first).to_be_visible()
                    d.locator('.advisor-new').tap()
                f.fill('Z auta se nekouří, jen mi svítí žlutá kontrolka.')
                f.press('Enter')
                expect(status).to_have_text(re.compile(r'^Pokud jedete, nejprve bezpečně zastavte\..*přesné hlášení'))
                expect(d.locator('a[href="tel:112"],a[href="tel:150"]')).to_have_count(0)
                d.locator('.advisor-new').tap()
                f.fill('V tunelu zpod kapoty nešlehají plameny, ale brzda jde až na podlahu.')
                expect(d.locator('.advisor-hints [aria-live]')).to_contain_text('dál nejeďte')
                expect(d.locator('.advisor-hints [aria-live]')).not_to_contain_text('vyznačené únikové cestě')
                f.press('Enter')
                expect(status).to_contain_text('dál nejeďte')
                expect(status).to_contain_text('asistenci')
                expect(status).not_to_contain_text('vyznačené únikové cestě')
                expect(d.locator('a[href*="brzdovy-pedal-ztvrdl-nebo-se-propada"]').first).to_be_visible()
                expect(d.locator('a[href="tel:112"],a[href="tel:150"]')).to_have_count(0)
                d.locator('.advisor-new').tap()
            if lang=='cs':
                for typed,target,wording in [
                    ('Prázdná přední pneumatika, můžu s ní jet?','defekt-pneumatiky','Na prázdné pneumatice dál nejeďte'),
                    ('Guma není bouchlá, ale pomalu utíká','defekt-pneumatiky','tlak dál klesá'),
                    ('Omylem jsem natankoval jiné palivo a ještě jsem nenastartoval','spatne-natankovane-palivo','Nezapínejte zapalování'),
                    ('Přestalo fungovat přední stírání za deště','sterace-prestaly-stirat','bezpečně zastavte')
                ]:
                    f.fill(typed)
                    expect(opts.first).to_contain_text('Co udělat hned')
                    opts.first.tap()
                    expect(status).to_contain_text(wording)
                    expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile(target))
                    d.locator('.advisor-new').tap()
                for typed in ('Pneu není prázdná a tlak neuniká','Nenatankoval jsem špatné palivo','Přední stěrače fungují, ale zadní nefunguje'):
                    f.fill(typed)
                    expect(opts.filter(has_text='Co udělat hned')).to_have_count(0)
                f.fill('')
            # Three digits show choices without submitting; one tap chooses the exact year.
            year_label, old_vehicle, current_vehicle = {
                'cs':('Rok výroby', 'před rokem 2010 standardně nepřijímáme', 'od roku výroby 2010 včetně'),
                'en':('Build year', 'do not accept vehicles built before 2010', 'built in 2010 or later'),
                'de':('Baujahr', 'vor Baujahr 2010 nehmen wir in der Regel nicht an', 'ab Baujahr 2010'),
            }[lang]
            f.press_sequentially('200')
            expect(d.get_by_role('listbox',name=re.compile(year_label))).to_be_visible()
            expect(opts).to_have_text([str(y) for y in range(2000,2010)])
            expect(d.locator('[role=status]').first).to_be_empty()
            opts.filter(has_text='2008').tap()
            expect(d.locator('[role=status]').first).to_contain_text(old_vehicle)
            expect(opts).to_have_count(0)
            f.fill('201')
            expect(opts.first).to_have_text('2010')
            f.press('ArrowDown');f.press('Enter')
            expect(d.locator('[role=status]').first).to_contain_text(current_vehicle)
            f.fill('2008');expect(opts).to_have_text(['2008'])
            f.fill('20080');expect(d.locator('.advisor-year-options')).to_have_count(0)
            f.fill('P200');expect(opts.first).to_contain_text('P200')
            expect(d.locator('.advisor-year-options')).to_have_count(0)
            f.fill('')
            if lang=='cs':
                for prefix,want in [('žá','Kontrolka žárovky'),('zá','Žárovka nebo lampa'),('za','Žárovka nebo lampa'),
                                    ('lamp','Kontrolka žárovky'),('smrad','Spaliny v kabině'),
                                    ('puch','Zápach paliva'),('gum','Tlak v pneumatikách'),('cep','Čep řízení'),
                                    ('silent','Silentblok motoru'),('long','LongLife: servisní interval'),('a4','Audi A4: servis a podmínky'),('gvo','GVO: servis vozu v záruce')]:
                    f.fill(prefix)
                    expect(opts.filter(has_text=want)).to_be_visible()
                for typed,want in [('houk','Houkačka (klakson)'),('houkačka','Houkačka (klakson)'),
                                   ('klakson','Houkačka (klakson)'),('klaxon','Houkačka (klakson)'),
                                   ('auto netroubí','Houkačka (klakson)'),('skripo','Upřesnit skřípání'),
                                   ('skripot','Upřesnit skřípání'),('skřípe při brzdění','Skřípání při brzdění')]:
                    f.fill(typed)
                    expect(opts.first).to_contain_text(want)
                for typed in ('pisti','piští','pisk','pískot','piškot','pískání','něco mi píská'):
                    f.fill(typed)
                    expect(opts.first).to_contain_text('Upřesnit pískání')
                f.fill('píst motoru')
                expect(opts.filter(has_text='Upřesnit pískání')).to_have_count(0)
                f.fill('pisti')
                opts.first.tap()
                expect(d.locator('[role=status]').first).to_contain_text('Kdy se pískání ozývá')
                d.get_by_role('button',name='Při brzdění',exact=True).tap()
                expect(d.locator('[role=status]').first).to_contain_text('Pískají brzdy')
                # A new safety symptom must override the active noise dialogue.
                f.fill('a teď se pedál propadá')
                expect(opts.first).to_contain_text('Co udělat hned')
                opts.first.tap()
                expect(d.locator('[role=status]').first).to_contain_text('dál nejeďte')
                for typed in ('špatně brzdí','spatne brzdi','propadá se brzdový pedál','propada se brzdovy pedal'):
                    d.locator('.advisor-new').tap()
                    f.fill(typed)
                    expect(opts.first).to_contain_text('Co udělat hned')
                    opts.first.tap()
                    expect(d.locator('[role=status]').first).to_contain_text('dál nejeďte')
                d.locator('.advisor-new').tap()
                for typed in ('brzdový pedál se nepropadá, jen brzdy pískají','propadá se spojkový pedál','parkovací brzda špatně brzdí','brzdová světla nesvítí'):
                    f.fill(typed)
                    expect(opts.filter(has_text='Co udělat hned')).to_have_count(0)
                f.press('Enter')
                expect(d.locator('[role=status]').first).not_to_contain_text('Při zhoršeném brzdění')
                d.locator('.advisor-new').tap()
                for typed in ('chrastí','chrasti','chrastění','chrast','klapání','klapani','klape','něco mi klape'):
                    f.fill(typed)
                    expect(opts.first).to_contain_text('Upřesnit chrastění nebo klapání')
                opts.first.tap()
                expect(d.locator('[role=status]').first).to_contain_text('Odkud a kdy se zvuk ozývá')
                d.get_by_role('button',name='Na nerovnostech',exact=True).tap()
                expect(d.locator('[role=status]').first).to_contain_text('zepředu, zezadu')
                expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile('klepani-napravy-na-nerovnostech'))
                d.locator('.advisor-new').tap()
                f.fill('houk')
                opts.first.tap()
                expect(d.locator('[role=status]').first).to_contain_text('Myslíte klakson')
                d.locator('.advisor-new').tap()
                f.fill('skripot')
                f.press('ArrowDown');f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('Kdy se skřípání ozývá')
                d.locator('.advisor-new').tap()
                for typed, brand_name in [('audi','Audi'),('vw','Volkswagen'),('skoda','Škoda'),('seat','SEAT'),('cupra','CUPRA'),('vw uzitkove','Volkswagen Užitkové vozy')]:
                    f.fill(typed)
                    expect(opts).to_have_text(['Servis '+brand_name+(' (VW)' if typed=='vw' else '')+'Služba J&S SERVIS',brand_name+(' (VW)' if typed=='vw' else '')+': kontrolky a výstrahyRada'])
                for typed,model in [('id',''),('id3','3'),('ID.4','4'),('VW ID 5','5'),('Volkswagen ID.7','7')]:
                    f.fill(typed)
                    expect(opts.first).to_contain_text('Servis Volkswagen ID.'+model)
                    expect(opts.nth(1)).to_contain_text('Identifikace mého vozu' if typed=='id' else 'kontrolky a výstrahy')
                f.fill('id'); f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('nebo hledáte identifikační číslo')
                expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile('servis-hybridnich-a-elektrickych-vozidel'))
                f.fill('ID.4'); f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('Opravy trakčních baterií')
                expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile('servis-hybridnich-a-elektrickych-vozidel'))
                # Synthetic serials. Full VIN must stay in the local browser.
                synthetic = 'WVWZZZAUZJ0000000'
                for query,match in [('VIN','17znakové VIN'),(synthetic,'Volkswagen Golf VII'),('VIN: TMBXX1NX0P1000000','Škoda Octavia IV'),('TMBXX1ZZ0G1000000','Přesný model tady neumím spolehlivě určit'),('VIN: TMBXI1NX0P1000000','Zkontrolujte VIN')]:
                    f.fill(query); f.press('Enter')
                    expect(d.locator('[role=status]').first).to_contain_text(match)
                assert not any('000000' in u for u in sent)
                if path=='kontrolky-a-vystrazna-hlaseni/':
                    d.locator('.close-advisor').tap()
                    search=page.locator('#warning-query'); status=page.locator('#warning-search [role=status]').first
                    search.fill('VIN');search.press('Enter');expect(status).to_contain_text('17znakové VIN')
                    registry = 'https://jasservis-vibe.pages.dev/api/asistent-vin'
                    expected_before = sent.count(registry)
                    search.fill(synthetic)
                    expect(page.get_by_role('button',name='Ověřit model a platnost STK')).to_be_visible()
                    expect(page.locator('#vin-registry-inline-notice')).to_be_visible()
                    expect(status).to_contain_text('Volkswagen Golf VII')
                    assert sent.count(registry)==expected_before
                    assert not any('000000' in u for u in sent)
                    search.fill('');page.locator('.js-assistant').first.tap()
                f.fill('gum')
                opts.filter(has_text='Píchlá guma nebo defekt').tap()
                expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile('defekt-pneumatiky'))
                f.fill('')
                f.press_sequentially('pu')
                expect(opts.filter(has_text='Zápach paliva')).to_have_count(0)
                f.press_sequentially('c')
                expect(opts.filter(has_text='Zápach paliva')).to_be_visible()
                f.press_sequentially('h')
                expect(opts.filter(has_text='Zápach paliva')).to_be_visible()
                f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('Odkud zápach jde')
                f.fill('spaliny'); f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('čerstvý vzduch')
                f.fill('rok výroby 200');expect(opts).to_have_count(10)
                f.fill('200');f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('dopište čtvrtou číslici')
                f.fill('')
                symptoms = ['Drhnou brzdy', 'Drhne řízení', 'Drhne řazení', 'Něco drhne u kola', 'Drhne okno při stahování']
                f.press_sequentially('drhn')
                expect(d.get_by_role('listbox', name='Co přesně drhne?')).to_be_visible()
                expect(opts).to_have_text(symptoms)
                f.press_sequentially('e')
                expect(opts).to_have_text(symptoms)
                f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('Co přesně drhne?')
                expect(d.locator('.advisor-choices button')).to_have_text(symptoms)
                d.get_by_role('button', name='Drhnou brzdy', exact=True).tap()
                expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile('brzdy-hluci-nebo-vibruji'))
                f.fill('drh')
                opts.filter(has_text='Drhne okno při stahování').tap()
                expect(d.locator('[role=status]').first).to_contain_text('Při stahování okna')
                expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile('elektricke-okno-se-vraci-nebo-nejde-zavrit'))
                f.fill('při stahování drhne okno');f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('Při stahování okna')
                f.fill('')
                f.press_sequentially('okn')
                expect(d.get_by_role('listbox', name='Co dělá boční okno?')).to_be_visible()
                expect(opts).to_have_text(['Okno nejde stáhnout', 'Okno nejde zavřít', 'Okno se při zavírání vrací'])
                opts.filter(has_text='Okno se při zavírání vrací').tap()
                expect(d.locator('li:first-child a')).to_have_attribute('href', re.compile('#article-window-reverses$'))
                f.fill('okenko'); f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('Co dělá boční okno?')
                f.fill('dolu'); f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('Při stahování okna')
                f.fill('drhne střešní okno'); f.press('Enter')
                expect(d.locator('li:first-child a')).to_have_attribute('href', re.compile('#practice-roof$'))
                f.fill('dhrne')
                expect(opts).to_have_text(symptoms)
                opts.filter(has_text='Drhne řazení').tap()
                expect(d.locator('[role=status]').first).to_contain_text('manuální převodovku')
                f.fill('drhne a brzdy přestaly fungovat');f.press('Enter')
                expect(d.locator('[role=status]').first).to_contain_text('zastavte')
                f.fill('')
                # Exact mobile keystrokes, including backspace from Pro to Pr.
                labels=d.locator('[role=option] > span')
                f.press_sequentially('Pr')
                expect(labels).to_have_text(['Přezutí pneumatik','Převodovky DSG a S tronic',
                                            'Příprava a realizace STK','Provozní kapaliny a materiál'])
                f.press_sequentially('o');expect(labels.first).to_have_text('Provozní kapaliny a materiál')
                assert not any('kalibrac' in x.lower() for x in labels.all_text_contents())
                f.press('Backspace');expect(labels.first).to_have_text('Přezutí pneumatik')
                f.fill('př'); assert all('př' in x.lower() for x in labels.all_text_contents())
                f.fill('proč');expect(opts).to_have_count(0)
                f.fill('proč auto nestart');expect(opts.first).to_contain_text('Auto nestartuje')
                f.fill('predni radar');expect(opts).to_contain_text(['Seřízení a kalibrace jízdních asistentů'])
                f.fill('ACC');expect(opts.filter(has_text='Seřízení a kalibrace')).to_be_visible()
                f.fill('prev');expect(opts.filter(has_text='Převodovky DSG a S tronic')).to_be_visible()
                for prefix in ('kon', 'kontrolka', 'kontrolky'):
                    f.fill(prefix)
                    expect(opts.first).to_contain_text('Kontrolky a výstražná hlášení')
                f.fill('Diagnostika');f.press('Enter');expect(opts.first).to_be_visible()
                assert 'ojet' not in d.inner_text().lower()
                f.fill('P0301, nemám brzdy');expect(opts).to_have_text(['Co udělat hnedRada']);f.press('Enter')
                expect(d.locator('[role=status]')).to_contain_text('zastavte')
                assert not d.locator('.advisor-request details').count()
                f.fill('cena kal');expect(opts.first).to_contain_text('kalibrace')
                f.fill('kolik stoji dia');expect(opts.filter(has_text='ODIS')).to_be_visible()
                f.fill('Cena prezuti');f.press('Enter')
                d.get_by_role('button',name='Přezout pneumatiky',exact=True).tap()
                expect(f).to_have_value('');f.press_sequentially('17');f.press('Enter')
                expect(d.locator('li:first-child a .advice-price')).to_contain_text('700')
                f.fill('diagnostika ODIS');expect(opts.first).to_contain_text('ODIS')
            pings, prompt = {
                'cs':('něco mi tam občas pípne','Opište hlášení'),
                'en':('something is beeping','exact message'),
                'de':('irgendetwas piept','genaue Meldung'),
            }[lang]
            if d.locator('.advisor-new').is_visible(): d.locator('.advisor-new').tap()
            f.fill(pings);f.press('Enter')
            expect(d.locator('[role=status]')).to_contain_text(prompt)
            assert not d.locator('ul li a:visible').count()
            assert not d.locator('.advisor-request details').count()
            if lang=='cs':
                f.fill('za jízdy');f.press('Enter')
                expect(d.locator('[role=status]')).to_contain_text('při pípnutí')
                assert not d.locator('ul li a:visible').count()
                f.fill('po nehodě spolujezdec nedýchá');f.press('Enter')
                expect(d.locator('[role=status] a[href="tel:112"]')).to_be_visible()
                d.locator('.advisor-new').tap()
                f.fill('něco klepe');f.press('Enter')
                expect(d.locator('[role=status]')).to_contain_text('Kdy a odkud se klepání')
                d.get_by_role('button',name='Na nerovnostech',exact=True).tap()
                expect(d.locator('li:first-child a')).to_have_attribute('href',re.compile('klepani-napravy-na-nerovnostech'))
            assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            assert not errors,errors
            assert not any('xxzzqqrr' in u for u in sent)
            print(engine,lang,path or '/', 'OK',flush=True)
            page.close()
        if origin.startswith('http://127.0.0.1:'):
            check_release_alignment(browser, origin)
            check_preview_voice(browser,origin,engine)
            check_activation(browser,origin)
        browser.close()

def check_activation(browser,origin):
    page=browser.new_page(viewport={'width':390,'height':844})
    calls=[]
    def mock(route):
        op=route.request.url.split('/')[-1]
        calls.append(op)
        response={'claim':{'id':'test'},'challenge':{'nonce':'abc'},'verify':{'active':True}}[op]
        route.fulfill(json=response)
    page.route('**/api/hlas/*',mock)
    page.add_init_script("""localStorage.setItem('jas_voice_device_token','invalid');
        Object.defineProperty(window,'SpeechRecognition',{value:class {}});""")
    url=origin+'kontrolky-a-vystrazna-hlaseni/?activation-test=1'
    page.goto(url)
    page.locator('.js-assistant').first.click()
    box=page.locator('#voice-activation-box')
    expect(box).to_be_visible()
    expect(page.locator('.js-voice')).to_have_count(0)
    box.locator('summary').click()
    expect(box.locator('li')).to_have_count(4)
    expect(box).to_contain_text('Aktivace zatím není spuštěná')
    expect(box.locator('li strong')).to_have_text(['Servisní knížka','Faktury za opravy','Fotka vozu','Hlasový Asistent J&S.'])
    expect(box.locator('.activation-benefits')).to_have_attribute('href',origin+'pomoc/#vyhody-aktivace')
    expect(box.locator('.activation-help')).to_have_attribute('href',origin+'pomoc/')
    expect(box.locator('input[type=file]')).to_have_count(0)
    box.locator('input').fill('BAD')
    box.locator('button').click()
    expect(box).to_contain_text('16 znaků')
    assert not calls
    page.goto(url+'#aktivace=ABCDEFGHJKLMNPQR')
    page.reload()
    if not page.locator('#advisor').is_visible(): page.locator('.js-assistant').first.click()
    if not box.evaluate("b=>b.open"): box.locator('summary').click()
    expect(box.locator('input')).to_have_value('ABCDEFGHJKLMNPQR')
    assert 'aktivace=' not in page.url
    box.locator('button').click()
    expect(page.locator('.js-voice')).to_be_visible()
    assert calls==['claim','challenge','verify'],calls
    page.reload()
    page.locator('.js-assistant').first.click()
    expect(page.locator('.js-voice')).to_be_visible()
    assert calls[-2:]==['challenge','verify']
    page.close()

    for width in (320,390,1280):
        page=browser.new_page(viewport={'width':width,'height':844},is_mobile=width<500,has_touch=width<500)
        page.goto(origin,wait_until='domcontentloaded')
        entry=page.locator('.activation-note a')
        expect(entry).to_have_text('Co získáte po aktivaci?')
        entry.click()
        expect(page).to_have_url(origin+'pomoc/#vyhody-aktivace')
        section=page.locator('#vyhody-aktivace')
        expect(section.locator('h2')).to_be_in_viewport()
        expect(section.locator('li strong')).to_have_text([
            'Servisní knížka','Faktury za opravy','Obrázek vašeho vozu','Hlasový Asistent J&S'])
        for phrase in ('Aktivace zatím není spuštěná','vlastní fotku','Podle VIN',
                       'Zatím se upozornění neposílají','Bez aktivace zůstávají zdarma',
                       'rozpoznání kontrolky z fotky'):
            expect(section).to_contain_text(phrase)
        for summary in section.locator('summary').all():
            summary.click()
        expect(section.locator('details').first.locator('p').first).to_be_visible()
        assert section.evaluate('s=>s.scrollWidth<=s.clientWidth+1')
        expect(section.locator('input')).to_have_count(1)
        expect(section.locator('#demo-code')).to_have_value('JS-DEMO')
        expect(section.locator('button')).to_have_text('Aktivovat ukázku')
        expect(section.locator('a.requires-online')).to_have_attribute('href','../kontrolky-a-vystrazna-hlaseni/#overit-stk')
        print(f'Výhody aktivace – odkaz z úvodu, přehled a podrobnosti OK, {width}px',flush=True)
        page.close()

def check_preview_voice(browser,origin,engine):
    page=browser.new_page(viewport={'width':390,'height':844},has_touch=True)
    page.add_init_script("""
      window.recCount=0; window.readCount=0; window.cancelCount=0;
      Object.defineProperty(window,'SpeechRecognition',{value:class {
        start(){ window.rec=this; recCount++; this.onstart(); }
        stop(){ this.onend(); }
        abort(){ this.aborted=true; }
      }});
      window.voiceResult=(...parts)=>rec.onresult({results:parts.map(transcript=>[{transcript}])});
      Object.defineProperty(window,'SpeechSynthesisUtterance',{value:class {constructor(text){this.text=text}}});
      Object.defineProperty(window,'speechSynthesis',{value:{
        speak(u){window.lastRead=u;readCount++},cancel(){cancelCount++}
      }});
    """)
    page.goto(origin+'kontrolky-a-vystrazna-hlaseni/?voice-test=1')
    page.locator('.js-assistant').first.click()
    d=page.locator('#advisor')
    f=d.locator('#ask-text')
    status=d.locator('[role=status]').first
    def press(name): d.get_by_role('button',name=name,exact=True).click(timeout=4000)
    def listen(): press('Diktovat')
    assert page.evaluate('recCount')==0
    f.fill('Moje auto')
    listen()
    page.evaluate("voiceResult('táhne','doprava')")
    expect(f).to_have_value('Moje auto táhne doprava')
    press('Zrušit')
    page.evaluate("voiceResult('pozdní přepis')")
    expect(f).to_have_value('Moje auto')
    listen()
    page.evaluate("rec.onerror({error:'not-allowed'})")
    expect(f).to_have_value('Moje auto')
    expect(d.locator('.js-voice')).to_contain_text('není povolen')
    listen()
    page.evaluate("voiceResult('ztrácí výkon');rec.onerror({error:'network'});rec.onend()")
    expect(f).to_have_value('Moje auto ztrácí výkon')
    expect(d.locator('.js-voice a')).to_have_attribute('href',origin+'pomoc/')
    expect(d.locator('a[href="tel:112"]')).to_have_count(0)
    for phrase,word in [
        ('Pomoc auto nebrzdi.', 'dál nejeďte'),
        ('Už stojím, svítí červená olejnička.', 'Zůstaňte stát'),
        ('Jedu a rozsvítila se červená olejnička.', 'Bezpečně zastavte'),
        ('Stojíme a z auta šlehají plameny.', 'Všichni ihned'),
        ('Jedeme a zpod kapoty šlehají plameny.', 'Jakmile je to bezpečné'),
        ('Hoří nám auto v tunelu.', 'únikové cestě'),
        ('Měli jsme nehodu, spolujezdec je zraněný.', '112'),
        ('Mám defekt, stojím bezpečně na parkovišti.', '1224'),
        ('Z auta se nekouří, jen mi svítí žlutá kontrolka.', 'přesné hlášení'),
        ('Brzdu prošlápnu až na podlahu.', 'dál nejeďte'),
        ('… olejnička', 'Jakou barvu'),
        ('Už stojíme v tunelu a hoří nám auto.', 'Všichni ihned'),
        ('Auto najednou táhne ke straně.', 'Pevně držte volant')
    ]:
        if d.locator('.advisor-new').is_visible(): press('Nový dotaz')
        f.fill('')
        count=page.evaluate('readCount')
        listen()
        page.evaluate('phrase=>voiceResult(phrase)',phrase)
        press('Zastavit')
        expect(f).to_have_value(phrase)
        expect(status).to_be_empty()
        assert page.evaluate('readCount')==count
        press('Poradit')
        expect(status).to_contain_text(word)
        expect(d.get_by_role('button',name='Zastavit čtení')).to_be_visible()
        assert page.evaluate('readCount')==count+1
        assert word in page.evaluate('lastRead.text') or word in ('112','1224')
        press('Zastavit čtení')
    press('Přečíst nahlas')
    before=page.evaluate('cancelCount')
    listen()
    assert page.evaluate('cancelCount')==before+1
    press('Zavřít')
    expect(d).not_to_be_visible()
    page.wait_for_function('rec.aborted===true')
    page.close()
    print(engine,'13 simulated Czech transcripts, cancellation, microphone denial, network error and speech controls OK',flush=True)

def check_release_alignment(browser, origin):
    # The launcher is still the older page's code when the hub gets a new
    # published script URL. The click must open the hub's release, not its pin.
    page = browser.new_page(viewport={'width':320,'height':650}, is_mobile=True, has_touch=True)
    page.add_init_script('''(() => {
      const original = window.fetch;
      window.advisorHubCacheModes = [];
      window.fetch = function(url, options) {
        if (String(url).endsWith('/kontrolky-a-vystrazna-hlaseni/')) window.advisorHubCacheModes.push(options?.cache);
        return original.call(this, url, options);
      };
    })();''')
    requested = []
    page.on('request', lambda request: requested.append(request.url) if '/warning-search.js?' in request.url else None)
    def rebuild(route):
        response = route.fetch()
        html = re.sub(r'(warning-search[.]js[?]v=)[0-9]+', r'\g<1>999', response.text(), count=1)
        route.fulfill(response=response, body=html)
    page.route(origin+'kontrolky-a-vystrazna-hlaseni/', rebuild)
    page.goto(origin)
    page.locator('.js-assistant').tap()
    field = page.locator('#advisor #ask-text')
    expect(field).to_be_visible()
    field.press_sequentially('200')
    expect(page.locator('#advisor [role=option]')).to_have_count(10)
    assert 'no-cache' in page.evaluate('window.advisorHubCacheModes'), page.evaluate('window.advisorHubCacheModes')
    assert len(requested) == 1 and requested[0].endswith('warning-search.js?v=999'), requested
    print('Release alignment: fresh hub and matching version in an already opened tab', flush=True)
    page.close()


if __name__=='__main__':
    root = Path(os.environ.get('ADVISOR_WEBROOT') or Path(__file__).resolve().parents[1]).resolve()
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root))) as srv:
        Thread(target=srv.serve_forever,daemon=True).start()
        try: run((sys.argv[2] if len(sys.argv)>2 else f'http://127.0.0.1:{srv.server_port}').rstrip('/')+'/',sys.argv[1] if len(sys.argv)>1 else 'chromium')
        finally: srv.shutdown()
