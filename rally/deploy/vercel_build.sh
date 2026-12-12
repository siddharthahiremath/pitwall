#!/usr/bin/env bash
# Vercel's build step for the rally project (root directory rally/web, set in rally/web/vercel.json):
# builds the site into rally/web/dist. Server URLs default to Eric's server; set RALLY_API / PITWALL_API
# as Vercel environment variables to point it somewhere else.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
export RALLY_API="${RALLY_API:-https://pyzhost.tailca0a48.ts.net:8443}"
export PITWALL_API="${PITWALL_API:-https://pyzhost.tailca0a48.ts.net}"
tmp="$(mktemp -d)/site"
bash "$HERE/build_site.sh" "$tmp"
rm -rf "$HERE/../web/dist"
cp -r "$tmp" "$HERE/../web/dist"
rm -f "$HERE/../web/dist/vercel.json"
echo "rally site ready in rally/web/dist"
