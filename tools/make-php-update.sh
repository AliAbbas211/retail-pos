#!/usr/bin/env bash
# Builds ONE update zip for the Hostinger PHP backend.
#   tools/make-php-update.sh pos-update.zip src/Http/App.php src/Domain/Products/ProductService.php migrations/007_x.sql
# Paths are relative to apps/api-php. On the server:  unzip -o pos-update.zip && php bin/apply-update.php
set -euo pipefail
out="$(realpath -m "$1")"; shift
[ "$#" -gt 0 ] || { echo "list the files to include"; exit 1; }
here="$(cd "$(dirname "$0")/../apps/api-php" && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
for f in "$@"; do
  [ -f "$here/$f" ] || { echo "missing: $f"; exit 1; }
  mkdir -p "$tmp/update/$(dirname "$f")"; cp "$here/$f" "$tmp/update/$f"
done
mkdir -p "$tmp/bin"; cp "$here/bin/apply-update.php" "$here/bin/UpdateApplier.php" "$tmp/bin/"
rm -f "$out"; (cd "$tmp" && zip -qr "$out" .)
echo "built $out"; unzip -l "$out" | tail -n +4 | head -n -2
