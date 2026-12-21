"""Mobile UI regression tests for the Czech, English and German J&S assistant.

Requires Playwright for Python, Chromium and lxml. Run with
CHROMIUM=/path/to/chromium python _warnings/check-advisor-language.py.
All requests stay on localhost. No enquiry is sent. The sibling TSV specifies
permitted locale-relative targets, maximum rank and optional message checks.
Rows with surfaces=search are also asked in the inline search on the warning hub.
Use --regressions-only for the safety, diagnostic and reset regression cases.
"""
import argparse
import csv
import json
import os
import re
from collections import Counter
from functools import lru_cache, partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from lxml import html
from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get('ADVISOR_WEBROOT') or Path(__file__).resolve().parents[1]).resolve()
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
        status = dialog.locator('[role=status]')
        without_required_card = ('not_brake_failure', 'text', 'medical_dial', 'clarify_only')
        if kind in without_required_card:
            # A request to clarify may have no links. Wait for the final message
            # and distinguish it from loading or a failed search in this locale.
            hub = document(prefix + 'kontrolky-a-vystrazna-hlaseni/')
            data, = hub.xpath('//*[@id="warning-search"]/script[@type="application/json"]/text()')
            ui = json.loads(data)['ui']
            expect(status).to_have_text(re.compile(r'\S'))
            expect(status).not_to_have_text(ui['loading'])
            expect(status).not_to_have_text(ui['error'])
        else:
            cards.first.wait_for()
        entries = cards.evaluate_all('as => as.map(a => a.href)')
        text = status.inner_text()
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
        if not case['target'] and kind not in without_required_card:
            raise ValueError(f'missing expected link for {kind} test')
        expected = (case['target'] or '').split('|')
        if case['target'] and not any(
                actual == t or ('#' not in t and actual.split('#')[0] == t)
                for t in expected for actual in paths[:int(case['rank'])]):
            raise ValueError(f'expected {expected}, got {paths}')
        if case['message_regex'] and not re.search(case['message_regex'], text, re.I | re.S):
            raise ValueError(f'unexpected message: {text}')
        forbidden = case.get('forbidden_message')
        if forbidden and re.search(forbidden, text, re.I | re.S):
            raise ValueError(f'forbidden claim: {text}')
        if kind == 'clarify_only':
            assert not paths and text.count('?') == 1, (paths, text)
        elif kind == 'tunnel_fire':
            expect(status.locator('a[href="tel:112"]')).to_be_visible()
            assert not dialog.locator('.advisor-request details:visible').count()
        elif kind == 'urgent':
            if not re.search(STOP[lang], text, re.I) or dialog.locator('.advisor-request details:visible').count():
                raise ValueError(f'missing immediate stop instruction or unexpected enquiry: {text}')
        elif kind == 'not_brake_failure':
            # A separate problem can still justify stopping (e.g. all rear
            # brake lights have failed). Reject the service-brake diagnosis.
            brake_advice = 'rady-pro-ridice/brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action'
            wording = {'cs': 'Pokud brzdy ztrácejí účinek', 'en': 'If braking is impaired',
                       'de': 'Ist die Bremswirkung beeinträchtigt'}[lang]
            if wording.casefold() in text.casefold() or (paths[:1] == [brake_advice] and re.search(STOP[lang], text, re.I)):
                raise ValueError(f'issued a service-brake failure warning: {text}')
        elif kind == 'medical_dial':
            expect(status.locator('a[href="tel:155"]')).to_be_visible()
            assert not dialog.locator('.advisor-request details:visible').count()
        elif kind == 'nonurgent':
            if re.search(STOP[lang], text, re.I):
                raise ValueError(f'issued an emergency stop for a denied warning: {text}')
        elif kind == 'quote':
            if any('#polozka-' in p for p in paths):
                raise ValueError(f'bound a multi-item quote to a single price: {paths}')
        elif kind == 'scope':
            if (any(p.startswith('cenik/') or p == 'kontakt/#kontakt-kancelar' for p in paths) or
                    dialog.locator('.advisor-request details:visible').count()):
                raise ValueError(f'out-of-scope request produced a service offer: {paths}')
        elif kind in ('price', 'prices'):
            # A combined request must show each listed operation with its own published rate.
            required = expected if kind == 'prices' else [paths[0]]
            for target in required:
                if target not in paths[:int(case['rank'])]:
                    raise ValueError(f'missing individual rate: {target}, got {paths}')
                row_id = target.split('#')[1]
                row, = document(prefix + 'cenik/').xpath('//tr[@id=$id]', id=row_id)
                amount, unit = [row.xpath(f'.//*[@class="approved-price-{cls}"]')[0].text_content().strip()
                                for cls in ('value', 'unit')]
                expected_price = f'{amount} {VAT[lang]} / {unit}'
                shown = cards.nth(paths.index(target)).locator('.advice-price').inner_text(timeout=3000)
                if shown.split() != expected_price.split():
                    raise ValueError(f'expected {expected_price}, got {shown}')
        elif kind not in ('link', 'message', 'text'):
            raise ValueError(f'unknown check: {kind}')
    finally:
        dialog.locator('.close-advisor').click()
        dialog.wait_for(state='hidden')


