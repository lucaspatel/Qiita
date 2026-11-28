#!/usr/bin/env bash
# Fail when src/lib/api/schema.d.ts no longer matches the control plane in this checkout,
# so a backend change can't leave the client's types (and the test fakes typed by them) stale.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
fresh="$(mktemp -t qiita-schema.XXXXXX).d.ts"
trap 'rm -f "$fresh"' EXIT
bash "$here/scripts/gen-api.sh" "$fresh" >/dev/null 2>&1
if ! diff -q "$here/src/lib/api/schema.d.ts" "$fresh" >/dev/null; then
  diff -u "$here/src/lib/api/schema.d.ts" "$fresh" | head -40
  echo "src/lib/api/schema.d.ts is stale: run \`npm run gen:api\` and fix what no longer type-checks." >&2
  exit 1
fi
echo "API types match the control plane."
