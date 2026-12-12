"""Build word-to-page lists for public pages only. No snippets or raw HTML.

Uses only Python's standard library. Called by generate-warning-search.mjs.
Run with --check to verify that changes in the website are reflected in search.
"""
import json
import re
import sys
import unicodedata
from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VOID = set('area base br col embed hr img input link meta param source track wbr'.split())
SKIP = set('script style noscript template svg iframe dialog form nav footer button textarea'.split())
HEADING = set('h1 h2 h3 h4 h5 h6 summary th dt'.split())


class Article(HTMLParser):
    def __init__(self):
        super().__init__()
        self.stack = []
        self.tags = []
        self.title = []
        self.heading = []
        self.body = []
        self.private = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'meta' and ((a.get('http-equiv') or '').lower() == 'refresh' or
                              'noindex' in (a.get('content') or '').lower()):
            self.private = True
        if tag in VOID:
            if tag == 'img' and a.get('alt'):
                self.handle_data(a['alt'])
            return
        self.tags.append(tag)
        self.stack.append('skip' if tag in SKIP or 'hidden' in a or a.get('aria-hidden') == 'true' else tag)

    def handle_endtag(self, tag):
        if tag not in VOID and tag in self.tags:
            start = len(self.tags) - 1 - self.tags[::-1].index(tag)
            del self.tags[start:]
            del self.stack[start:]

    def handle_data(self, text):
        if ('main' not in self.stack and 'h1' not in self.stack) or 'skip' in self.stack or not text.strip():
            return
        if 'h1' in self.stack:
            self.title.append(text)
        (self.heading if HEADING.intersection(self.stack) else self.body).append(text)


def words(parts):
    # The same case/diacritic folding as in warning-search.js.
    raw = unicodedata.normalize('NFD', ' '.join(parts).lower())
    folded = ''.join(c for c in raw if not unicodedata.category(c).startswith('M')).replace('đ', 'd')
    return {w for w in re.findall(r'[^\W_]+', folded) if 2 <= len(w) <= 40 and
            not w.isdigit() and not re.fullmatch(r'(?=.*[0-9])[a-z0-9]{17}', w) and
            not re.fullmatch(r'[pbcu]\d[0-9a-f]{2,}', w)}


def generate(lang):
    base = ROOT / lang
    pages = []
    postings = defaultdict(list)
    for file in sorted(base.rglob('index.html')):
        path = file.relative_to(base)
        if path.parts[0] in ('en', 'de') or any(p.startswith(('_', '.', 'wp-')) for p in path.parts):
            continue
        page = Article()
        page.feed(file.read_text(encoding='utf-8'))
        page.close()
        if page.private:
            continue
        slug = path.as_posix().removesuffix('index.html')
        title = ' '.join(' '.join(page.title).split())
        if not title or not re.fullmatch(r'(?:[a-z0-9-]+/)*', slug):
            raise ValueError(f'Missing heading or unexpected public path: {file}')
        pages.append([slug, title])
        headings = words(page.heading)
        for word in words(page.body) | headings:
            # Negative numbers mark occurrences in headings and table headers.
            postings[word].append(-len(pages) if word in headings else len(pages))
    data = json.dumps(dict(pages=pages, words=postings), ensure_ascii=False,
                      sort_keys=True, separators=(',', ':')) + '\n'
    target = base / 'kontrolky-a-vystrazna-hlaseni' / 'site-words.json'
    if '--check' in sys.argv:
        if data != target.read_text(encoding='utf-8'):
            raise ValueError(f'Stale site search: {target}')
    else:
        target.write_text(data, encoding='utf-8')
    print(lang or 'cs', len(pages), 'pages,', len(postings), 'terms')


for locale in ('', 'de', 'en'):
    generate(locale)