def check_search(page, origin, case):
    """Ask the inline search on the warning hub; rows marked with surfaces=search must give the same safety answer there."""
    lang, kind = case['lang'], case['check']
    prefix = '/' if lang == 'cs' else f'/{lang}/'
    if urlsplit(page.url).path != prefix + 'kontrolky-a-vystrazna-hlaseni/':
        page.goto(origin + prefix + 'kontrolky-a-vystrazna-hlaseni/')
    field = page.locator('#warning-query')
    status = page.locator('#warning-search [role=status]').first
    field.fill('')
    expect(status).to_have_text(re.compile(r'^\s*$'))
    field.fill(case['question'])
    expect(status).to_have_text(re.compile(r'\S'))
    text = ''
    for _ in range(20):
        page.wait_for_timeout(150)
        current = status.inner_text()
        if current == text:
            break
        text = current
    links = page.locator('#warning-search li a:visible').evaluate_all('as => as.map(a => a.href)')
    paths = [urlsplit(u).path[len(prefix):] + ('#' + urlsplit(u).fragment if urlsplit(u).fragment else '') for u in links]
    expected = (case['target'] or '').split('|')
    if case['target'] and not any(actual == t or ('#' not in t and actual.split('#')[0] == t)
                                  for t in expected for actual in paths[:int(case['rank'])]):
        raise ValueError(f'search: expected {expected}, got {paths}')
    if case['message_regex'] and not re.search(case['message_regex'], text, re.I | re.S):
        raise ValueError(f'search: unexpected message: {text}')
    forbidden = case.get('forbidden_message')
    if forbidden and re.search(forbidden, text, re.I | re.S):
        raise ValueError(f'search: forbidden claim: {text}')
    if kind == 'urgent' and not re.search(STOP[lang], text, re.I):
        raise ValueError(f'search: missing immediate stop instruction: {text}')
    if kind == 'nonurgent' and re.search(STOP[lang], text, re.I):
        raise ValueError(f'search: issued an emergency stop for a denied warning: {text}')


FIELD_CASES = [
    # (question without punctuation, required text, forbidden text)
    ('Auto přede mnou hoří moje auto nebrzdí', r'brzd', r'opusťte vůz|pokračujte'),
    ('Včera svítila kontrolka dnes mi hoří auto', r'opusťte vůz.*150 nebo 112', r'pokračujte'),
    ('Moje auto nehoří kouří se z auta za mnou', r'nezastavujte.*odstup', r'opusťte vůz'),
]


