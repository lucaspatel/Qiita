#!/usr/bin/env bash
# The dev server over https on every interface, for testing from a phone on the LAN.
# Plain http on a LAN address is not a secure context, and there WebKit (Safari, and
# every iOS browser) runs WebAssembly without its JIT: the Pyodide analyses refuse to
# start (see insecureContextProblem in src/lib/pyodide/pyodide.svelte.ts).
#
# The certificate covers localhost, 127.0.0.1 and this machine's LAN address (LAN_IP
# overrides it). With mkcert installed it is signed by mkcert's local CA: install
# `$(mkcert -CAROOT)/rootCA.pem` on the phone and turn on full trust for it
# (Settings > General > About > Certificate Trust Settings). Without mkcert it is
# self-signed, and the phone asks to accept it on first visit.
#
#   QIITA_BASE=http://127.0.0.1:8180 npm run dev:https -- --port 5182
set -euo pipefail
cd "$(dirname "$0")/.."

ip="${LAN_IP:-$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')}"
if [[ -z "$ip" ]]; then
  echo "dev-https: could not find this machine's LAN address; set LAN_IP" >&2
  exit 1
fi

dir=.tls
mkdir -p "$dir"
# Re-issued when the LAN address changes, so the certificate always names it.
if [[ ! -f "$dir/cert.pem" || "$(cat "$dir/ip" 2>/dev/null)" != "$ip" ]]; then
  if command -v mkcert >/dev/null; then
    mkcert -cert-file "$dir/cert.pem" -key-file "$dir/key.pem" localhost 127.0.0.1 "$ip"
  else
    openssl req -x509 -newkey rsa:2048 -nodes -days 30 -subj "/CN=qiita-web dev" \
      -keyout "$dir/key.pem" -out "$dir/cert.pem" \
      -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:$ip" 2>/dev/null
  fi
  echo "$ip" >"$dir/ip"
fi

echo "dev-https: https://$ip:<port> from the LAN"
QIITA_DEV_TLS="$dir" exec npx vite dev --host 0.0.0.0 "$@"
