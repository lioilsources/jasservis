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
second_audit = [
    ('Webasto silný kouř a zápach paliva vidím plameny',r'vzdalte se od vozu.*150 nebo 112','/kour-nebo-pozar-auta/#article-now'),
    ('Webasto silný kouř a necítím zápach paliva',r'topení vypněte.*znovu nespouštějte','/nezavisle-topeni-nefunguje/#article-topic-522'),
    ('Webasto silný kouř a zápach paliva při zapnutí',r'topení vypněte.*znovu nespouštějte','/nezavisle-topeni-nefunguje/#article-topic-522'),
    ('Webasto nekouří a necítím zápach paliva, jen netopí',r'!do kontroly ho znovu nespouštějte',None),
    ('Cuká DSG po výměně oleje je nutná adaptace spojek',r'neznamená povinnou adaptaci','/udrzba-dsg-s-tronic/#article-topic-502'),
    ('Tiguan zadní ostřikovač nestříká a v kufru je mokro',r'po dešti či mytí','/voda-v-interieru-a-elektricke-zavady/#article-topic-436'),
    ('Passat B8 DCC klepe na kostkách diagnostika nic nehlásí',r'nevylučuje mechanickou vůli','/dcc-klepani-adaptivniho-podvozku/#article-topic-411'),
    ('DCC bez klepání, zajímá mě záruka',r'!Prázdná paměť závad v ODIS nevylučuje mechanickou vůli',None),
    ('1.5 TSI DSG vibruje sedačka na volnoběh v P i N',r'nejsou důkazem vadné spojky','/klepani-na-volnobeh-a-pri-vypnuti-motoru/#article-topic-462'),
    ('Crafter chvíli dobíjí a chvíli ne po pohnutí konektorem',r'kontrolu spojů','/kontrolka-dobijeni-za-jizdy/#article-topic-441'),
    ('Golf po opravě předku vypadává ACC a Front Assist',r'ověří i kryt a uchycení','/acc-front-assist-nedostupny/#article-topic-505'),
    ('Kufr zlobí jen při pohybu víka nefunguje osvětlení ani kamera',r'kontrolu vedení','/elektricke-viko-kufru-zlobi/#article-topic-509'),
    ('P0234',r'příliš vysoký plnicí tlak','/auto-nahodne-ztraci-vykon/#article-topic-407'),
    ('P0171',r'příliš chudá směs','/odvetrani-klikove-skrine-pcv-tsi-tfsi/#article-topic-409'),
    ('auto náhle nedrží směr a volant ztuhl',r'Bezpečně zastavte a dál nejeďte','/volant-za-jizdy-ztezkne/#article-now'),
    ('auta blikají a svítí červená výstraha dobíjení',r'Bezpečně zastavte','/kontrolka-dobijeni-za-jizdy/#article-topic-441'),
    ('v kabině silně cítím syrový benzín',r'vypněte motor a znovu nestartujte','/louze-pod-autem/#article-now'),
    ('teď začal hořet motor', r'150 nebo 112', '/kour-nebo-pozar-auta/'),
    ('brzdová světla nesvítí a auto špatně brzdí', r'zastavte.*dál nejeďte', '/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
    ('brzdova svetla nesviti a propada se brzdovy pedal', r'zastavte.*dál nejeďte', '/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
    ('zadní brzdová světla nesvítí a spojkový pedál se propadá', r'!dál nejeďte', None),
    ('brzdy jsou v pořádku, zadní brzdové světlo nesvítí', r'nefunkčními brzdovými světly', '/nesviti-brzdova-svetla-auta/'),
    ('sviti zluta konvicka', r'žlutá olejnička.*hladinu', '/oleje/#zluta-olejnicka'),
    ('brzdím a najednou vůbec nic, auto pořád jede', r'zastavte.*dál nejeďte', '/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
    ('za jízdy ztuhnul volant a auto skoro nezatočí', r'zastavte.*dál nejeďte', '/volant-za-jizdy-ztezkne/'),
    ('teplota na max a od motoru se vali para', r'zastavte.*kapotu neotvírejte', '/motor-se-prehriva/'),
    ('v kabině je cítit benzín', r'zastavte.*nestartujte', '/louze-pod-autem/'),
    ('píchl jsem kolo a bok gumy je rozříznutý', r'rozříznutou bočnicí.*dál nejeďte', '/defekt-pneumatiky/'),
    ('kouř z motoru nejde, jen nefunguje ventilátor topení', r'!volejte 150 nebo 112', None),
    ('kouř z motoru nejde, ale motor začal hořet', r'150 nebo 112', '/kour-nebo-pozar-auta/'),
    ('v kabině není cítit benzín', r'!dál.*nejeďte', None),
    ('brzdím a auto pořád jede pomaleji', r'!dál nejeďte', None),
    ('na boku gumy není nic rozříznutého', r'!dál nejeďte', None),
    ('motor nehoří, jen mi nejde topení', r'!volejte 150 nebo 112', None),
    ('auto udelalo divnej zvuk', r'Kdy ten zvuk', None),
    ('na palubce svítí žlutý volant', r'Žlutý symbol volantu', '/volant-za-jizdy-ztezkne/'),
    ('dlouho toci nez chytne za studena', r'startér točí', '/auto-nestartuje/'),
    ('pyka to pri jizde a zmizi kdyz slapnu na brzdu', r'utichne při brzdění', '/brzdy-hluci-nebo-vibruji/'),
    ('dpf a adblue je to to same?', r'DPF a AdBlue nejsou totéž', '/adblue-a-odpocet-do-zakazu-startu/'),
]
try:
    with sync_playwright() as pw:
        browser = getattr(pw, engine).launch(executable_path=os.getenv(engine.upper()))
        for path, width in ((hub,390),('',1200)):
            # Route-based Assistant failure simulation needs the browser's
            # own requests. The offline suite uses a real service worker.
            page = browser.new_page(viewport={'width': width, 'height': 820}, has_touch=width<500, service_workers='block')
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
                if '150 nebo 112' in pattern and not forbidden:
                    assert status.locator('a[href="tel:112"]').count() == 1, (width,q,text)
                if href:
                    assert links and href in links[0],(width,q,text,links)
                if re.search(r'přejezd|kolejích',q) and not forbidden:
                    assert status.locator('a[href="tel:112"]').count()==1,(width,q,text)
            for phrase in ('přestalo to brzdit', 'brzda jde na podlahu', 'pedal brzdy je mekky'):
                ask(phrase, 'zastavte', '/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            ask('smrdí to benzínem', 'zastavte', '/louze-pod-autem/')
            ask('svítí červená konvička', 'tlaku oleje', '/cervena-vystraha-tlaku-oleje/')
            ask('ručička teploty je v červeným', 'přehřátí', '/motor-se-prehriva/')
            ask('přestalo to brzdit motorem', '!bezpečně zastavte', None)
            ask('olej smrdí benzínem', '!po zastavení vypněte motor', None)
            for phrase in ('auto kucká', 'motor jede na tři', 'auto kokta', 'auto koktá', 'motor koktá'):
                ask(phrase, 'Kdy motor vynechává', None)
                expect(dialog.locator('.advisor-choices button')).to_have_count(6)
            dialog.get_by_role('button',name='Při rozjezdu',exact=True).click()
            expect(status).to_contain_text('manuální převodovku')
            for reply, target in [
                ('na volnobeh','/motor-po-startu-vynechava/'),
                ('pri pridani plynu','/auto-ztraci-vykon/'),
                ('za jízdy','/auto-nahodne-ztraci-vykon/'),
                ('bliká kontrolka motoru','/sviti-nebo-blika-kontrolka-motoru/'),
                ('auto nebrzdí','/brzdovy-pedal-ztvrdl-nebo-se-propada/')]:
                ask('auto kokta','Kdy motor vynechává',None)
                ask(reply,'',target,reset=False)
            ask('auto koktá P0301','P0301','/motor-po-startu-vynechava/')
            ask('auto kokta a sviti cervena olejnicka','vypněte motor','/cervena-vystraha-tlaku-oleje/')
            # Spoken Czech, typed follow-ups, buttons and changes of topic.
            for phrase in ('v kabině jako sauna','v aute se pecu','v kabine jak v saune','je mi v autě vedro','fouká jen teplý','z výdechů jde jen teplo'):
                ask(phrase,'po zapnutí klimatizace','/klimatizace-prestava-chladit/')
                expect(dialog.locator('.advisor-choices button')).to_have_count(6)
            for phrase, target in [
                ('od začátku','#article-now-title'),('po chvili','#article-meaning-title'),
                ('v koloně','#article-ac-only-cools-moving-title'),('u řidiče','/klimatizace-prestava-chladit/'),
                ('fouka slabe','#article-cabin-filter-evaporator-title'),('nic nefouká','/ventilator-kabiny-nefunguje/'),
                ('přestaly fungovat brzdy','/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
                ('motor se přehřívá','/motor-se-prehriva/')]:
                ask('v kabine jako sauna','po zapnutí klimatizace',None)
                ask(phrase,'',target,reset=False)
            ask('klima nechladi','proud vzduchu','/opravy-diagnostika-plneni-klimatizaci/')
            dialog.get_by_role('button',name='Přestane po chvíli',exact=True).click(timeout=4000)
            expect(status).to_contain_text('stejně silný')
            ask('slabě','proud slabý','#article-cabin-filter-evaporator-title',reset=False)
            ask('v autě mrznu','po zahřátí','/auto-netopi-ventilator-fouka/')
            ask('nic nejde','ventilátor','/ventilator-kabiny-nefunguje/',reset=False)
            ask('v kabině je vedro a motor se přehřívá','zastavte','/motor-se-prehriva/')
            ask('z výdechů nic nejde','ventilátor','/ventilator-kabiny-nefunguje/')
            ask('nejde mi natočit auto','pokus','/auto-nestartuje/')
            ask('něco mi tam bouchá','klepání',None)
            ask('v rejdu','otáčení volantem','#article-front-suspension-noises-title',reset=False)
            ask('za jízdy','pravidelné cvakání','#article-cv-joint-boot-title',reset=False)
            ask('volant kope','chvění volantu','/auto-tahne-ke-strane/')
            ask('po přezutí','výměně kol','#article-after-wheel-change-title',reset=False)
            ask('rádio bluetooth přerušuje','odpojí','/infotainment-nefunguje-spravne/')
            ask('jen zvuk','hovoru','/infotainment-nefunguje-spravne/',reset=False)
            ask('pripojeni telefonu vypadava','zvuk','/infotainment-nefunguje-spravne/')
            ask('i displej','logo','#article-mib3-title',reset=False)
            ask('auto hopsá na dírách','nerovnosti','/auto-se-houpe-nebo-je-nestabilni/')
            for wording, reply, guide in [
                ('Octavia 3 skáče', 'na dírách', 'auto-se-houpe-nebo-je-nestabilni/'),
                ('golf poskakuje', 'při brzdění', 'brzdy-hluci-nebo-vibruji/'),
                ('hopsá to po cestě', 'na nerovnostech', 'auto-se-houpe-nebo-je-nestabilni/'),
                ('skáče', 'při rozjezdu', 'auto-pri-rozjezdu-cuka/'),
                ('poskakuje', 'na nerovnostech', 'auto-se-houpe-nebo-je-nestabilni/'),
                ('auto skace', 'pri brzdeni', 'brzdy-hluci-nebo-vibruji/'),
                ('auto poskakuje', 'při přidání plynu', 'auto-pri-rozjezdu-cuka/#guide-driveshaft'),
                ('poskakuje', 'stěrače', 'sterace-prestaly-stirat/#article-topic-427'),
                ('skáče', 'přestaly fungovat brzdy', 'brzdovy-pedal-ztvrdl-nebo-se-propada/'),
            ]:
                ask(wording, 'Co přesně poskakuje', None)
                expect(dialog.locator('li a:visible')).to_have_count(0)
                ask(reply, '', '/' + guide, reset=False)
            ask('poskakuje', 'Co přesně poskakuje', None)
            dialog.get_by_role('button', name='Na nerovnostech', exact=True).click(timeout=4000)
            expect(dialog.locator('li a:visible').first).to_have_attribute('href', re.compile('/auto-se-houpe-nebo-je-nestabilni/'))
            ask('při brzdění auto poskakuje', 'pedálu', '/brzdy-hluci-nebo-vibruji/')
            ask('Rozsvítila se žlutá olejnička.',r'žlutá','/oleje/#zluta-olejnicka')
            ask('Hladina je správná.',r'nedolévejte','/oleje/#zluta-olejnicka',reset=False)
            ask('Svítí červená olejnička',r'vypněte motor','/cervena-vystraha-tlaku-oleje/')
            ask('Hladina je v pořádku',r'dál nejeďte','/cervena-vystraha-tlaku-oleje/',reset=False)
            for q,pattern,href in cases+additional+second_audit:
                ask(q,pattern,href)
            ask('P0299',r'P0299',None)
            ask('brzdy skoro vůbec nereagujou',r'zastavte',None,reset=False)
            ask('něco drhne',r'',None)
            ask('motor chcípl na kolejích',r'volejte 112',None,reset=False)
            ask('P0299',r'P0299',None)
            ask('teď začal hořet motor',r'150 nebo 112','/kour-nebo-pozar-auta/',reset=False)
            ask('klimatizace fouká teplý vzduch',r'klimatizace',None)
            ask('jen na straně řidiče',r'Chladí|klimatizace chladí jen na jedné straně','/klimatizace-prestava-chladit/',reset=False)
            ask('Do kdy platí STK podle VIN?',r'Platnost STK','/#overit-stk')
            ask('Kde ho najdu?',r'kolonce E','/identifikace-vozu-vin/',reset=False)
            ask('V autě smrdí vejfuk a bolí nás hlava',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            expect(status.locator('a[href="tel:155"]')).to_be_visible()
            ask('V autě nesmrdí vejfuk, jen se mlží skla',r'!čerstvý vzduch',None)
            ask('Není tam kouř, do auta jdou spaliny',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            ask('Necítím plíseň, z výdechů jde smrad výfuku',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            # revision 5: the review of revision 4 (several mentions, end and symptoms; an end without symptoms gets the
            # article's carbon monoxide note, never reassurance)
            ask('Necítím spaliny venku, v autě cítím spaliny',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            ask('Spaliny v kabině už nejsou, ale motá se mi hlava',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            ask('Spaliny v kabině už necítím, ale bolí mě hlava',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            ask('Spaliny v kabině už přestaly',r'oxid uhelnatý.*bez zápachu','/spaliny-v-kabine/')
            # revision 6: the review of revision 5 (vehicle words, symptoms of another person, a device that is not a place)
            ask('V dodávce jsou cítit spaliny.',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            ask('Spaliny v kabině zmizely, manželce se točí hlava.',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            ask('Spaliny jsou venku. V kabině běží ventilace.',r'!čerstvý vzduch',None)
            ask('Spaliny už v autě necítím a nikomu není zle',r'oxid uhelnatý.*bez zápachu','/spaliny-v-kabine/')
            # revision 7: a sentence about another event adds nothing; a sentence about the smell adds its place
            ask('Spaliny občas cítím u zadního nárazníku. V kabině pouze slyším hučení od kol.',r'!čerstvý vzduch',None)
            ask('Nedokážu vyloučit, že jsou to spaliny. Cítíme to oba uvnitř vozu.',r'čerstvý vzduch.*155.*112','/spaliny-v-kabine/')
            ask('Teplota 120, začala se vařit voda pod kapotou',r'zastavte.*kapotu neotvírejte','/motor-se-prehriva/')
            ask('Červená kontrolka dobíjení a ztěžkl volant',r'zastavte.*dál nejeďte','/volant-za-jizdy-ztezkne/')
            ask('Mám na gumě šišku, na dálnici v pravém pruhu',r'dál nejeďte','/defekt-pneumatiky/')
            ask('Na gumě nemám šišku, jen je sjetá',r'!s boulí',None)
            ask('Do benziňáku sem natankoval dizl a už jedu',r'bezpečně zastavte','/spatne-natankovane-palivo/')
            ask('Dým z motoru už nejde a auto je vypnuté, můžu pokračovat?',r'dál nejeďte.*nestartujte','/kour-nebo-pozar-auta/')
            ask('Po nárazu uniká z vozu benzín a začíná hořet',r'150 nebo 112','/kour-nebo-pozar-auta/')
            ask('Od kola se kouří a je cítit spálenina',r'150 nebo 112','/kour-nebo-pozar-auta/')
            ask('Pedál brzdy se po chvilce propadne k podlaze, přitom pořád brzdí',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            ask('ID.4 svítí červená baterka a píše, abych ihned zastavil',r'zastavte.*dál nejeďte','/pomoc/')
            ask('Za lijáku stěrače stojí a nevidím na cestu',r'zastavte.*dál nejeďte','/sterace-prestaly-stirat/')
            ask('Do kdy mám technickou a mám platnou dálniční známku',r'STK.*SPZ','/#overit-stk')
            expect(dialog.locator('a[href^="https://edalnice.gov.cz"]')).to_be_visible()
            for q,pattern in (('Pedál jde k podlaze',r'brzdový pedál.*bezpečně zastavte'),('Brzdy nefungují',r'bezpečně zastavte')):
                field.fill(q)
                expect(dialog.locator('.advisor-hints p')).to_have_text(re.compile(pattern,re.I))
                ask(q,pattern,None)
            for q,heading in (('cena','Ceník služeb'),('cena stk','Ceny STK'),('cena klimy','Ceny servisu klimatizace'),('Golf 7','Volkswagen Golf 7'),('Octavia','Škoda Octavia'),('Kodiaq','Škoda Kodiaq'),('Passat','Volkswagen Passat')):
                field.fill(q)
                expect(dialog.get_by_role('option').first).to_contain_text(heading)
            field.press('Escape')
            expect(dialog).to_be_visible()
            field.press('Escape')
            expect(dialog).not_to_be_visible()
            page.locator('.js-assistant,.js-assistant-launch').first.click()
            ask('Potřebuju diagnostiku ODIS',r'ODIS',None)
            ask('Kolik to stojí?',r'1.?350 Kč','/#polozka-diagnostika-odis',reset=False)
            ask('Můžu na to počkat?',r'60 minut.*možnost počkat.*kancelář','/#kontakt-kancelar',reset=False)
            ask('A kolik to stojí?',r'1.?350 Kč','/#polozka-diagnostika-odis',reset=False)
            ask('Za jízdy brzdy nefungují',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/',reset=False)
            for car in ('Škoda Elroq','Audi Q4 e-tron','VW ID. Buzz','VW e-Golf','e-Transporter','Octavia iV'):
                ask('Hodinová sazba elektropráce na '+car,r'Elektropráce mají vlastní sazbu','/#polozka-t5-0')
                expect(dialog.locator('a[href$="#polozka-t5-0"] .advice-price')).to_have_text(re.compile(r'2.?000 Kč'))
                assert dialog.locator('a[href$="#polozka-prace-elektrikar"]').count()==0
            ask('Hodinová sazba elektropráce na Crafteru',r'Elektropráce mají vlastní sazbu','/#polozka-prace-elektrikar')
            ask('Hodinová sazba elektropráce',r'běžný vůz, elektromobil, nebo hybrid',None)
            assert dialog.locator('a[href$="#polozka-t5-0"],a[href$="#polozka-prace-elektrikar"]').count()==0
            ask('Hodinová sazba elektropráce na Octavia IV',r'běžný vůz, elektromobil, nebo hybrid',None)
            ask('Hodinová sazba za vysokonapěťové elektropráce na Elroq',r'vysokonapěťových komponent neprovádíme',None)
            assert dialog.locator('a[href$="#polozka-t5-0"]').count()==0
            ask('Hodinová sazba za mechanické práce na Octavia iV',r'Octavia.*1.?200 Kč','/#cenik-hodinove-sazby')
            ask('Hodinová sazba práce na Crafteru',r'Crafter.*1.?500 Kč.*mechanické práce','/#polozka-t2-2')
            ask('Hodinová sazba Kodiaq',r'Kodiaq.*1.?400 Kč.*mechanické práce','/#cenik-hodinove-sazby')
            ask('Hodinová sazba mechanické práce na VW ID.4',r'ID.4.*1.?300 Kč.*mechanické práce','/#polozka-t4-2')
            ask('Hodinová sazba pro e-Crafter',r'e-Crafter.*1.?500 Kč.*mechanické práce','/#polozka-t4-7')
            ask('Cena servisu klimatizace R744 na ID.4 včetně chladiva',r'nezahrnuje doplněné chladivo','/#polozka-klima-r744')
            expect(dialog.locator('a[href$="#polozka-klima-r744"] .advice-price')).to_have_text(re.compile(r'3.?600 Kč'))
            expect(dialog.locator('a[href$="#polozka-chladivo-r744"] .advice-price')).to_have_text(re.compile(r'2 Kč.*1 g'))
            ask('Cena servisu klimatizace R744 na VW ID.4 Crozz',r'trh mimo EU','/autoservis/')
            for q,pattern,href in [
                ('Jsem na D5 v jízdním pruhu a auto jen cvaká',r'volejte hned 112','/pomoc/#highway-heading'),
                ('Zpod kapoty jde jen bílá pára a ručička je na max',r'zastavte.*kapotu neotvírejte','/motor-se-prehriva/'),
                ('Natankoval sem benál do nafty',r'nestartujte','/spatne-natankovane-palivo/'),
            ]:
                field.fill(q)
                expect(dialog.locator('.advisor-hints p')).to_have_text(re.compile(pattern,re.I))
                if '112' in pattern:
                    expect(dialog.locator('.advisor-hints a[href="tel:112"]')).to_be_visible()
                ask(q,pattern,href)
            for q,pattern in [
                ('Nejsem v jízdním pruhu, jsem na krajnici D5 a auto jen cvaká',r'!volejte hned 112'),
                ('Jedeme po D5 v levém pruhu a rádio jen cvaká',r'!volejte hned 112'),
                ('Žádná bílá pára zpod kapoty, jen nejde topení',r'!kapotu neotvírejte'),
                ('Bílá pára z výfuku za studena',r'!kapotu neotvírejte'),
            ]:
                ask(q,pattern,None)
            ask('Něco mi bouchá',r'Kdy a odkud se klepání',None)
            expect(dialog.locator('.advisor-choices button')).to_have_text(
                ['Na nerovnostech','Při zatáčení nebo v rejdu','Na volnoběh nebo při vypnutí','Při brzdění'])
            assert not dialog.locator('li a:visible').count()
            ask('Jen když přejedu díru',r'klepnutí od jednoho kola','/klepani-napravy-na-nerovnostech/',reset=False)
            ask('Zleva',r'vpředu, nebo vzadu','/klepani-napravy-na-nerovnostech/',reset=False)
            ask('Něco mi bouchá zleva přes díry',r'vpředu, nebo vzadu','/klepani-napravy-na-nerovnostech/')
            for typed in ('Auto nejede','nejede to','Moje auto mi vůbec nejede'):
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text('Upřesnit, proč auto nejede')
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text('Co přesně se děje?')
                expect(dialog.locator('.advisor-choices button')).to_have_text(
                    ['Motor nenastartuje','Motor běží, ale auto se nerozjede','Auto jede, ale ztrácí výkon'])
                assert not dialog.locator('li a:visible').count()
            for choice,pattern,target in (
                ('Motor nenastartuje','úplné ticho','/auto-nestartuje/'),
                ('Motor běží, ale auto se nerozjede','jde zařadit','/pomoc/'),
                ('Auto jede, ale ztrácí výkon','přidání plynu','/auto-ztraci-vykon/'),
            ):
                ask('Auto nejede',r'Co přesně se děje',None)
                dialog.get_by_role('button',name=choice,exact=True).click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Auto nejede',r'Co přesně se děje',None)
            ask('vrčí ale stojí',r'jde zařadit','/pomoc/',reset=False)
            ask('Auto nejede',r'Co přesně se děje',None)
            ask('netahne',r'přidání plynu','/auto-ztraci-vykon/',reset=False)
            ask('Auto nejede',r'Co přesně se děje',None)
            ask('Stojím v levém pruhu na dálnici a auto nejede',r'volejte hned 112','/pomoc/#highway-heading',reset=False)
            ask('Auto nejede do kopce',r'ztrácí výkon','/auto-ztraci-vykon/')
            ask('Jak se dozvím datum STK?',r'platnost STK.*VIN','/#overit-stk')
            ask('Kde ho najdu?',r'kolonce E','/identifikace-vozu-vin/',reset=False)
            ask('Kam ho mám zadat?',r'platnost STK.*VIN','/#overit-stk',reset=False)
            ask('Svítí kontrolka oleje',r'červená|žlutá',None)
            field.fill('červená')
            expect(dialog.locator('.advisor-hints p')).to_contain_text('Dál nejeďte')
            field.press('Enter')
            expect(status).to_contain_text('Dál nejeďte')
            ask('Můžu dojet domů?',r'vypněte motor.*dál nejeďte','/cervena-vystraha-tlaku-oleje/',reset=False)
            ask('Svítí kontrolka oleje',r'červená|žlutá',None)
            ask('Červená nesvítí, je žlutá',r'žlutá olejnička.*hladinu','/oleje/#zluta-olejnicka',reset=False)
            ask('Můžu pokračovat?',r'žlutá olejnička.*hladinu','/oleje/#zluta-olejnicka',reset=False)
            for typed in ('Auto nestartuje','skodovka mi nechce chytnout','motor nenastartuje'):
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text('Auto nestartuje: upřesnit projev')
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text('cvaknutí')
                expect(dialog.locator('.advisor-choices button')).to_have_text(
                    ['Je úplné ticho','Jen to cvakne nebo cvaká','Startér točí, ale motor nechytne'])
            for choice,pattern in (
                ('Je úplné ticho','přístrojový štít'),
                ('Jen to cvakne nebo cvaká','nepotvrdí vadnou baterii'),
                ('Startér točí, ale motor nechytne','obvyklou rychlostí'),
            ):
                ask('Auto nestartuje',r'cvaknutí','/auto-nestartuje/')
                dialog.get_by_role('button',name=choice,exact=True).click()
                expect(status).to_contain_text(pattern)
                ask('Po delším stání',r'po delším stání.*'+pattern,'/auto-nestartuje/',reset=False)
            ask('Auto nestartuje',r'cvaknutí','/auto-nestartuje/')
            ask('ticho',r'přístrojový štít','/auto-nestartuje/',reset=False)
            ask('Auto nestartuje',r'cvaknutí','/auto-nestartuje/')
            ask('tocí a nechyta',r'obvyklou rychlostí','/auto-nestartuje/',reset=False)
            ask('Auto nestartuje',r'cvaknutí','/auto-nestartuje/')
            ask('Omylem jsem natankoval jiné palivo a ještě jsem nenastartoval',r'nezapínejte zapalování','/spatne-natankovane-palivo/',reset=False)
            ask('Auto nestartuje',r'cvaknutí','/auto-nestartuje/')
            ask('Jen cvakne',r'cvaknutí','/auto-nestartuje/',reset=False)
            ask('Za studena',r'za studena.*cvaknutí','/auto-nestartuje/',reset=False)
            field.fill('skube')
            hint=dialog.get_by_role('option').first
            expect(hint).to_contain_text('Upřesnit cukání nebo škubání')
            hint.tap() if width<500 else hint.click()
            expect(dialog.locator('.advisor-choices button')).to_have_text(
                ['Při rozjezdu','Při přeřazení','Motor vynechává po startu','Při brzdění'])
            assert not dialog.locator('li a:visible').count()
            for choice,pattern,target in (
                ('Při rozjezdu','za studena','/auto-pri-rozjezdu-cuka/'),
                ('Při přeřazení','manuální převodovku','/auto-pri-rozjezdu-cuka/'),
                ('Motor vynechává po startu','po studeném startu','/motor-po-startu-vynechava/'),
                ('Při brzdění','brzd','/brzdy-hluci-nebo-vibruji/'),
            ):
                ask('Auto cuká',r'Kdy vůz cuká',None)
                dialog.get_by_role('button',name=choice,exact=True).click()
                expect(status).to_contain_text(re.compile(pattern,re.I))
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Škube to',r'Kdy vůz cuká',None)
            ask('pri prerazeni',r'manuální převodovku','/auto-pri-rozjezdu-cuka/',reset=False)
            ask('Cuká',r'Kdy vůz cuká',None)
            ask('bliká kontrolka motoru a auto cuká',r'zastavte','/sviti-nebo-blika-kontrolka-motoru/',reset=False)

            for typed,title,pattern in (
                ('huci','Upřesnit hučení','Kdy a odkud se hučení'),
                ('piští','Upřesnit pískání','Kdy se pískání ozývá'),
                ('skripe','Upřesnit skřípání','Kdy se skřípání ozývá'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                assert not dialog.locator('li a:visible').count()
                for label in ('Za jízdy od kola','Při brzdění','Při zrychlování'):
                    expect(dialog.get_by_role('button',name=label,exact=True)).to_be_visible()
                dialog.get_by_role('button',name='Za jízdy od kola',exact=True).click()
                if typed=='huci':
                    expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile('/huceni-od-kola-za-jizdy/'))
                else:
                    expect(status).to_contain_text('Od kterého kola zvuk slyšíte?')
            for label, reply in (
                ('Při zrychlování','uby[l] výkon'),
                ('Po startu nebo na volnoběh','motorového prostoru'),
                ('Při brzdění','brzd'),
            ):
                ask('Bručí',r'Kdy a odkud se hučení',None)
                dialog.get_by_role('button',name=label,exact=True).click()
                expect(status).to_contain_text(re.compile(reply,re.I))
            ask('Píská',r'Kdy se pískání ozývá',None)
            ask('když přidám plyn',r'ubyl výkon',None,reset=False)
            ask('houká turbo jako sanitka',r'neprokazuje závadu turba',None)
            ask('Skřípe',r'Kdy se skřípání ozývá',None)
            ask('auto teď špatně brzdí',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/',reset=False)
            for typed,title,pattern,target in (
                ('Jaký motorový olej podle VIN?','Motorový olej podle VIN','Samotná viskozita','/rady-pro-ridice/oleje/'),
                ('jaky olej dle vinu','Motorový olej podle VIN','dokumentaci výrobce','/rady-pro-ridice/oleje/'),
                ('Po výměně ramen chci geometrii','Geometrie po výměně ramen','ověřit geometrii','/geometrie-vozidla/'),
                ('Zavoláte mi před vícepracemi?','Domluva a schvalování víceprací','bez vašeho souhlasu','/cenik/#jak-probiha-zakazka'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            field.fill('jaký olej do DSG podle VIN')
            expect(dialog.get_by_role('option').filter(has_text='Motorový olej podle VIN')).to_have_count(0)
            ask('Kde najdu VIN?',r'kolonc','/identifikace-vozu-vin/')
            ask('Svítí červená olejnička a chci zjistit olej podle VIN',r'vypněte motor','/cervena-vystraha-tlaku-oleje/')
            for typed,title,pattern in (
                ('Svítí ABS nebo ESP','Kontrolka ABS nebo ESP','protiblokovací'),
                ('bliká ESP','Kontrolka ESP nebo ESC','zásah stabilizace'),
                ('sviti airbag srs','Kontrolka airbagu nebo SRS','zádržný systém'),
                ('Svítí opotřebení brzdových destiček','Kontrolka brzdových destiček','kolik kilometrů'),
                ('Svítí PASSENGER AIRBAG OFF','Vypnutý airbag spolujezdce','není to totéž'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(re.compile(pattern,re.I))
            ask('Svítí ABS a červená kontrolka brzd',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            ask('Airbag svítí červeně',r'bezpečné, zastavte','/kompletni-diagnostika-vaseho-vozu/')
            ask('Svítí kontrolka opotřebení destiček a brzdy skoro vůbec nereagují',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            ask('Airbag nesvítí a svítí ABS',r'protiblokovací','/kompletni-diagnostika-vaseho-vozu/')
            ask('Svítí kontrolka opotřebení destiček a červená kontrolka brzd',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            field.fill('ABS nesvítí')
            expect(dialog.get_by_role('option').filter(has_text='Kontrolka ABS nebo ESP')).to_have_count(0)
            for typed,title,pattern,target in (
                ('Touareg přes noc klesne na jednu stranu','Vůz po stání klesne na jednu stranu','vzduchovým odpružením','/auto-se-houpe-nebo-je-nestabilni/#practice-air-level'),
                ('Q7 nedrzi vysku podvozku','Vůz po stání klesne na jednu stranu','co hlásí displej','/auto-se-houpe-nebo-je-nestabilni/#practice-air-level'),
                ('Praštím kolem do obrubníku, co ověřit?','Kontrola po nárazu do obrubníku nebo výmolu','pneumatiku a ráfek','/naraz-do-vymolu-nebo-obrubniku/#article-now'),
                ('Po výměně škrticí klapky kolísá volnoběh','Kolísání volnoběhu po výměně škrticí klapky','základní nastavení','/zakladni-nastaveni-po-vymene-dilu/#practice-basic'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            field.fill('Touareg přes noc klesne napětí baterie')
            expect(dialog.get_by_role('option').filter(has_text='Vůz po stání klesne')).to_have_count(0)
            ask('Najel jsem na obrubník a auto špatně brzdí',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            for typed,title,pattern,target in (
                ('Servis Škoda Octavia podle VIN','Servis Škoda Octavia podle VIN','pravidelnou údržbu','/servis-skoda/'),
                ('servis oktavie dle vinu','Servis Škoda Octavia podle VIN','servisní plán z VIN nevyhledá','/servis-skoda/'),
                ('P0016','P0016','nesoulad poloh','/kdy-menit-rozvody/#timing-correlation'),
                ('P0016 00','P0016','Kód sám nepotvrzuje vadný snímač','/kdy-menit-rozvody/#timing-correlation'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('P0016 P0301',r'P0016.*nesoulad poloh.*P0301.*nepotvrzují společnou příčinu',None)
            ask('P0016 P001600',r'nesoulad poloh','/kdy-menit-rozvody/#timing-correlation')
            ask('P0016 a svítí červená olejnička',r'vypněte motor','/cervena-vystraha-tlaku-oleje/')
            for typed,title,pattern,target in (
                ('Nabíjecí kabel nejde vytáhnout','Nabíjecí kabel nejde odpojit','Konektor nepáčte','/elektromobil-nenabiji/#article-locked-plug'),
                ('Neodemkne se volant','Zámek řízení se neuvolní','vůz odstavený','/volant-za-jizdy-ztezkne/#practice-steer-lock'),
                ('Elektrický kufr padá dolů','Elektrické víko kufru nedrží','Ustupte z dráhy','/elektricke-viko-kufru-zlobi/#article-now'),
                ('Odtah do J&S dnes večer','Odtah do J&S mimo otevírací dobu','po potvrzení převzetí','/pomoc/#tow-heading'),
                ('Kde stáhnu kartičku Rady do auta?','Stáhnout nebo vytisknout kartičku','Tisk kartičky','/karticka-rychle-pomoci/#tisk-karticky'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Za jízdy ztuhnul volant a auto skoro nezatočí',r'zastavte.*dál nejeďte','/volant-za-jizdy-ztezkne/')
            for typed,title,pattern,target in (
                ('Front Assist hlásí chybu','Front Assist hlásí závadu','Nespoléhejte','/acc-front-assist-nedostupny/'),
                ('Ve světlometu stojí voda','Voda uvnitř světlometu','není totéž co lehké přechodné zamlžení','/svetlomet-se-mlzi-zevnitr/#article-action'),
                ('Audi quattro: jaký olej se mění?','Olej v pohonu Audi quattro','samostatné náplně','/udrzba-pohonu-4x4/'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            field.fill('Jaký motorový olej do Audi quattro?')
            expect(dialog.get_by_role('option').filter(has_text='Olej v pohonu Audi quattro')).to_have_count(0)
            field.fill('Světlomet se jen mlží, voda v něm není')
            expect(dialog.get_by_role('option').filter(has_text='Voda uvnitř světlometu')).to_have_count(0)
            ask('Front Assist hlásí chybu a brzdy skoro vůbec nereagují',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            for typed,title,pattern,target in (
                ('SOS svítí červeně','Červené SOS nebo porucha eCall','z telefonu','/cervena-kontrolka-ecall/#article-now'),
                ('Golf eTSI hlásí závadu 48 V','Hlášení o síti 48 V','nelze určit, který díl','/porucha-48v-site/#article-now'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Golf eTSI hlásí závadu 48 V a STOP',r'zastavte.*dál nejeďte','/porucha-48v-site/#article-now')
            ask('SOS svítí červeně, měli jsme nehodu a spolujezdec nedýchá',r'112|155',None)
            field.fill('SOS kontrolka už nesvítí červeně')
            expect(dialog.get_by_role('option').filter(has_text='Červené SOS nebo porucha eCall')).to_have_count(0)
            for typed,title,pattern,target in (
                ('Emergency Assist nefunguje','Emergency Assist hlásí závadu','není totéž co Front Assist ani Travel Assist','/acc-front-assist-nedostupny/#article-travel-assist'),
                ('Dekarbonizace TSI: poznám zanesené sání?','Karbon na sacích ventilech','neprokáže karbon','/karbonovani-motoru-tsi/'),
                ('TDI vynechává, je to vstřikovač?','Vynechávání TDI a podezření na vstřikovač','nepotvrdí vadný vstřikovač','/auto-ztraci-vykon/#practice-rail-injectors'),
                ('Hladina oleje stoupá a olej je cítit naftou','Hladina motorového oleje stoupá','Další olej nedoplňujte','/oleje/#article-rising-oil'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Hladina oleje stoupá a svítí červená olejnička',r'vypněte motor','/cervena-vystraha-tlaku-oleje/')
            field.fill('Hladina oleje nestoupá a olej není cítit naftou')
            expect(dialog.get_by_role('option').filter(has_text='Hladina motorového oleje stoupá')).to_have_count(0)
            for typed,title,pattern,target in (
                ('DSG řadí jen sudé','DSG řadí jen liché nebo sudé stupně','neurčuje vadný díl','/prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-odd-even-gears'),
                ('jen liché a nejde zpátečka','DSG řadí jen liché nebo sudé stupně','bezpečně odstavte','/prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-odd-even-gears'),
                ('Tiguan eHybrid 1.5 je v režimu dvou válců?','ACT: režim dvou aktivních válců','eHybrid samo nepotvrzuje','/auto-pri-rozjezdu-cuka/#article-act-cylinder-mode'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('P173500 – co mám vyměnit?',r'P173500.*(?:protokolu|zápis|význam)','/co-znamena-chybovy-kod/')
            ask('DSG řadí jen sudé a vůz špatně brzdí',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            for typed,title,pattern,target in (
                ('Climatronic cvaká pod palubkou','Cvakání Climatronicu','nepotvrzuje vadný servomotor','/auto-netopi-ventilator-fouka/#article-climatronic-clicking'),
                ('Pod palubkou cvaka pri zmene teploty','Cvakání Climatronicu','při změně teploty','/auto-netopi-ventilator-fouka/#article-climatronic-clicking'),
                ('Jedna strana topí a druhá strana fouká studeně','Topení funguje jen na jedné straně','stejnou teplotu','/auto-netopi-ventilator-fouka/#article-heating-one-side'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            for typed,title,pattern,target in (
                ('ucpane odtoky panoramy','Odtoky panoramatické střechy','nepotvrzuje ucpaný odtok','/voda-v-interieru-a-elektricke-zavady/#article-sunroof-drains'),
                ('tece mi kolem sibru','Odtoky panoramatické střechy','nečistěte drátem','/voda-v-interieru-a-elektricke-zavady/#article-sunroof-drains'),
                ('voda pod steraci po desti','Odtoky pod stěrači','bez demontáže krytu','/voda-v-interieru-a-elektricke-zavady/#article-water-from-windscreen-cowl'),
                ('odtokove kanalky torpeda','Odtoky pod stěrači','Vlhkost může mít více příčin','/voda-v-interieru-a-elektricke-zavady/#article-water-from-windscreen-cowl'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            for typed in ('fazovy posun vacky u V6 TDI','jak zmerit rozvodovy retez 2.0 TSI pres ODIS'):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text('Kontrola rozvodového řetězu')
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text('není přímým měřením délky řetězu')
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile('/kdy-menit-rozvody/#article-chain-phase'))
            ask('P0016 a svítí červená olejnička',r'vypněte motor','/cervena-vystraha-tlaku-oleje/')
            for typed in ('P0401','cisteni sani u EA288','čištění EGR u TDI'):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text('Sání a EGR u TDI')
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text('ne potvrzenou závadu ventilu')
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile('/auto-ztraci-vykon/#article-tdi-egr-cleaning'))
            ask('Můžu pokračovat v jízdě P0401?',r'nestačí k posouzení bezpečnosti jízdy','/co-znamena-chybovy-kod/')
            ask('P0401 a svítí červená olejnička',r'vypněte motor','/cervena-vystraha-tlaku-oleje/')
            for typed in ('vybita 12v baterie a nejde odbrzdit','mrtva baterka a volic zustal v P','bez proudu a drzi rucka'):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text('Vybitá 12V baterie a zablokovaný vůz')
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text('netahejte vůz na laně')
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile('/odtah-nepojizdneho-vozu/#article-locked-tow-12v'))
            field.fill('vybitá baterie v klíči a volič zůstal v P')
            expect(dialog.get_by_role('option').filter(has_text='Vybitá 12V baterie a zablokovaný vůz')).to_have_count(0)
            field.fill('vybitá trakční baterie a nejde odbrzdit')
            expect(dialog.get_by_role('option').filter(has_text='Vybitá 12V baterie a zablokovaný vůz')).to_have_count(0)
            ask('Vybitá baterie, nejde odbrzdit a auto hoří',r'150 nebo 112','/kour-nebo-pozar-auta/')
            for typed in ('vybiji se baterka pres noc','autobaterie je do rana mrtva','mereni klidoveho odberu'):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text('Vybíjení 12V baterie při stání')
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text('po uspání elektroniky')
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile('/slaba-12v-baterie/#article-overnight-12v'))
            for unrelated in ('baterie v klíči se vybíjí přes noc','trakční baterie je do rána vybitá','12V baterie se přes noc nevybíjí'):
                field.fill(unrelated)
                expect(dialog.get_by_role('option').filter(has_text='Vybíjení 12V baterie při stání')).to_have_count(0)
            ask('Baterka je ráno vybitá a teď auto hoří',r'150 nebo 112','/kour-nebo-pozar-auta/')
            for typed,title,pattern,target in (
                ('EA888 mizí chladicí kapalina','Únik chladicí kapaliny','společný původ','/ubyva-chladici-kapalina/#article-ea888-coolant-leak'),
                ('2.0 TSI teče vodní pumpa','Únik chladicí kapaliny','nádržku neotvírejte','/ubyva-chladici-kapalina/#article-ea888-coolant-leak'),
                ('EA888 PCV podtlak u víčka oleje','Odvětrání klikové skříně','nepotvrzují vadné PCV','/motor-spotrebovava-olej/#practice-pcv'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Škoda Octavia svítí ABS',r'[Ss]vítí pouze ABS',None)
            expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(r'/kontrolky-skoda/(?:\?[^#]*)?#kontrolka-abs-fault-skoda$'))
            ask('Svítí ABS a ESP',r'ABS a ESP.*červená výstraha',None)
            expect(dialog.locator('li a:visible').filter(has_text=re.compile(r'ABS',re.I)).first).to_be_visible()
            ask('EA888 PCV a svítí červená olejnička',r'vypněte motor','/cervena-vystraha-tlaku-oleje/')
            for typed,title,pattern,target in (
                ('Na Enyaqu svítí želva','Symbol želvy','doplňte stav nabití','/elektromobil-omezil-vykon/#article-now'),
                ('Prohlídka auta před koupí','Checklist pro prohlídku','nenahrazuje nezávislou prohlídku','/kontrola-ojetiny-pred-koupi/#kontrola-ojetiny-checklist'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Na Enyaqu svítí želva a auto hoří',r'150 nebo 112','/kour-nebo-pozar-auta/')
            for typed,title,pattern,target in (
                ('Nehoda v zahraničí, jak postupovat?','Nehoda v zahraničí','v EU 112','/dopravni-nehoda-v-zahranici/#article-now'),
                ('Mohu dolít G12evo do G13?','Dolití G12evo','Horkou nádržku neotvírejte','/chladici-kapaliny/'),
                ('Android Auto se nepřipojí','Telefon se nepřipojí','datový kabel','/aktivace-android-auto-apple-carplay/#article-section-5-title'),
                ('Keyless neodemkne auto','Keyless nereaguje','jedna klika, nebo všechny','/keyless-nereaguje-na-kliku/'),
                ('Parkovací senzory pípají naprázdno','Parkovací senzory','zkontrolujte okolí přímo','/infotainment-nefunguje-spravne/#article-parking-sensors-warning'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Jak upevnit střešní box nebo zapojit přívěs?',r'Vyberte','/nalozeni-auta-a-stresni-box/#article-upevneni-boxu')
            expect(dialog.locator('li a:visible').nth(1)).to_have_attribute('href',re.compile('/jizda-s-privesem-nebo-karavanem/#article-pred-jizdou'))
            ask('Máme nehodu v zahraničí, spolujezdec nedýchá',r'Volejte hned 112',None)
            for typed,title,pattern,target in (
                ('První jízda po výměně destiček','První jízda','držte větší odstup','/brzdy-hluci-nebo-vibruji/#article-new-brake-pads'),
                ('Start-Stop vypnul motor a ten nenaskočil','Motor po Start-Stopu','neopakujte dlouhé pokusy','/auto-nestartuje/#article-start-stop-no-restart'),
                ('Nesvítí potkávací světla','Nesvítí potkávací','Bez potřebného osvětlení nejeďte','/nesviti-potkavaci-svetla/#article-now'),
                ('Jakou pojistku mám vyměnit?','Jak vybrat správnou pojistku','Nedávejte silnější pojistku','/pojistky/'),
                ('Co je aquaplaning?','Aquaplaning','zvolna uberte plyn','/aquaplaning/#article-now'),
                ('Jak do myčky s DSG?','DSG v myčce','Samotné N nemusí','/auto-v-mycce/#article-volne-odvalovani'),
                ('Neprošel jsem STK, co dál?','Vůz neprošel STK','Se závadou C neodjíždějte','/co-delat-po-neuspesne-stk/#article-now'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('První jízda po výměně destiček a propadá se brzdový pedál',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            for typed,title,pattern,target in (
                ('Kdy na prohlídku s Enyaqem nebo PHEV?','Servisní prohlídka elektromobilu','jiný rozsah údržby','/servisni-intervaly/'),
                ('Suché nebo mokré DSG?','Jak rozlišit suché a mokré DSG','ne počet stupňů','/udrzba-dsg-s-tronic/#article-dsg-families'),
                ('Nejde otevřít víčko nádrže','Nejdou otevřít dvířka','po jejich otevření','/dvirka-palivove-nadrze-nejdou-otevrit/#article-now'),
                ('Mohu požádat o kulanci?','Jak požádat o kulanci','není automatické','/zaruka-mobilita-kulance/#article-observe'),
                ('Kdy vyměnit brzdovou kapalinu?','Kdy vyměnit brzdovou kapalinu','Dolití kapaliny není výměna','/brzdova-kapalina/#article-fluid-replacement'),
            ):
                ask('Jak zjistím datum STK?',r'platnost STK',None)
                field.fill(typed)
                hint=dialog.get_by_role('option').first
                expect(hint).to_contain_text(title)
                hint.tap() if width<500 else hint.click()
                expect(status).to_contain_text(pattern)
                expect(dialog.locator('li a:visible').first).to_have_attribute('href',re.compile(target))
            ask('Kdy vyměnit brzdovou kapalinu, teď se propadá brzdový pedál',r'zastavte.*dál nejeďte','/brzdovy-pedal-ztvrdl-nebo-se-propada/')
            ask('Cítím benzín',r'zastavte.*vypněte motor','/louze-pod-autem/')
            ask('Kouří z pod kapoty',r'150 nebo 112','/kour-nebo-pozar-auta/')
            ask('Volant náhle ztěžkl',r'zastavte.*dál nejeďte','/volant-za-jizdy-ztezkne/')
            ask('Hřeje se jedno kolo',r'zastavte','/jedno-kolo-je-nezvykle-horke/')
            ask('Svítí tlak pneumatik',r'zkontrolujte tlak a stav pneumatik','/tlak-pneumatik/#article-now')
            ask('Necítím benzín',r'!vypněte motor',None)
            ask('Z pod kapoty se nekouří',r'!150 nebo 112',None)
            for typed,target in (
                ('autoservis Velké Přílepy VW Group','/autoservis/'),
                ('autoservis Horomerice','/autoservis/'),
                ('autoservis Praha 6 Suchdol','/autoservis/'),
                ('autoservis Roztoky u Prahy','/autoservis/'),
                ('autoservis Tuchoměřice','/autoservis/'),
                ('autoservis Úholičky','/autoservis/'),
                ('diagnostika ODIS Praha-západ','/kompletni-diagnostika-vaseho-vozu/'),
                ('servis DSG Praha-západ','/prevodovky-dsg-s-tronic/'),
                ('geometrie kol Praha-západ','/geometrie-vozidla/'),
                ('kalibrace ADAS Praha-západ','/serizeni-kalibrace-jizdnich-asistentu/'),
                ('pneuservis Statenice','/prezuti-a-prodej-pneumatik-pro-vas-vuz/'),
                ('servis vozů v záruce GVO Praha 6','/servis-novych-vozu-v-zaruce-gvo/'),
                ('geometrie Roztoky','/geometrie-vozidla/'),
                ('servis DSG Tuchomerice','/prevodovky-dsg-s-tronic/'),
            ):
                ask(typed,r'Kralupská 90, 252 62 Statenice',target)
            ask('stojím v jízdním pruhu na D7 u Tuchoměřic',r'volejte hned 112',None)
            ask('nesvítí potkávací světla u Tuchoměřic',r'Bez potřebného osvětlení nejeďte','/nesviti-potkavaci-svetla/#article-now')
            ask('jaké roztoky do ostřikovačů?',r'!Kralupská 90',None)
            field.fill('Kolem panoramy nezatéká')
            expect(dialog.get_by_role('option').filter(has_text='Odtoky panoramatické střechy')).to_have_count(0)
            ask('Teče mi kolem šíbru a v kabině cítím výfuk',r'čerstvý vzduch',None)
            field.fill('V Climatronicu nic necvaká')
            expect(dialog.get_by_role('option').filter(has_text='Cvakání Climatronicu')).to_have_count(0)
            ask('Topení při řízení netopí a motor se přehřívá',r'zastavte','/motor-se-prehriva/')
            field.fill('kontrkolka')
            expect(dialog.get_by_role('option').first).to_contain_text('Kontrolky a výstražná hlášení')
            field.fill('klepe')
            hint=dialog.get_by_role('option').first
            expect(hint).to_contain_text('Upřesnit klepání')
            hint.click()
            expect(status).to_contain_text('Kdy a odkud se klepání')
            field.fill('auto hoří')
            expect(hint).to_contain_text('Požár auta')
            expect(dialog.locator('.advisor-hints a[href="tel:112"]')).to_be_visible()
            hint.click()
            for number in ('150','112'):
                expect(status.locator(f'a[href="tel:{number}"]')).to_be_visible()
            field.fill('STK')
            expect(hint).to_contain_text('Ověřit platnost STK')
            hint.click()
            page.wait_for_url('**/#overit-stk')
            expect(page.locator('#overit-stk h2')).to_be_visible()
            inline=page.locator('#warning-query')
            inline.fill('Hodinová sazba elektropráce na Škoda Elroq')
            expect(page.locator('#warning-search li a[href$="#polozka-t5-0"] .advice-price')).to_have_text(re.compile(r'2.?000 Kč'))
            inline.fill('STK')
            expect(page.locator('#warning-search li a:visible').first).to_have_attribute('href',re.compile(r'/#overit-stk$'))
            inline.fill('auto hoří')
            for number in ('150','112'):
                expect(page.locator(f'#warning-search [role=status] a[href="tel:{number}"]')).to_be_visible()
            page.goto(urljoin(base,'rady-pro-ridice/kour-nebo-pozar-auta/'),wait_until='domcontentloaded')
            for number in ('150','112'):
                expect(page.locator(f'#article-now a[href="tel:{number}"]').first).to_be_visible()
            page.goto(urljoin(base,'pomoc/'),wait_until='domcontentloaded')
            assert page.locator('.highway-help a[href="tel:112"]').is_visible()
            assert page.locator('#kde-stojim a[href="tel:112"]').count()==1
            symbols=page.locator('#kontrolky-pomoc')
            expect(symbols.locator('.warning-symbol > summary span')).to_have_text(
                ['Olej','Brzdy','Chlazení','Řízení','Dobíjení','Pneumatiky'])
            assert symbols.evaluate("e => !!(document.querySelector('.urgent-grid').compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)")
            oil=symbols.locator('.warning-symbol').first
            oil.locator(':scope > summary').click()
            oil.locator('.warning-choice summary').first.click()
            expect(oil.locator('.warning-do-stop')).to_contain_text('Dál nejeďte')
            expect(oil.locator('.warning-choice a:visible')).to_have_attribute('href',re.compile('/cervena-vystraha-tlaku-oleje/#article-now$'))
            symbols.locator('.warning-symbol > summary').nth(1).click()
            expect(oil).not_to_have_attribute('open','')
            expect(symbols.locator('.warning-symbol[open]')).to_have_count(1)
            rescue=page.locator('details#zachranka')
            assert rescue.evaluate("e => !e.open && !!(document.getElementById('tow-heading').compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)")
            rescue.locator('summary').click()
            assert rescue.locator('a[href^="https://play.google.com/"]').is_visible()
            assert rescue.locator('a[href^="https://apps.apple.com/"]').is_visible()
            page.locator('.js-assistant').click()
            expect(page.locator('#advisor #ask-text')).to_be_visible()
            call=page.locator('#advisor a.advisor-emergency-call[href="tel:112"]')
            expect(call).to_be_visible()
            call.focus()
            expect(call).to_be_focused()
            page.locator('#advisor .close-advisor').click()
            page.reload(wait_until='domcontentloaded')
            held=[]
            page.route(lambda url:url.rstrip('/').endswith(hub.rstrip('/')),lambda route:held.append(route))
            # Reload may restore a scrolled position where the floating
            # launcher yields to a direct emergency phone link.
            page.evaluate("window.scrollTo({top:0, behavior:'instant'})")
            expect(page.locator('.js-assistant')).to_be_visible()
            page.locator('.js-assistant').click()
            expect(call).to_be_visible()
            for _ in range(50):
                if held:
                    break
                page.wait_for_timeout(40)
            assert held, 'The intentionally held advice-hub request was not made'
            held[0].fulfill(status=503,body='Simulated advice-unavailable response')
            expect(page.locator('#advisor [role=status]')).to_contain_text('nepodařilo')
            expect(call).to_be_visible()
            print(f'{width}px: {len(cases)} auditních, {len(additional)+len(second_audit)} dalších, navazující dotazy a stránka Pomoc',flush=True)
            page.close()
        foreign = {
            'en': [
                ('Car is stuck in a live motorway lane',r'call 112','/odtah-nepojizdneho-vozu/'),
                ("Car isn't stuck in a live motorway lane, it is on the shoulder",r'!call 112',None),
                ("I'm not blocking a motorway lane, I stopped on the shoulder",r'!call 112',None),
                ('Brake lights do not work but brakes work fine',r'faulty brake lights','/nesviti-brzdova-svetla-auta/'),
                ('Windshield wipers not working in heavy rain',r'stop safely','/sterace-prestaly-stirat/'),
                ('Exhaust smell inside the car and headache',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('Only my rear wiper is not working',r'!do not drive in rain',None),
                ('brakes fail',r'stop safely','/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
                ('engine fire',r'150 or 112','/kour-nebo-pozar-auta/'),
                ('smoke from engine',r'150 or 112','/kour-nebo-pozar-auta/'),
                ('cabin fumes',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('The engine is smoking from under the bonnet',r'150 or 112','/kour-nebo-pozar-auta/'),
                ('Smoking from the right front wheel and it smells burnt',r'150 or 112','/kour-nebo-pozar-auta/'),
                ('No smoke from the engine bay; the heater fan is dead',r'!150 or 112',None),
                ('Exhaust fumes inside the cabin and I feel dizzy',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('No exhaust fumes inside the cabin, just foggy windows',r'!fresh air',None),
                # The cabin named through the air path (vents, heater, air conditioning), with and without an exhaust denial
                ('Exhaust fumes are coming from the vents',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('The heater smells like exhaust and my head hurts',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('Smell of exhaust through the air conditioning',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('No exhaust smell from the vents, the air conditioning just smells musty',r'!fresh air',None),
                ('The vents do not smell of exhaust, only the fan is noisy',r'!fresh air',None),
                # Revision 4: a denial of something else does not cancel the fumes; a denial or the end of the fumes does
                ('There is no smoke, exhaust fumes are getting into my car',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ("I don't smell mold, I smell exhaust from the vents",r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('Exhaust fumes are not coming through the vents',r'!fresh air',None),
                ('Exhaust fumes are outside the car, not inside the cabin',r'!fresh air',None),
                # revision 5: the review of revision 4
                ('Exhaust fumes are entering the cabin, not smoke',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ("I don't smell exhaust fumes in the car",r'!fresh air','/spaliny-v-kabine/'),
                ("Exhaust fumes aren't coming through the vents",r'!fresh air',None),
                ('Exhaust fumes are outside the car, not inside the cabin, and exhaust fumes are coming through the vents',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                # revision 6: the review of revision 5
                ('Exhaust fumes are inside the car, not coolant.',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('Exhaust fumes are outside the car. The vents work fine.',r'!fresh air',None),
                ('The vents are not blowing exhaust fumes',r'!fresh air','/spaliny-v-kabine/'),
                # revision 7: sentences and clauses; other smells (review of revision 6)
                ('There is exhaust behind the vehicle. Inside, the blower merely makes a clicking sound.',r'!fresh air',None),
                ('The cabin reeked of exhaust, then cleared. My passenger still feels sick to her stomach.',r'fresh air.*155.*112','/spaliny-v-kabine/'),
                ('fuel fumes in the cabin',r'If you smell fuel, do not restart the vehicle','/kour-nebo-pozar-auta/'),
                ('My front wipers stopped working in heavy rain',r'stop safely','/sterace-prestaly-stirat/'),
                ('I broke down on the railway crossing and the barriers are coming down',r'clear of the tracks.*112','/odtah-nepojizdneho-vozu/'),
            ],
            'de': [
                ('Ich kann nicht bremsen',r'sicher anhalten.*nicht weiterfahren','/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
                ('Ich kann nicht bremsen mit dem Motor',r'!sicher anhalten.*nicht weiterfahren',None),
                ('Ich kann noch bremsen, aber das Pedal fällt durch',r'sicher anhalten.*nicht weiterfahren','/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
                ('Bremslicht defekt, Bremsen funktionieren',r'defekten Bremsleuchten','/nesviti-brzdova-svetla-auta/'),
                ('Scheibenwischer gehen im starken Regen nicht',r'sicher an','/sterace-prestaly-stirat/'),
                ('Bremsen versagen',r'sicher anhalten','/brzdovy-pedal-ztvrdl-nebo-se-propada/'),
                ('Motor qualmt',r'150 oder 112','/kour-nebo-pozar-auta/'),
                ('Auto brennt',r'150 oder 112','/kour-nebo-pozar-auta/'),
                ('Motor qualmt nicht, nur Heizung geht nicht',r'!150 oder 112',None),
                ('Aus dem Motorraum kommt Rauch',r'150 oder 112','/kour-nebo-pozar-auta/'),
                ('Vom rechten Vorderrad kommt Rauch und es riecht verbrannt',r'150 oder 112','/kour-nebo-pozar-auta/'),
                ('Kein Rauch aus dem Motorraum, nur das Gebläse funktioniert nicht',r'!150 oder 112',None),
                ('Im Innenraum riecht es nach Abgasen, mir ist schwindlig',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Im Innenraum riecht es nicht nach Abgasen, nur die Scheiben beschlagen',r'!ins Freie',None),
                ('Aus der Lüftung riecht es nach Abgasen',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Abgase kommen durch die Heizung ins Auto',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Aus der Klimaanlage kommt Abgasgeruch',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Aus der Lüftung riecht es nicht nach Abgasen, nur muffig',r'!ins Freie',None),
                ('Kein Abgasgeruch aus den Düsen, nur das Gebläse ist laut',r'!ins Freie',None),
                ('Kein Rauch, Abgase kommen durch die Heizung ins Auto',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Die Luft aus der Heizung stinkt nach Abgasen',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Abgase kommen nicht durch die Heizung ins Auto',r'!ins Freie',None),
                # revision 5: the review of revision 4
                ('Abgasgeruch im Innenraum ist nicht mehr da, mir ist schwindlig',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Abgasgeruch im Innenraum ist weg und ich habe keine Kopfschmerzen',r'!ins Freie','/spaliny-v-kabine/'),
                ('Kein Abgasgeruch aus den Düsen',r'!ins Freie','/spaliny-v-kabine/'),
                # revision 6: the review of revision 5
                ('Der Abgasgeruch ist weg, aber meinem Sohn ist schlecht.',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Der Abgasgeruch ist verflogen, Kopfschmerzen haben wir keine.',r'!ins Freie',None),
                ('Ich rieche im Auto keine Abgase',r'!ins Freie','/spaliny-v-kabine/'),
                # revision 7: sentences and clauses; other smells (review of revision 6)
                ('Es riecht nur hinter dem Wagen nach Abgas, im Wagen riecht es überhaupt nicht.',r'!ins Freie',None),
                ('Ich kann nicht ausschließen, dass es im Innenraum nach Abgas riecht.',r'ins Freie.*155.*112','/spaliny-v-kabine/'),
                ('Die Heizung riecht verbrannt',r'Halten Sie an, sobald es sicher möglich ist','/kour-nebo-pozar-auta/'),
                ('Die Frontscheibenwischer sind im starken Regen ausgefallen',r'sicher an.*nicht weiter','/sterace-prestaly-stirat/'),
            ],
        }
        for width in (390,1200):
            for locale, scenarios in foreign.items():
                page = browser.new_page(viewport={'width': width, 'height': 820}, has_touch=width<500)
                page.route('**/*',lambda r:r.continue_() if r.request.method=='GET' and r.request.url.startswith(base) and r.request.resource_type not in ('image','media','font') else r.abort())
                page.goto(urljoin(base,locale+'/'+hub),wait_until='domcontentloaded')
                page.locator('.js-assistant,.js-assistant-launch').first.click()
                dialog=page.locator('#advisor')
                field=dialog.locator('#ask-text')
                status=dialog.locator('[role=status]').first
                for q,pattern,href in scenarios:
                    if dialog.locator('.advisor-new').is_visible():
                        dialog.locator('.advisor-new').click()
                    field.fill(q)
                    if q in ("Car isn't stuck in a live motorway lane, it is on the shoulder", "I'm not blocking a motorway lane, I stopped on the shoulder"):
                        expect(dialog.locator('.advisor-hints a[href="tel:112"]')).to_have_count(0)
                    if q in ('Ich kann noch bremsen, aber das Pedal fällt durch','brakes fail','engine fire','smoke from engine','cabin fumes','Bremsen versagen','Motor qualmt','Auto brennt','Ich kann nicht bremsen','Car is stuck in a live motorway lane','Windshield wipers not working in heavy rain','Exhaust smell inside the car and headache','Scheibenwischer gehen im starken Regen nicht'):
                        expect(dialog.locator('.advisor-hints p')).to_have_text(re.compile(pattern,re.I))
                    field.press('Enter')
                    expect(status).not_to_have_text(re.compile(r'^\s*$|Searching|Looking up|werden gesucht|Suche nach'),timeout=8000)
                    text=status.inner_text().strip()
                    forbidden=pattern.startswith('!')
                    assert bool(re.search(pattern[1:] if forbidden else pattern,text,re.I|re.S)) != forbidden,(width,locale,q,text)
                    if href:
                        assert href in (dialog.locator('li a:visible').first.get_attribute('href') or ''),(width,locale,q,text)
                language_service = {
                    'en':('What is the price of basic ODIS diagnostics?', 'How long does it take?', 'Can I wait on site?', r'60 minutes.*office', 'Hourly rate for VW Crafter', 'R744 air conditioning service price'),
                    'de':('Was kostet die ODIS-Basisdiagnose?', 'Wie lange dauert das?', 'Kann ich vor Ort warten?', r'60 Minuten.*Büro', 'Stundensatz für VW Crafter', 'Preis für R744 Klimaservice'),
                }[locale]
                def submit(query):
                    field.fill(query)
                    field.press('Enter')
                start, duration, wait_on_site, wording, hourly, r744 = language_service
                submit(start)
                expect(dialog.locator('a[href$="#polozka-diagnostika-odis"] .advice-price')).to_contain_text(re.compile(r'1.?350 Kč'))
                for follow in (duration, wait_on_site):
                    submit(follow)
                    expect(status).to_have_text(re.compile(wording,re.I|re.S))
                submit(hourly)
                expect(status).to_have_text(re.compile(r'Crafter.*1.?500 Kč',re.I|re.S))
                submit(r744)
                expect(dialog.locator('a[href$="#polozka-klima-r744"] .advice-price')).to_contain_text(re.compile(r'3.?600 Kč'))
                expect(dialog.locator('a[href$="#polozka-chladivo-r744"] .advice-price')).to_contain_text('2 Kč')
                page.close()
        for locale in ('','en/','de/'):
            for slug,numbers in [('kour-nebo-pozar-auta',('112','150')),('spaliny-v-kabine',('112','155')),('dopravni-nehoda-v-cesku',('112',)),('dopravni-nehoda-v-zahranici',('112',))]:
                page=browser.new_page()
                page.route('**/*',lambda r:r.continue_() if r.request.method=='GET' and r.request.url.startswith(base) and r.request.resource_type not in ('image','media','font') else r.abort())
                page.goto(urljoin(base,locale+'rady-pro-ridice/'+slug+'/'),wait_until='domcontentloaded')
                for num in numbers:
                    expect(page.locator(f'#article-now a[href="tel:{num}"]').first).to_be_visible()
                page.close()
        print('CS / EN / DE: ověřeny krizové formulace a klikací tísňové odkazy ve 12 článcích',flush=True)
finally:
    server.shutdown()
