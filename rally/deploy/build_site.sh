#!/usr/bin/env bash
# Build the rally site (its own Vercel project) into a folder, ready for `vercel deploy`.
#   RALLY_API=https://… PITWALL_API=https://… rally/deploy/build_site.sh [out_dir]   (default /tmp/pitwall-rally-site)
# It is rally/web plus the few shared files it borrows from the Grand Prix site (styles, UI components),
# and a config.js that says where the rally server and the Grand Prix server (accounts) are.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${1:-/tmp/pitwall-rally-site}"
: "${RALLY_API:?set RALLY_API, the rally server's public URL}"
: "${PITWALL_API:?set PITWALL_API, the Grand Prix server's public URL (accounts)}"
PITWALL_SITE="${PITWALL_SITE:-https://pitwalls.vercel.app}"
keep=""; [ -d "$OUT/.vercel" ] && keep="$(mktemp -d)" && cp -r "$OUT/.vercel" "$keep/"
rm -rf "$OUT"; mkdir -p "$OUT/css" "$OUT/js/ui"
cp -r "$ROOT/rally/web/." "$OUT/"; rm -rf "$OUT/dist"
cp "$ROOT/static/css/tokens.css" "$ROOT/static/css/components.css" "$ROOT/static/css/app.css" "$OUT/css/"
cp "$ROOT/static/js/fmt.js" "$OUT/js/"
cp "$ROOT/static/js/ui/components.js" "$OUT/js/ui/"
cp "$ROOT/examples/rally_driver.py" "$ROOT/examples/rally_technician.py" "$OUT/"
cat > "$OUT/config.js" <<CFG
window.RALLY_API = "$RALLY_API";
window.PITWALL_API = "$PITWALL_API";
window.PITWALL_SITE = "$PITWALL_SITE";
CFG
sed -i.bak '/"buildCommand"\|"outputDirectory"/d' "$OUT/vercel.json" && rm -f "$OUT/vercel.json.bak"
[ -n "$keep" ] && cp -r "$keep/.vercel" "$OUT/" && rm -rf "$keep"
echo "rally site built in $OUT"