def check_field_independence(page, origin):
    """The same question gets the same answer whatever the other field on the hub holds."""
    hub = origin + '/kontrolky-a-vystrazna-hlaseni/'
    for question, required, forbidden in FIELD_CASES:
        punctuated = question.replace(' moje', '. Moje').replace(' dnes', '. Dnes').replace(' kouří', '. Kouří')
        # Assistant: empty search field, an unrelated word, and the punctuated variant left in search.
        answers = set()
        for other in ('', 'klimatizace', punctuated):
            page.goto(hub)
            if other:
                page.locator('#warning-query').fill(other)
                expect(page.locator('#warning-search [role=status]').first).to_have_text(re.compile(r'\S'))
            page.locator('button.js-assistant').first.click()
            dialog = page.locator('#advisor[open]')
            dialog.locator('#ask-text').fill(question)
            dialog.locator('#ask-text').press('Enter')
            status = dialog.locator('[role=status]')
            dialog.locator('ul li a:visible').first.wait_for()
            text = status.inner_text()
            if not re.search(required, text, re.I | re.S) or re.search(forbidden, text, re.I | re.S):
                raise ValueError(f'assistant with search field {other!r}: {question}: {text}')
            answers.add(text)
        if len(answers) != 1:
            raise ValueError(f'assistant answer depends on the search field: {question}: {answers}')
        # Search: empty assistant field and the punctuated variant left in the assistant.
        answers = set()
        for other in ('', punctuated):
            page.goto(hub)
            if other:
                page.locator('button.js-assistant').first.click()
                dialog = page.locator('#advisor[open]')
                dialog.locator('#ask-text').fill(other)
                dialog.locator('#ask-text').press('Enter')
                dialog.locator('ul li a:visible').first.wait_for()
                dialog.locator('.close-advisor').click()
            field = page.locator('#warning-query')
            status = page.locator('#warning-search [role=status]').first
            field.fill(question)
            expect(status).to_have_text(re.compile(r'\S'))
            text = ''
            for _ in range(20):
                page.wait_for_timeout(150)
                if status.inner_text() == text:
                    break
                text = status.inner_text()
            if not re.search(required, text, re.I | re.S) or re.search(forbidden, text, re.I | re.S):
                raise ValueError(f'search with assistant field {other!r}: {question}: {text}')
            answers.add(text)
        if len(answers) != 1:
            raise ValueError(f'search answer depends on the assistant field: {question}: {answers}')


def check_paste_limits(page, origin, surface):
    # The final symptom after character 100 was silently lost with maxlength=100.
    # keyboard.insert_text goes through the browser's real insertion path.
    question = ('Na Octavii mi v servisu vyčetli P0301, motor se někdy třese a kontrolka motoru '
                'za jízdy několikrát blikla. Teď navíc auto nebrzdí.')
    assert len(question) == 130 and question.index('nebrzdí') >= 100
    page.goto(origin + ('/' if surface == 'external dialog' else '/kontrolky-a-vystrazna-hlaseni/'))
    if surface == 'inline search':
        panel = page.locator('#warning-search')
    else:
        page.locator('button.js-assistant').click()
        panel = page.locator('#advisor')
    field = panel.locator('input')
    results = panel.locator('ul a')
    status = panel.locator('[role=status]')

    def paste(text):
        field.focus()
        field.press('ControlOrMeta+a')
        page.keyboard.insert_text(text)
        if field.input_value() != text:
            raise ValueError(f'paste silently changed: supplied {len(text)}, retained {len(field.input_value())}')
        field.press('Enter')

    for size in (130, 2000, 2001, 130):
        # Keep the decisive symptom at the end even for the boundary cases.
        text = question.replace('Teď navíc', ' ' * (size - len(question)) + 'Teď navíc')
        paste(text)
        if size <= 2000:
            expect(status).to_contain_text(re.compile(STOP['cs'], re.I))
            expect(results.first).to_have_attribute('href', re.compile(r'/brzdovy-pedal-ztvrdl-nebo-se-propada/(?:[?][^#]*)?#article-action$'))
        else:
            expect(status).to_contain_text(re.compile(r'2[ \u00a0]000.*nebyl vyhodnocen.*zkraťte', re.I))
            expect(results).to_have_count(0)
            expect(panel.locator('.advisor-request details, .advisor-choices button')).to_have_count(0)


