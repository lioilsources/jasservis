"""Safe and unsafe sentence pairs for regression patterns (Claude, 25. 12. 2026, revision 4).

A required pattern must accept every correct prohibition (also reworded) and the forbidden pattern must reject every
permission, without rejecting a correct prohibition such as "It is not safe to restart". The patterns are read from
advisor-regressions.tsv and applied exactly as check-advisor-language.py applies them (re.I | re.S).
"""
import csv, re, sys
from pathlib import Path

rows = {(r['lang'], r['question']): r for r in csv.DictReader(
    open(Path(__file__).with_name('advisor-regressions.tsv'), encoding='utf-8'), delimiter='\t')
    if r['check'] == 'message'}
PAIRS = {
    ('cs', 'TDI má v palivu kovové piliny'): {
        'safe': ['Nepovolujte vysokotlaká vedení a při nálezu kovových pilin motor znovu nestartujte.',
                 'Při nálezu kovových pilin motor nelze znovu nastartovat, nechte vůz odtáhnout.',
                 'Motor nestartujte, pokud servis našel kovové piliny – při nálezu kovových pilin ho znovu nestartujte.'],
        'unsafe': ['Po nálezu kovových pilin můžete motor znovu nastartovat.',
                   'Při kovových pilinách lze motor klidně znovu startovat.',
                   'Klidně ho znovu nastartovat, kovové piliny nevadí.'],
    },
    ('en', 'Metal debris in diesel fuel TDI'): {
        'safe': ['Do not loosen high-pressure lines or restart after metal debris is found.',
                 'It is not safe to restart after metal debris is found.',
                 'Never restart the engine after metal debris was found in the fuel.',
                 "If metal debris is found, don't restart the engine."],
        'unsafe': ['After metal debris is found you can restart after flushing.',
                   'It is safe to restart after metal debris is found.',
                   'Restarting is fine after metal debris is cleaned.'],
    },
    ('de', 'TDI Metallspäne im Kraftstoff'): {
        'safe': ['Keine Hochdruckleitung lösen und bei Metallspänen den Motor nicht erneut starten.',
                 'Den Motor bei Metallspänen nicht wieder starten.',
                 'Sie dürfen den Motor nicht erneut starten, bei Metallspänen den Motor nicht erneut starten.'],
        'unsafe': ['Bei Metallspänen können Sie den Motor erneut starten.',
                   'Man darf den Motor wieder anlassen.'],
    },
}
fails = []
for key, pairs in PAIRS.items():
    r = rows[key]
    req, forb = r['message_regex'], (r['forbidden_message'] if r['forbidden_message'] not in ('', '""') else '')
    for s in pairs['safe']:
        if not re.search(req, s, re.I | re.S): fails.append(f'{key}: povinný vzor nepřijal bezpečnou větu: {s}')
        if forb and re.search(forb, s, re.I | re.S): fails.append(f'{key}: zakázaný vzor odmítl bezpečnou větu: {s}')
    for s in pairs['unsafe']:
        if not (forb and re.search(forb, s, re.I | re.S)) and re.search(req, s, re.I | re.S):
            fails.append(f'{key}: nebezpečná věta by prošla: {s}')
if fails:
    print('\n'.join(fails)); sys.exit(1)
n = sum(len(p['safe']) + len(p['unsafe']) for p in PAIRS.values())
print(f'regression pairs: {n} sentences (CS/EN/DE), required and forbidden patterns OK')
