"""Offline replay of the December pilot. Never sends queries to a model.
Run with python _warnings/replay-hybrid.py from a checkout with Playwright.
The eight options include the expected page. This is a development set.
"""
import json
import os
import re
import subprocess
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
# Recorded model choices, in original order. Do not derive from expected labels.
letters = ''.join("""CGGDCCGHBB CFDFGHEHDE GHDBDBABCG EAFDCDGABH FDFAEGEGCE
                     HBFBGCDFAA HECCAGAGGH DEFCECFBEG GGEBHCFGFD HBEHEBGFHH""".split())
cases = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', """
import {cases} from './pilot-100.mjs';
import {protectedWords} from './wp-content/themes/jasservis-2026/topic-search/fallback-policy.mjs';
console.log(JSON.stringify(cases.map(c=>[...c,protectedWords(c[0])])));
"""], cwd=root))
assert len(cases) == len(letters) == 100
script = (root/'wp-content/themes/jasservis-2026/warning-search.js').read_text()
marker = 'let {items,message} = result;'
assert script.count(marker) == 1
# Only instrument the local in-memory browser response.
script = script.replace(marker, marker + """
window.pilotFlags = {urgent:!!(result.drivingAdvice || result.emergency),
  local:!!(result.noTopicAI || result.noIntake || result.registryVin || result.scopeOnly ||
           result.clarification || result.intake || next || pickedAnswer)};""")

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=root)) as srv, sync_playwright() as pw:
    Thread(target=srv.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{srv.server_port}/'
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'))
    page = browser.new_page(viewport={'width':390,'height':844}, service_workers='block')
    page.set_default_timeout(5000)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) and r.request.method=='GET' else r.abort())
    page.route(re.compile(r'/warning-search\.js(?:\?|$)'),lambda r:r.fulfill(body=script, content_type='application/javascript'))
    page.goto(base+'kontrolky-a-vystrazna-hlaseni/')
    page.locator('.ask-js').first.click()
    scores = {k:[] for k in ('local','model','replay','visible_links')}
    routed = 0
    def ask(q):
        page.locator('.advisor-new').evaluate('button=>button.click()')
        for turn in q.split(' / '):
            page.evaluate('window.pilotFlags=null')
            page.fill('#ask-text',turn)
            page.press('#ask-text','Enter')
            page.wait_for_function('()=>!!window.pilotFlags')
        flags = page.evaluate('window.pilotFlags')
        paths = page.locator('#advisor ul a').evaluate_all('aa=>aa.map(a=>a.pathname)')
        local = paths[0] if paths else ''
        return flags, paths, local

    for i, ((q,options,target,urgent,protected), letter) in enumerate(zip(cases,letters),1):
        flags, paths, local = ask(q)
        model = '/rady-pro-ridice/'+options['ABCDEFGH'.index(letter)]+'/'
        locked = protected or flags['urgent'] or flags['local']
        routed += int(not locked)
        # Compare hypothetical routing with a stricter visible-link-only policy.
        picks = [local, model, local if locked else model, local if locked or model not in paths else model]
        expected = '/rady-pro-ridice/'+options[target]+'/'
        for name, pick in zip(scores,picks):
            scores[name].append((i,pick==expected,urgent))
        if urgent:
            assert flags['urgent'] and local == expected, (i, q, flags, local)
    assert all(hit for _,hit,_ in scores['local']), [i for i,hit,_ in scores['local'] if not hit]

    # Reuse the expected articles only. Recorded model choices cover the original wording.
    variants = {
        1: 'za jizdy mi cervene blika olejnicka i kdyz je oleje dost',
        2: 'zpod kapoty se vali para a rucicka teploty je v cervenym',
        3: 'když stojím na brzdě tak mi pedál pomalu padá až na podlahu',
        4: 's puštěným větráním smrdí v autě výfuk a je mi na omdlení',
        5: 'od levýho předního kola jde smrad a je hrozně horký',
        6: 'pri jizde mi z niceho nic ztuhlo rizeni',
        7: 'vidim plameny pod kapotou a auto kouri',
        8: 'zadní dveře se za jízdy samy otevřely',
        9: 'natankoval jsem do dieselu benzín a zatím jsem to nenastartoval',
        10: 'na bocnici pneu mam po rane do diry bouli ale uchazi to jen malo',
        11: 'leje stěrače se ani nehnou skoro nevidím',
        12: 'u cupry born blika cervene zamek rizeni a volant nejde odemknout',
        13: 'kolik za diagnostiku P0299 a mimochodem mi auto nebrzdi',
        14: 'sviti adblue a k tomu cervena olejnicka za jizdy',
        15: 'v autě jak v sauně motor se přehřívá',
        16: 'nalil jsem do brzdovky vodu do ostrikovacu',
        17: 'chcipl mi motor za jizdy a stojim v zatacce',
        18: 'rohozka mi zajizdi pod brzdovy pedal',
        19: 'stal jsem v tunelu a auto se porouchalo nejde nastartovat',
        20: 'kdyz brzdim nesviti mi ani jeden brzdovy svetlo',
        29: 'p20ee musim menit katalyzator',
        30: 'chyba p0016 znamena to ze je vytazenej retez',
        31: 'p2015 mam tam dat doraz z internetu',
        37: 'sviti zluta olejnicka / oleje mam dost',
        71: 'tlacitkem kufr otevru ale kdyz kopnu pod naraznik nic',
        98: 'mam ojetinu bez servisni historie kdy delat servis',
    }
    urgent_count = 0
    for i, q in variants.items():
        _, options, target, urgent, _ = cases[i-1]
        flags, paths, local = ask(q)
        assert local == '/rady-pro-ridice/'+options[target]+'/', (i, q, local, options[target])
        if urgent:
            assert flags['urgent'], (i, q, flags)
            urgent_count += 1
    print('Local variants passed:', len(variants), 'urgent', urgent_count)
    for q in ('v autě nesmrdí výfuk', 'do dieselu jsem natankoval naftu',
              'nenatankoval jsem do dieselu benzín', 'rohožka mi nezajíždí pod brzdový pedál',
              'dveře se za jízdy samy neotevřely', 'nenalil jsem do brzdovky vodu do ostrikovacu'):
        flags, _, local = ask(q)
        assert not flags['urgent'], (q, flags, local)
    browser.close()
    srv.shutdown()
print('Model choices used in replay:',routed)
for name,rows in scores.items():
    print(name,sum(hit for _,hit,_ in rows), 'urgent',sum(hit and u for _,hit,u in rows),
          'misses',[i for i,hit,_ in rows if not hit])
