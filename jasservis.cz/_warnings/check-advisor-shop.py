"""Independent customer journeys, including missing suggestions and wrong fixed quotes."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import re
from threading import Thread
from playwright.sync_api import expect, sync_playwright

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_): pass

def run(origin, engine):
    with sync_playwright() as pw:
        launch = dict(executable_path=os.getenv(engine.upper()))
        if origin.startswith('https') and os.getenv('HTTPS_PROXY'):
            launch['proxy'] = {'server': os.environ['HTTPS_PROXY']}
        browser = getattr(pw, engine).launch(**launch)
        for lang, path, families in [
            ('cs', '', [('cena','cen'),('bater','bater'),('par','par'),('brz','brz'),('diag','diag'),('pneu','pneu')]),
            ('en', 'en/', [('batt','batt'),('brak','brak'),('diag','diag')]),
            ('de', 'de/', [('batt','batt'),('brem','brem'),('diag','diag')])
        ]:
            page = browser.new_page(viewport={'width':390,'height':750},is_mobile=True,has_touch=True,ignore_https_errors=True)
            page.route('**/*',lambda r: r.continue_() if r.request.method=='GET' and r.request.url.startswith(origin)
                       and r.request.resource_type not in ('image','media','font') else r.abort())
            page.goto(origin+path, wait_until='domcontentloaded')
            page.locator('.js-assistant').first.tap()
            d=page.locator('#advisor'); f=d.locator('#ask-text'); expect(f).to_be_visible(timeout=20000)
            opts=d.locator('[role=option] > span')
            # A property of ALL one/two letter combinations including those
            # with no matches: any offered title must visibly explain the match.
            bad=page.evaluate(r"""() => {
              const f=document.querySelector('#ask-text'), broken=[];
              const fold=s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/ß/g,'ss');
              const alpha='abcdefghijklmnopqrstuvwxyz';
              for (const a of alpha) for (const b of ['',...alpha]) {
                const q=a+b; f.value=q; f.dispatchEvent(new Event('input',{bubbles:true}));
                const names=Array.from(document.querySelectorAll('#advisor [role=option]>span'),n=>n.textContent);
                if (names.length>4 || new Set(names).size!==names.length ||
                    names.some(n=>!fold(n).split(/[^a-z0-9]+/).some(t=>t.startsWith(q)))) broken.push([q,names]);
              }
              return broken;
            }""")
            assert not bad,(lang,bad)
            # A relevance-only invariant can pass even if the whole list is
            # empty. These independent positive controls exercise real typing.
            for word, visible in families:
                f.fill('')
                for pos, char in enumerate(word,1):
                    f.press_sequentially(char)
                    if pos>=2:
                        expect(opts.first, f'{lang} {word[:pos]}').to_be_visible()
                expect(opts.filter(has_text=re.compile(visible,re.I)).first).to_be_visible()
            f.fill('P03'); expect(opts.first).to_contain_text('P03')
            if lang=='cs':
                status=d.locator('[role=status]'); cards=d.locator('li a')
                def start(q):
                    d.locator('.advisor-new').evaluate('b=>b.click()')
                    f.fill(q);f.press('Enter')
                for q in ['Cena přezutí 5 pneumatik R17','Cena přezutí pěti pneumatik R17',
                          'Cena přezutí pěti zimních pneumatik R17','Cena přezutí 5 kompletních kol R17',
                          'Cena přezutí pneumatik R17 5 ks','Cena přezutí pneumatik 5x R17',
                          'Cena přezutí 5xpneu R17',
                          'Můžete mi přezout 4 pneu R17 a k tomu ještě rezervu? Kolik to bude?',
                          'Cena přezutí pneumatik R17, mám jich pět.','Cena přezutí pneumatik R17, včetně rezervy.',
                          'Cena přezutí pneumatik R17, jen přední náprava.','Kolik stojí přezutí páru pneumatik R17?',
                          'Cena přezutí 2ks pneumatik R17','Cena přezutí pneumatik R17 pro 1 kolo',
                          'Cena přezutí pneumatik 17 kusů','Cena přezutí pneumatik R17 a R24',
                          'Cena přezutí pneumatik R24 a R17','Cena přezutí 2 pneumatik R17 na Audi Q7']:
                    start(q); expect(status,q).to_contain_text('pro čtyři kola')
                    expect(d.locator('.advice-price'),q).to_have_count(0)
                for q in ['Cena přezutí pneumatik 17:30','Cena přezutí pneumatik 17 hodin']:
                    start(q); expect(status,q).to_contain_text('průměr ráfku')
                    expect(d.locator('.advice-price'),q).to_have_count(0)
                for q in ['Cena přezutí čtyř zimních pneumatik R17','Cena přezutí 4x pneu R17',
                          'Cena přezutí pneumatik R17 pro 4x4','Cena přezutí čtyř pneumatik R17 bez rezervy',
                          'Cena přezutí pneumatik R17, mám jich čtyři','Cena přezutí pneumatik R17, dvě vpředu a dvě vzadu']:
                    start(q); expect(cards.first,q).to_have_attribute('href',re.compile('#polozka-pneu-18$'))
                start('Cena přezutí pneumatik R17 v 17:30')
                expect(cards.first).to_have_attribute('href',re.compile('#polozka-pneu-18$'))
                expect(f).to_have_value(''); f.press_sequentially('jen 2 kusy'); f.press('Enter')
                expect(status).to_contain_text('pro čtyři kola');expect(d.locator('.advice-price')).to_have_count(0)
                for reply in ['vlastně jich mám pět','včetně rezervy','jen na přední nápravě']:
                    start('Cena přezutí pneumatik R17')
                    expect(cards.first).to_have_attribute('href',re.compile('#polozka-pneu-18$'))
                    f.fill(reply); f.press('Enter')
                    expect(status,reply).to_contain_text('pro čtyři kola')
                    expect(d.locator('.advice-price'),reply).to_have_count(0)
                for question, reply, anchor in [
                    ('Svítí olejnička','červená','cervena-vystraha-tlaku-oleje'),
                    ('Cena seřízení světlometů','Matrix LED','polozka-svetlomety-matrix'),
                    ('Cena servisu klimatizace','R134a','polozka-klima-r134a')
                ]:
                    start(question); expect(d.locator('.advisor-choices button').first,question).to_be_visible()
                    expect(f,question).to_have_value('')
                    f.focus(); page.keyboard.insert_text(reply); expect(f).to_have_value(reply);f.press('Enter')
                    expect(cards.first, reply).to_have_attribute('href',re.compile(anchor))
                start('Svítí olejnička');expect(f).to_have_value('')
                f.fill('nemám brzdy');f.press('Enter');expect(status).to_contain_text('zastavte')
                assert not d.locator('.advice-price').count()
                start('pro'); f.fill('pro');opts.first.tap();page.wait_for_url('**/cenik/#cenik-material')
                expect(page.locator('#cenik-material h2')).to_have_text('Provozní kapaliny a materiál')
            print(f'{engine} {lang}: 702 prefixes, positive typing controls and customer scenarios passed.',flush=True)
            page.close()
        browser.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--engine',choices=['chromium','webkit'],default='chromium')
    parser.add_argument('--origin',help='Optional public site. GET requests only.')
    args=parser.parse_args()
    root=Path(os.environ.get('ADVISOR_WEBROOT') or Path(__file__).resolve().parents[1]).resolve()
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=str(root))) as srv:
        Thread(target=srv.serve_forever,daemon=True).start()
        try: run((args.origin or f'http://127.0.0.1:{srv.server_port}').rstrip('/')+'/',args.engine)
        finally: srv.shutdown()
