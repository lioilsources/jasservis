#!/usr/bin/env python3
"""Inventory external technical references in the customer-facing build."""
import argparse
from collections import Counter
import hashlib
import html
import json
import re
import zlib
from urllib.parse import urlsplit, unquote
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("root", type=Path)
p.add_argument("--enforce", action="store_true")
p.add_argument("--enforce-new", action="store_true", help="Reject new unclassified NHTSA file-URL pairs and extra occurrences of pending pairs")
p.add_argument("--legacy-articles", action="store_true", help="Apply exact retained-reference scope for the separate legacy article tree")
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
# Audi of America TSB 2074984/2, dated 2024-12-16: manufacturer PDF text indexed
# at NHTSA confirms workshop software-update instructions (2026-12-18 review).
# PDF image rendering unavailable; this is a public-document policy decision, not a private leak.
blocked.add("MC-11012508-0001".lower())
# 2026-12-19: NHTSA-indexed manufacturer PDF text (Audi 2075969/2, 2070217/3)
# confirms detailed workshop procedures. Direct PDF rendering unavailable.
# Publishing-policy holds, not evidence of a private J&S document leak.
blocked.update("MC-11012496-0001 MC-11005872-0001".lower().split())
# 2026-12-19: VW 2066761/3, manufacturer text indexed at NHTSA, all six pages.
# Workshop diagnostic/repair guidance; public document, not a private leak.
# Direct PDF image rendering unavailable.
blocked.add("MC-11008866-0001".lower())
# 2026-12-19: provisional publishing-policy hold. Manufacturer-format PDF copies
# at OEMDTC, including visual page checks, show workshop procedures (VW 2014603/20,
# 2034406/8, 2017813/19 and Audi 2074826/1). Official NHTSA files could not be
# retrieved; exact provenance is unverified. Not evidence of a private J&S leak.
blocked.update("MC-11008853-0001 MC-11025439-0001 MC-11008857-0001 MC-11007224-0001".lower().split())
# 2026-12-19: provisional publishing-policy holds; public manufacturer-format
# copies at OEMDTC visually inspected (VW 2070207/8 and Audi 2059057/15).
# NHTSA originals unavailable, exact provenance unverified; not a private leak.
blocked.update("MC-11007395-0001 MC-11036901-0001".lower().split())
# Accept explicit, scheme-relative and bare known-host links.
pattern = re.compile(
    r'https?://[^\s<>"\x27]+'
    r'|(?<![:/\w])//[^\s<>"\x27]+'
    r'|(?<![\w.@/-])(?:drive\.google\.com|docs\.google\.com|drive\.usercontent\.google\.com|drive\.googleusercontent\.com|static\.nhtsa\.gov)\.?'
    r'(?=[/:?#\s<>"\x27]|$)[^\s<>"\x27]*',
    re.I,
)
# Evidence register (original NHTSA PDFs checked 2026-12-18; relevant pages
# visually inspected). Exact document paths, not a bypass of the blocking rule.
# Retention is limited to informational, model/market-specific context;
# current VIN-specific service data and instructions remain authoritative.
retained_information = {
    "/odi/tsbs/2016/mc-10130166-9999.pdf",  # Golf Alltrack MY2017 capacity chart
    "/odi/tsbs/2015/mc-10127716-9999.pdf",  # e-Golf MY2015 capacity chart
    "/odi/tsbs/2019/mc-10168645-0001.pdf",  # VW US MY2019 maintenance schedule
    "/odi/tsbs/2020/mc-10171998-0001.pdf",  # VW oil approval list, 2012855/29
    "/odi/tsbs/2017/mc-10127752-9999.pdf",  # Audi 2047830/1, brake-fluid information
    "/odi/tsbs/2012/sb-10063888-7690.pdf",  # Audi 2031722/1, specific A3 noise
    "/odi/tsbs/2016/mc-10236438-9999.pdf",  # VW 2022549, fan after-run
    "/odi/tsbs/2019/mc-10165537-0001.pdf",  # Audi jacking mode, driver safety
    "/odi/tsbs/2020/mc-10172604-0001.pdf",  # Audi RS3 Dynamic Package tire info
    "/odi/tsbs/2022/mc-10208466-0001.pdf",  # VW 2022548/9 coolant compatibility
    "/odi/tsbs/2021/mc-10190993-0001.pdf",  # Audi US MY2022 maintenance schedule
}
# 2026-12-19: Audi 2027368/6 (2024-07-31), MC-11005904-0001.
# Full three-page manufacturer text indexed at the original NHTSA URL confirms
# informational customer guidance only; OEMDTC copy agrees. Direct original PDF
# download/rendering unavailable, binary identity not verified. Retain ONLY the
# three existing file-URL pairs, not a general approval or a private-data finding.
retained_scoped = {
    ("de/rady-pro-ridice/keyless-nereaguje-na-kliku/index.html", "https://static.nhtsa.gov/odi/tsbs/2024/MC-11005904-0001.pdf#page=2"),
    ("en/rady-pro-ridice/keyless-nereaguje-na-kliku/index.html", "https://static.nhtsa.gov/odi/tsbs/2024/MC-11005904-0001.pdf#page=2"),
    ("rady-pro-ridice/keyless-nereaguje-na-kliku/index.html", "https://static.nhtsa.gov/odi/tsbs/2024/MC-11005904-0001.pdf#page=2"),
}
# Existing parallel legacy KESSY article is outside the customer build.
# Retain its exact informational reference only in this separately scanned tree.
if a.legacy_articles:
    retained_scoped = {
        ("keyless-nereaguje-na-kliku/index.html", "https://static.nhtsa.gov/odi/tsbs/2024/MC-11005904-0001.pdf#page=2"),
    }