def check_new_question(page, origin, lang, hub):
    prefix = '/' if lang == 'cs' else f'/{lang}/'
    page.goto(origin + prefix + ('kontrolky-a-vystrazna-hlaseni/' if hub else ''))
    launcher = page.locator('button.js-assistant')
    launcher.focus()
    launcher.press('Enter')
    dialog = page.locator('#advisor[open]')
    field = dialog.locator('#ask-text')
    fresh = dialog.locator('.advisor-new')
    label = {'cs': 'Nový dotaz', 'de': 'Neue Frage', 'en': 'New question'}[lang]
    expect(field).to_be_focused()
    expect(fresh).to_be_hidden()
    field.fill('P0301')
    field.press('Enter')
    expect(dialog.locator('[role=status]')).to_contain_text('P0301')
    expect(fresh).to_have_accessible_name(label)
    field.focus()
    field.press('Shift+Tab')
    expect(fresh).to_be_focused()
    fresh.press('Space')
    expect(field).to_be_focused()
    expect(field).to_have_value('')
    expect(fresh).to_be_hidden()
    expect(dialog.locator('ul a, .advisor-request details, .advisor-choices button')).to_have_count(0)
    expect(dialog.locator('[role=status]')).to_be_empty()
    # Cancelling an in-flight lookup must never restore the old response.
    # Both events occur in the same task, before the lookup promise resolves.
    field.fill('P0301')
    dialog.evaluate("""d => {
        d.querySelector('form').requestSubmit();
        d.querySelector('.advisor-new').click();
    }""")
    # Start another query immediately. Its final result must be independent.
    field.fill('P0302')
    field.press('Enter')
    expect(dialog.locator('[role=status]')).to_contain_text('P0302')
    expect(dialog.locator('[role=status]')).not_to_contain_text('P0301')
    page.keyboard.press('Escape')
    # Chromium may use the first Escape to clear a populated native search field.
    # In that case the next Escape must dismiss the dialog from the empty field.
    if dialog.count():
        expect(field).to_have_value('')
        page.keyboard.press('Escape')
    expect(dialog).to_have_count(0)
    expect(launcher).to_be_focused()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--regressions-only', action='store_true',
                        help='run the incident regressions and the new-question controls')
    args = parser.parse_args()
    files = ['advisor-regressions.tsv']
    if not args.regressions_only:
        files.insert(0, 'advisor-language-cases.tsv')
    cases = []
    for name in files:
        with HERE.joinpath(name).open(encoding='utf-8', newline='') as f:
            cases.extend(csv.DictReader(f, delimiter='\t'))
    failed, passed, searched = [], Counter(), Counter()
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
                search_page = None
                for case in (c for c in cases if c['lang'] == lang):
                    try:
                        check(page, origin, case)
                        if 'search' in (case.get('surfaces') or ''):
                            if search_page is None:
                                search_page = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
                                search_page.set_default_timeout(5000)
                                search_page.route('**/*', lambda r: r.continue_() if r.request.method == 'GET' and
                                                  r.request.url.startswith(origin + '/') else r.abort())
                            check_search(search_page, origin, case)
                            searched[lang] += 1
                        passed[lang] += 1
                    except Exception as exc:
                        failed.append((lang, case['question'], str(exc)))
                if search_page is not None:
                    search_page.close()
                for hub in (False, True):
                    surface = 'hub' if hub else 'homepage'
                    try:
                        check_new_question(page, origin, lang, hub)
                        print(f'new question OK: {lang} {surface}')
                    except Exception as exc:
                        failed.append((lang, 'new question: ' + surface, str(exc)))
                if lang == 'cs':
                    try:
                        check_field_independence(page, origin)
                        print('field independence OK: assistant and hub search')
                    except Exception as exc:
                        failed.append((lang, 'field independence', str(exc)))
                if lang == 'cs' and not args.regressions_only:
                    for surface in ('external dialog', 'hub dialog', 'inline search'):
                        try:
                            check_paste_limits(page, origin, surface)
                            print(f'paste limits OK: {surface} (130, 2000, 2001, recovery)')
                        except Exception as exc:
                            failed.append((lang, 'paste limits: ' + surface, str(exc)))
                page.close()
        finally:
            browser.close()
            srv.shutdown()
    for lang in VAT:
        print(f'{lang}: {passed[lang]}/{sum(c["lang"] == lang for c in cases)}'
              f' (inline search too: {searched[lang]})')
    for lang, q, error in failed:
        print(f'FAIL [{lang}] {q}\n  {error}')
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main())
