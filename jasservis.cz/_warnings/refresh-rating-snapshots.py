"""Refresh the two public rating snapshots from the site's existing aggregate feeds.

Use --check to validate the published data without writing any files. No API key,
review text or customer data is needed. A failing provider does not replace the
last verified copy or prevent the other provider from refreshing.
"""
import argparse
import json
import math
import os
import sys
import tempfile
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.request import Request, urlopen

OUT = Path(__file__).resolve().parents[1] / 'wp-content/themes/jasservis-2026'
SERVICE = 'https://jasservis-google-hodnoceni.sleek-bass-5878.chatgpt.site/'
SOURCES = {
    'google': ('Google', 'https://maps.google.com/maps?cid=14113684367371719453', 'rating.json'),
    'firmy': ('Firmy.cz', 'https://www.firmy.cz/detail/12996882-j-s-servis-jaroslav-mateju-statenice-cerny-vul.html', 'firmy-rating.json'),
}


def instant(s):
    if not isinstance(s, str):
        raise ValueError('invalid timestamp')
    t = datetime.fromisoformat(s.replace('Z', '+00:00'))
    if t.utcoffset() is None:
        raise ValueError('missing timestamp timezone')
    return t


def public_fields(data, name, profile, now):
    if data['source'] != name or data['profileUrl'] != profile:
        raise ValueError('unexpected provider or profile')
    score, count = data['rating'], data['count']
    if (type(score) not in (int, float) or not math.isfinite(score) or not 1 <= score <= 5
            or type(count) is not int or not 1 <= count <= 2**53-1):
        raise ValueError('invalid rating or count')
    age = now - instant(data['updatedAt'])
    if not -timedelta(minutes=5) <= age < timedelta(hours=48):
        raise ValueError('source is stale or future-dated')
    return {k: data[k] for k in ('source', 'rating', 'count', 'updatedAt', 'profileUrl')}


def refresh(key, check):
    name, profile, endpoint = SOURCES[key]
    file = OUT / (key + '-rating-snapshot.json')
    old = json.loads(file.read_text(encoding='utf-8'))
    now = datetime.now(timezone.utc)
    if check:
        public_fields(old, name, profile, now)
        return 'valid'
    url = SERVICE + endpoint
    with urlopen(Request(url, headers={'Accept': 'application/json', 'Cache-Control': 'no-cache'}), timeout=20) as response:
        if response.status != 200 or response.geturl() != url:
            raise ValueError('unexpected response')
        raw = response.read(16_385)
        if len(raw) > 16_384:
            raise ValueError('unexpectedly large feed')
        data = public_fields(json.loads(raw), name, profile, now)
    if instant(data['updatedAt']) < instant(old['updatedAt']):
        raise ValueError('source is older than saved snapshot')
    if all(old.get(k) == v for k, v in data.items()):
        return 'unchanged'
    with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=OUT, delete=False) as tmp:
        json.dump(data, tmp, ensure_ascii=False, separators=(',', ':'))
        tmp.write('\n')
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, file)
    return 'updated'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    failed = False
    for source in SOURCES:
        try:
            print(source, refresh(source, args.check))
        except (OSError, ValueError, TypeError, KeyError) as exc:
            print(source, str(exc), file=sys.stderr)
            failed = True
    sys.exit(int(failed))
