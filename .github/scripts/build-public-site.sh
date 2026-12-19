#!/usr/bin/env bash
set -euo pipefail

source_dir="${1:-jasservis.cz}"
output_dir="${2:-.pages-dist}"

# Reject stale generated search data before copying any customer artifact.
# This check is read-only and uses the same generator as the reviewed catalogues.
node "$source_dir/_warnings/compile-topic-search.mjs" --check

rm -rf "$output_dir"
mkdir -p "$output_dir"

# The repository can contain authoring data, but a deployable artifact must contain
# only customer-facing files. Keep this allow/copy boundary in both preview and
# production workflows.
tar \
  --exclude='./_warnings' \
  --exclude='./_media' \
  --exclude='*.zip' \
  --exclude='*/kontrolky-a-vystrazna-hlaseni/revize.html' \
  --exclude='*/kontrolky-a-vystrazna-hlaseni/revize-kapitol.html' \
  --exclude='*/kontrolky-a-vystrazna-hlaseni/druha-kontrola.html' \
  --exclude='*/kontrolky-a-vystrazna-hlaseni/zdroje.html' \
  --exclude='*/kontrolky-a-vystrazna-hlaseni/evidence.json' \
  -C "$source_dir" -cf - . | tar -C "$output_dir" -xf -

forbidden="$output_dir/_warnings
$output_dir/_media
$output_dir/kontrolky-a-vystrazna-hlaseni/revize.html
$output_dir/kontrolky-a-vystrazna-hlaseni/zdroje.html
$output_dir/en/kontrolky-a-vystrazna-hlaseni/revize.html
$output_dir/en/kontrolky-a-vystrazna-hlaseni/zdroje.html
$output_dir/de/kontrolky-a-vystrazna-hlaseni/revize.html
$output_dir/de/kontrolky-a-vystrazna-hlaseni/zdroje.html
$output_dir/uk/kontrolky-a-vystrazna-hlaseni/revize.html
$output_dir/uk/kontrolky-a-vystrazna-hlaseni/revize-kapitol.html
$output_dir/uk/kontrolky-a-vystrazna-hlaseni/druha-kontrola.html
$output_dir/uk/kontrolky-a-vystrazna-hlaseni/zdroje.html
$output_dir/uk/kontrolky-a-vystrazna-hlaseni/evidence.json
$output_dir/vi/kontrolky-a-vystrazna-hlaseni/revize.html
$output_dir/vi/kontrolky-a-vystrazna-hlaseni/revize-kapitol.html
$output_dir/vi/kontrolky-a-vystrazna-hlaseni/druha-kontrola.html
$output_dir/vi/kontrolky-a-vystrazna-hlaseni/zdroje.html
$output_dir/vi/kontrolky-a-vystrazna-hlaseni/evidence.json
$output_dir/kontrolky-a-vystrazna-hlaseni/revize-kapitol.html
$output_dir/en/kontrolky-a-vystrazna-hlaseni/druha-kontrola.html
$output_dir/de/kontrolky-a-vystrazna-hlaseni/evidence.json"

while IFS= read -r path; do
  if [[ -e "$path" ]]; then
    echo "Forbidden internal path in public artifact: $path" >&2
    exit 1
  fi
done <<< "$forbidden"

if find "$output_dir" -type f -iname '*.zip' -print -quit | grep -q .; then
  echo 'ZIP archive found in public artifact.' >&2
  exit 1
fi

if find "$output_dir" -type f \( -name '*review*.json' -o -name '*review*.csv' -o -name '*inventory*.csv' -o -name 'catalog.json' \) -print -quit | grep -q .; then
  echo 'Internal catalogue, review or inventory material found in public artifact.' >&2
  exit 1
fi

test -f "$output_dir/kontrolky-a-vystrazna-hlaseni/index.html"
test -f "$output_dir/wp-content/themes/theme53985/js/warning-lights.js"

# Reject known restricted technical references before any artifact upload.
# Existing pending NHTSA references remain under review; new unclassified
# file-URL pairs must be reviewed before a customer artifact can be uploaded.
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
python3 "$script_dir/audit-public-technical-links.py" "$output_dir" --enforce --enforce-new

# Scan the parallel legacy article tree too; it is not part of the customer artifact.
# Fail on known restricted links, new unclassified references and unsafe artifacts.
legacy_dir="$script_dir/../../rady-pro-ridice"
if [[ -d "$legacy_dir" ]]; then
  python3 "$script_dir/audit-public-technical-links.py" "$legacy_dir" --enforce --enforce-new --legacy-articles
fi
