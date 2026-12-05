"""Mobile UI regression tests for the Czech, English and German J&S assistant.

Requires Playwright for Python, Chromium and lxml. Run with
CHROMIUM=/path/to/chromium python _warnings/check-advisor-language.py.
All requests stay on localhost. No enquiry is sent. The sibling TSV specifies
permitted locale-relative targets, maximum rank and optional message checks.
"""
import csv
import os
import re
from collections import Counter
from functools import lru_cache, partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from lxml import html
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
VAT = {'cs': 'vč. DPH', 'en': 'incl. VAT', 'de': 'inkl. MwSt.'}
STOP = {'cs': r'bezpečně zastavte|bezpečně odstavte',
        'en': r'stop safely|pull over safely|stop the vehicle',
        'de': r'sicher anhalten|sicher abstellen|halten Sie (?:das Fahrzeug )?sicher an'}


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


@lru_cache(maxsize=256)
def document(path):
    return html.parse(str(ROOT / path.lstrip('/') / 'index.html'))


def check(page, origin, case):
    lang, kind = case['lang'], case['check']
    prefix = '/' if lang == 'cs' else f'/{lang}/'
    dialog = page.locator('#advisor')
    page.locator('button.js-assistant').click()
    try:
        field = dialog.locator('#ask-text')
        field.fill(case['question'])
        field.press('Enter')
        cards = dialog.locator('ul li a:visible')
        cards.first.wait_for()
        entries = cards.evaluate_all('as => as.map(a => a.href)')
        text = dialog.locator('[role=status]').inner_text()
        # Check each actual result, including anchor existence and language.
        paths = []
        for u in entries:
            parsed = urlsplit(u)
            if not u.startswith(origin + '/') or not parsed.path.startswith(prefix):
                raise ValueError(f'wrong origin or locale: {u}')
            if lang == 'cs' and parsed.path.startswith(('/en/', '/de/')):
                raise ValueError(f'wrong locale: {u}')
            if parsed.fragment and not document(parsed.path).xpath('//*[@id=$id]', id=parsed.fragment):
                raise ValueError(f'missing anchor: {u}')
            if not parsed.fragment:
                document(parsed.path)
            paths.append(parsed.path[len(prefix):] + ('#' + parsed.fragment if parsed.fragment else ''))
        expected = case['target'].split('|')
        if not any(actual == t or ('#' not in t and actual.split('#')[0] == t)
                   for t in expected for actual in paths[:int(case['rank'])]):
            raise ValueError(f'expected {expected}, got {paths}')
        if case['message_regex'] and not re.search(case['message_regex'], text, re.I | re.S):
            raise ValueError(f'unexpected message: {text}')
        if kind == 'urgent':
            if not re.search(STOP[lang], text, re.I) or dialog.locator('.advisor-request details:visible').count():
                raise ValueError(f'missing immediate stop instruction or unexpected enquiry: {text}')
        elif kind == 'nonurgent':
            if re.search(STOP[lang], text, re.I):
                raise ValueError(f'issued an emergency stop for a denied warning: {text}')
        elif kind == 'quote':
            if any('#polozka-' in p for p in paths):
                raise ValueError(f'bound a multi-item quote to a single price: {paths}')
        elif kind == 'price':
            row_id = expected[0].split('#')[1]
            row, = document(prefix + 'cenik/').xpath('//tr[@id=$id]', id=row_id)
            amount, unit = [row.xpath(f'.//*[@class="approved-price-{cls}"]')[0].text_content().strip()
                            for cls in ('value', 'unit')]
            expected_price = f'{amount} {VAT[lang]} / {unit}'
            shown = cards.first.locator('.advice-price').inner_text(timeout=3000)
            if shown.split() != expected_price.split():
                raise ValueError(f'expected {expected_price}, got {shown}')
        elif kind not in ('link', 'message'):
            raise ValueError(f'unknown check: {kind}')
    finally:
        dialog.locator('.close-advisor').click()
        dialog.wait_for(state='hidden')


def main():
    with HERE.joinpath('advisor-language-cases.tsv').open(encoding='utf-8', newline='') as f:
        cases = list(csv.DictReader(f, delimiter='\t'))
    failed, passed = [], Counter()
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=ROOT)) as srv, sync_playwright() as pw:
        Thread(target=srv.serve_forever, daemon=True).start()
        origin = f'http://127.0.0.1:{srv.server_port}'
        browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None,
                                     args=['--disable-gpu', '--disable-dev-shm-usage'])
        try:
            for lang in VAT:
                page = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
                page.set_default_timeout(5000)
                page.route('**/*', lambda r: r.continue_() if r.request.method == 'GET' and
                           r.request.url.startswith(origin + '/') else r.abort())
                page.goto(origin + ('/' if lang == 'cs' else f'/{lang}/'))
                for case in (c for c in cases if c['lang'] == lang):
                    try:
                        check(page, origin, case)
                        passed[lang] += 1
                    except Exception as exc:
                        failed.append((lang, case['question'], str(exc)))
                page.close()
        finally:
            browser.close()
            srv.shutdown()
    for lang in VAT:
        print(f'{lang}: {passed[lang]}/{sum(c["lang"] == lang for c in cases)}')
    for lang, q, error in failed:
        print(f'FAIL [{lang}] {q}\n  {error}')
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
