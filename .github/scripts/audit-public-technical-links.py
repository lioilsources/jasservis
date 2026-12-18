#!/usr/bin/env python3
"""Inventory external technical references in the customer-facing build."""
import argparse
import html
import re
from urllib.parse import urlsplit, unquote
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("root", type=Path)
p.add_argument("--enforce", action="store_true")
a = p.parse_args()
if not a.root.is_dir():
    p.error("Build directory does not exist")
blocked = set("MC-10122274-9999 MC-10074003-2280 MC-10120233-9999 MC-10073289-2280 MC-10144683-9999 MC-10190946-0001 MC-10150759-9999 MC-10158729-0001 MC-10241182-0001 MC-10168773-0001 MC-10172896-0001 MC-10239843-9999 MC-11009928-0001 MC-10194495-0001 MC-10162897-0001 MC-10198575-0001 MC-10188560-0001 MC-10230646-0001 MC-10119938-9999 MC-10208283-0001 MC-10157577-9999 MC-10198232-0001 MC-10204722-0001 MC-10236096-0001 SB-10067198-5290 MC-10226547-0001 MC-10120206-9999 MC-10162821-0001 MC-10220338-0001 MC-10123762-9999 MC-10208280-0001 MC-10199782-0001 MC-10238297-0001 SB-10093541-0699 MC-10238619-9999 MC-10238621-9999 MC-10165516-0001 MC-10168364-0001 MC-10119856-9999 MC-10145089-9999 MC-10122775-9999 MC-10121363-9999 MC-10158675-0001 MC-10171973-0001 MC-10212145-0001 MC-10243973-0001 MC-10171995-0001 MC-10121325-9999 MC-10123603-9999 MC-10123719-9999 MC-10178438-0001 MC-10242931-0001 MC-10172599-0001 MC-10171808-0001 MC-10242669-9999 MC-10125536-9999 MC-10118409-9999 MC-10120324-9999 MC-10126863-9999 MC-10209422-0001 MC-10209418-0001 MC-10118340-9999 MC-10166730-0001 SB-10068131-6903 MC-10251623-0001 SB-10067176-5290 MC-10123100-9999 MC-10122981-9999 MC-10123028-9999 MC-10217691-0001 MC-10238023-9999 SB-10045560-1452 MC-10190516-0001 MC-10073838-2280 MC-10187508-0001 MC-10208920-0001 MC-10224370-0001 MC-10205518-0001 MC-10241738-9999 MC-10181436-0001 MC-10130027-9999 SB-10067763-2280 MC-10122336-9999 MC-10228180-0001 MC-10242674-9999 MC-10209103-0002 MC-10176955-0001 MC-10208298-0001 MC-10121170-9999 SB-10052519-6931 MC-10121291-9999 MC-10123051-9999 MC-10201483-0001 MC-10251639-0001 MC-10238301-0001 MC-10175389-0001 SB-10070415-2280 MC-10133347-9999 MC-10122449-9999 MC-10174576-0001 MC-10248154-0001".lower().split())
# Provisional hold: this public NHTSA reference was removed from twelve article
# URLs in PR #661. Prevent reintroduction while original PDF is unavailable.
# This is a publishing-policy hold, not a finding of private-document leakage.
blocked.add("MC-11032141-0001".lower())
# Public NHTSA bulletins containing workshop measurement or diagnostic details;
# publishing-policy replacement with erWin, not a private-document leak.
blocked.update("MC-10216016-0001 MC-10244467-0001".lower().split())
# Provisional publishing-policy hold: original NHTSA PDF unavailable;
# secondary metadata indicates a technician-only HV measurement bulletin.
# Not a verified original-content classification or a private-data leak.
blocked.add("MC-11001507-0001".lower())
# Public service action 38G3 includes workshop repair instructions. Preserve
# the customer campaign lookup separately; this is not a private-data leak.
blocked.add("MC-11016571-0001".lower())
# Accept explicit, scheme-relative and bare known-host links.
pattern = re.compile(
    r'https?://[^\s<>"\x27]+'
    r'|(?<![:/\w])//[^\s<>"\x27]+'
    r'|(?<![\w.@/-])(?:drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|drive\.googleusercontent\.com|static\.nhtsa\.gov)\.?'
    r'(?=[/:?#\s<>"\x27]|$)[^\s<>"\x27]*',
    re.I,
)
bad = review = 0
for f in sorted(a.root.rglob("*")):
    if not f.is_file() or (f.name not in {"_redirects", "_headers"} and f.suffix.lower() not in {".html", ".htm", ".json", ".js", ".xml", ".txt", ".md", ".csv", ".webmanifest", ".mjs", ".cjs", ".py", ".css", ".svg", ".yaml", ".yml", ".ts", ".tsx", ".jsx", ".jsonl", ".ndjson"}):
        continue
    s = f.read_text(encoding="utf-8", errors="replace")
    # Normalize encoded separators before extracting URLs, not only after.
    for _ in range(2):
        s = html.unescape(unquote(s)).replace(r"\/", "/")
        s = re.sub(r"\\u00(2[eEfF]|3[aA]|26)", lambda m: chr(int(m.group(1), 16)), s)
    for url in sorted(set(pattern.findall(s))):
        u = url.lower()
        normalized = u if u.startswith(("http://", "https://", "//")) else "//" + u
        try:
            host = (urlsplit(normalized).hostname or "").rstrip(".")
        except ValueError:
            host = ""
        decoded = unquote(u)
        if host in {"drive.google.com", "docs.google.com", "drive.usercontent.google.com", "drive.googleusercontent.com"} or any(x in decoded for x in blocked):
            bad += 1
            print(f"BLOCK {f.relative_to(a.root)} [restricted reference redacted]")
        elif host == "static.nhtsa.gov" and "/odi/tsbs/" in decoded:
            review += 1
            print(f"REVIEW {f.relative_to(a.root)} {url}")
print(f"Blocked references: {bad}; review references: {review}")
raise SystemExit(1 if a.enforce and bad else 0)