# Temporary unresolved baseline now empty. Never auto-refresh it.
pending_review = set()
bad = review = retained = unresolved = new_unresolved = 0
extra_pending_occurrences = 0
extra_scoped_occurrences = 0
review_documents = set()
retained_documents = set()
unresolved_documents = set()
# Backups and archives must not pass merely because their extension is not
# part of the text scanner. Source maps are text and may contain source code.
# Reject symlinks before is_file() so broken links and directory links are
# included, without following them outside the customer artifact.
backup_suffixes = {".bak", ".backup", ".old", ".orig", ".swp", ".swo", ".tmp", ".save"}
archive_suffixes = {".zip", ".7z", ".rar", ".tar", ".tgz", ".gz", ".bz2", ".xz"}
archive_magic = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08",
                 b"7z\xbc\xaf\x27\x1c", b"Rar!\x1a\x07", b"\x1f\x8b",
                 b"\xfd7zXZ\x00") + tuple(b"BZh" + bytes([level]) for level in range(49, 58))
# Only the listed paths are admitted. Byte drift from master e0f22ec
# is advisory. compile-topic-search.mjs --check enforces generated content
# per language, and the decoded text still goes through the link policy.
reviewed_catalogues = {
    "kontrolky-a-vystrazna-hlaseni/tema-v1.bin": "7e179fdd7d569799d25b607da5ee5bcb827690709071cbf22a8c90f4e8f78a7b",
    "en/kontrolky-a-vystrazna-hlaseni/tema-v1.bin": "e24f05c2a3b8569da89c266dd7519c374ef666a9e32530661abfe1dbd928c0e9",
    "de/kontrolky-a-vystrazna-hlaseni/tema-v1.bin": "9bd5d55568896da9ac03e7de77ee8a7b3790c02ab48393dd8822dbf1760e8862",
}

# Fail closed on file types outside the customer artifact inventory. This is
# a format admission check, not a proof of safe image pixels or metadata.
text_suffixes = {".html", ".htm", ".json", ".js", ".xml", ".txt", ".md",
                 ".csv", ".tsv", ".webmanifest", ".mjs", ".cjs", ".py",
                 ".sh", ".css", ".svg", ".yaml", ".yml", ".ts", ".tsx",
                 ".jsx", ".jsonl", ".ndjson", ".map"}
text_names = {"_redirects", "_headers", "CNAME"}
legacy_eot_alias = "wp-content/plugins/cherry-plugin/lib/js/FlexSlider/fonts/flexslider-icon.eot@"

def admitted_media(rel, suffix, prefix, size):
    if suffix in {".jpg", ".jpeg"}:
        return prefix.startswith(b"\xff\xd8\xff")
    if suffix == ".png":
        return prefix.startswith(b"\x89PNG\r\n\x1a\n")
    if suffix == ".gif":
        return prefix.startswith((b"GIF87a", b"GIF89a"))
    if suffix == ".webp":
        return prefix[:4] == b"RIFF" and prefix[8:12] == b"WEBP"
    if suffix == ".webm":
        return prefix.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in prefix[:128]
    if suffix in {".avif", ".mp4"}:
        length = int.from_bytes(prefix[:4], "big")
        if prefix[4:8] != b"ftyp" or not 16 <= length <= len(prefix):
            return False
        brands = [prefix[8:12]] + [prefix[i:i+4] for i in range(16, length, 4)]
        avif = any(x in (b"avif", b"avis") for x in brands)
        return avif if suffix == ".avif" else not avif and any(
            x in (b"isom", b"iso2", b"mp41", b"mp42", b"avc1", b"M4V ", b"dash")
            for x in brands)
    if suffix in {".woff", ".woff2"}:
        magic = b"wOFF" if suffix == ".woff" else b"wOF2"
        return prefix.startswith(magic) and int.from_bytes(prefix[8:12], "big") == size
    if suffix == ".ttf":
        return prefix.startswith((b"\x00\x01\x00\x00", b"true", b"typ1"))
    if suffix == ".eot" or (suffix == ".eot@" and rel == legacy_eot_alias):
        return prefix[34:36] == b"LP" and int.from_bytes(prefix[:4], "little") == size
    return False

