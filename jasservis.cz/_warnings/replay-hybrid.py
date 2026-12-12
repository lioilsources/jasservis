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
    for i, ((q,options,target,urgent,protected), letter) in enumerate(zip(cases,letters),1):
        page.locator('.advisor-new').evaluate('button=>button.click()')
        for turn in q.split(' / '):
            page.evaluate('window.pilotFlags=null')
            page.fill('#ask-text',turn)
            page.press('#ask-text','Enter')
            page.wait_for_function('()=>!!window.pilotFlags')
        flags = page.evaluate('window.pilotFlags')
        paths = page.locator('#advisor ul a').evaluate_all('aa=>aa.map(a=>a.pathname)')
        local = paths[0] if paths else ''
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
    browser.close()
    srv.shutdown()
print('Model choices used in replay:',routed)
for name,rows in scores.items():
    print(name,sum(hit for _,hit,_ in rows), 'urgent',sum(hit and u for _,hit,u in rows),
          'misses',[i for i,hit,_ in rows if not hit])
