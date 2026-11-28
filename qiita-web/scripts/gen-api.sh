#!/usr/bin/env bash
# Regenerate src/lib/api/schema.d.ts (or the path given) from the control plane in this checkout.
# The spec comes from the FastAPI app itself (no running server), so the types
# match the backend on this branch, not whatever a deployment happens to run.
# A field with a server default stays optional, so a request may leave it out.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
spec="$(mktemp -t qiita-openapi.XXXXXX)"
trap 'rm -f "$spec"' EXIT
uv run --quiet --project "$here/../qiita-control-plane" python -c \
  'import json; from qiita_control_plane.main import app; print(json.dumps(app.openapi()))' >"$spec"
out="${1:-$here/src/lib/api/schema.d.ts}"
mkdir -p "$(dirname "$out")"
npx openapi-typescript "$spec" --default-non-nullable false -o "$out"