def read_catalogue(path, expected):
    with path.open("rb") as stream:
        raw = stream.read(2 * 1024 * 1024 + 1)
    if len(raw) > 2 * 1024 * 1024:
        raise ValueError("oversized catalogue")
    decoder = zlib.decompressobj(31)
    payload = decoder.decompress(raw, 8 * 1024 * 1024 + 1)
    if len(payload) > 8 * 1024 * 1024 or not decoder.eof or decoder.unused_data or decoder.unconsumed_tail:
        raise ValueError("invalid bounded catalogue")
    text = payload.decode("utf-8", errors="strict")
    if not isinstance(json.loads(text), dict):
        raise ValueError("invalid catalogue JSON")
    if hashlib.sha256(raw).hexdigest() != expected:
        print("::warning::Catalogue SHA-256 differs from reviewed bytes [path redacted]")
    return text

# Existing PDFs in both the current master and draft trees at audit revision
# 0c54521d. These are a transitional inventory, NOT content approval.
# New and renamed PDFs are held. Changed bytes at listed paths warn only.
pending_pdf_baseline = {
}
# Exact-byte content review completed for these customer PDFs.
# Multivan (2026-12-19, edeb1f18): one page, five indirect objects, one
# content stream (FlateDecode, Adler-32 verified), no text operators or
# embedded attachments, one startxref. All 407 painted objects inspected
# geometrically, including four masks. Only two frame-outline strokes
# have bounding boxes intersecting the masks; no underlying filled glyphs
# or image intersects them. Public rendering also inspected; public byte
# identity not verified. This is not a legal guarantee of anonymisation.
# Emergency card: visual, structural and QR-content review completed.
# Price list: all 11 pages rendered and reviewed; 10 internal page links only.
# Associated embedded C2PA manifest, 8 JUMBF containers, 4 parseable CBOR
# objects, inert one-path SVG and structured COSE Sign1 inspected; no
# monitored private-document or personal-identifier indicators found.
# Authenticity (signature, asset binding, chain trust) NOT cryptographically
# validated. Content review is not an authenticity endorsement.
reviewed_pdf_baseline = {
    "wp-content/uploads/2026/11/JASSERVIS_cenik_sluzeb_od_2026-11-01.pdf": (591220, "6cfe20199afb29078280d9a2773602cb8b8d18752c562cd5b832279973d99d2f"),
    "wp-content/uploads/2026/10/specializovana-diagnostika/Multivan-anonymizovany.pdf": (99656, "d5aa2a0cea457bae72ad7642dde48272ae903610368faaf9a3f967f4ac81b3ad"),
    "wp-content/uploads/jasservis-2026/karticka-rychle-pomoci-skladaci-a4.pdf": (205428, "866ad067ce49bb5b57f11e20406a8d7d32fce20595d48fe6656293d559b5175e"),
}
pdf_unverified_provenance = {
    "wp-content/uploads/2026/11/JASSERVIS_cenik_sluzeb_od_2026-11-01.pdf",
}
pending_provenance_count = 0
pending_pdf_count = 0
reviewed_pdf_count = 0
artifact_holds = 0
for f in sorted(a.root.rglob("*")):
    if f.is_symlink():
        artifact_holds += 1
        print("ARTIFACT-HOLD symlink [path redacted]")
        continue
    if not f.is_file():
        continue
    if f.name.endswith("~") or f.suffix.lower() in backup_suffixes | archive_suffixes:
        artifact_holds += 1
        print("ARTIFACT-HOLD backup or archive filename [path redacted]")
        continue
    rel = f.relative_to(a.root).as_posix()
    if rel in reviewed_catalogues:
        try:
            s = read_catalogue(f, reviewed_catalogues[rel])
        except (OSError, ValueError, zlib.error):
            artifact_holds += 1
            print("ARTIFACT-HOLD invalid customer catalogue [path redacted]")
            continue
    else:
        with f.open("rb") as stream:
            prefix = stream.read(1024)
        if prefix.startswith(archive_magic) or prefix[257:262] == b"ustar":
            artifact_holds += 1
            print("ARTIFACT-HOLD archive signature [path redacted]")
            continue
        pdf_signature = re.search(rb"%PDF-[0-9]\.[0-9]", prefix) is not None
        expected = reviewed_pdf_baseline.get(rel, pending_pdf_baseline.get(rel))
        if expected is not None or f.suffix.lower() == ".pdf" or pdf_signature:
            if expected is None or not pdf_signature:
                artifact_holds += 1
                print("ARTIFACT-HOLD new or invalid PDF [path redacted]")
                continue
            size, digest = expected
            data = f.read_bytes()
            if len(data) != size or hashlib.sha256(data).hexdigest() != digest:
                print("::warning::PDF size or SHA-256 differs from reviewed bytes [path redacted]")
                # Scan literal references too. This is not a PDF content review.
                s = data.decode("latin-1")
            elif rel in reviewed_pdf_baseline:
                reviewed_pdf_count += 1
                if rel in pdf_unverified_provenance:
                    pending_provenance_count += 1
                continue
            else:
                pending_pdf_count += 1
                continue
        elif f.name not in text_names and f.suffix.lower() not in text_suffixes:
            if not admitted_media(rel, f.suffix.lower(), prefix, f.stat().st_size):
                artifact_holds += 1
                print("ARTIFACT-HOLD unknown file type or inconsistent media signature [path redacted]")
            continue
        else:
            # Decode Unicode BOMs explicitly; ambiguous or malformed text must
            # not silently evade the URL policy.
            try:
                raw = f.read_bytes()
                if raw.startswith((b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff")):
                    s = raw.decode("utf-32")
                elif raw.startswith((b"\xff\xfe", b"\xfe\xff")):
                    s = raw.decode("utf-16")
                else:
                    s = raw.decode("utf-8-sig")
                if "\x00" in s:
                    raise ValueError("NUL in public text")
            except (OSError, ValueError):
                artifact_holds += 1
                print("ARTIFACT-HOLD malformed or ambiguous public text [path redacted]")
                continue
    # Normalize encoded separators before extracting URLs, not only after.
    for _ in range(2):
        s = html.unescape(unquote(s)).replace(r"\/", "/")
        s = re.sub(r"\\u00(2[eEfF]|3[aA]|26)", lambda m: chr(int(m.group(1), 16)), s)
    occurrences = Counter(pattern.findall(s))
    for url in sorted(occurrences):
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
            doc_path = urlsplit(normalized).path
            review_documents.add(doc_path)
            pair = (f.relative_to(a.root).as_posix(), url)
            if doc_path in retained_information or pair in retained_scoped:
                retained += 1
                retained_documents.add(doc_path)
                if pair in retained_scoped:
                    extra_scoped_occurrences += occurrences[url] - 1
            else:
                unresolved += 1
                unresolved_documents.add(doc_path)
                if (f.relative_to(a.root).as_posix(), url) not in pending_review:
                    new_unresolved += 1
                else:
                    extra_pending_occurrences += occurrences[url] - 1
            if rel in reviewed_pdf_baseline or rel in pending_pdf_baseline:
                print("REVIEW PDF [path and reference redacted]")
            else:
                print(f"REVIEW {f.relative_to(a.root)} {url}")
print(f"Blocked references: {bad}; review references: {review}")
# Preserve the legacy summary and REVIEW rows for baseline comparisons.
print(f"Review classification (unique file-URL pairs): retained-information={retained}; unclassified={unresolved}")
print(f"Review document paths: total={len(review_documents)}; retained-information={len(retained_documents)}; unclassified={len(unresolved_documents)}")
print(f"New unclassified file-URL pairs: {new_unresolved}")
print(f"Extra occurrences of pending file-URL pairs: {extra_pending_occurrences}")
print(f"Extra occurrences of scoped retained file-URL pairs: {extra_scoped_occurrences}")
print(f"Existing PDFs pending content review: {pending_pdf_count}")
print(f"Content-reviewed PDFs with exact verified bytes: {reviewed_pdf_count}")
print(f"Content-reviewed PDFs with provenance signature not validated: {pending_provenance_count}")
print(f"Artifact holds: {artifact_holds}")
raise SystemExit(1 if (a.enforce and (bad or artifact_holds)) or (a.enforce_new and (new_unresolved or extra_pending_occurrences or extra_scoped_occurrences)) else 0)
