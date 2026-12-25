#!/usr/bin/env bash
# ADVISOR_WEBROOT can point at the exact customer-only artifact under test.
set -euo pipefail
cd "$(dirname "$0")"
case "${1:-}" in
  queries)
    node automotive/compile.mjs --check
    export PLAYWRIGHT_CORE="$(python3 -c 'from pathlib import Path; import playwright; print(Path(playwright.__file__).parent / "driver/package")')"
    ADVISOR_WEBROOT="${ADVISOR_WEBROOT:-..}" node automotive/verify.mjs "${RUNNER_TEMP:-/tmp}/automotive-results.json"
    node --test check-vehicle-registry.mjs check-published-ai.mjs check-guide-claims.mjs check-cabin-exhaust.mjs
    python3 check-advisor.py
    python3 check-regression-pairs.py
    python3 check-advisor-language.py ;;
  chromium|webkit)
    python3 check-advisor-shop.py --engine "$1"
    python3 check-advisor-suggestions.py "$1"
    python3 check-stk.py "$1"
    python3 check-tyre-dialog.py --engine "$1"
    python3 check-audit-followup.py "$1"
    python3 check-help-offline.py "$1" ;;
  *) echo 'Usage: check-advisor-release.sh {queries|chromium|webkit}' >&2; exit 2 ;;
esac
