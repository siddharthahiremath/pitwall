#!/bin/bash
# Packs dist/Pitwall.app into dist/Pitwall.dmg with a drag-to-Applications window.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/dist/Pitwall.app"
[ -d "$APP" ] || { echo "Run ./macos/build_app.sh first." >&2; exit 1; }

WORK="$(mktemp -d "${TMPDIR:-/tmp}/pitwall-dmg.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

swiftc -o "$WORK/draw" "$ROOT/macos/dmg/background.swift"
"$WORK/draw" "$WORK/bg.png" 1
"$WORK/draw" "$WORK/bg@2x.png" 2
tiffutil -cathidpicheck "$WORK/bg.png" "$WORK/bg@2x.png" -out "$WORK/bg.tiff" 2>/dev/null

cat > "$WORK/settings.py" <<EOF
files = ["$APP"]
symlinks = {"Applications": "/Applications"}
icon = "$ROOT/macos/AppIcon.icns"
background = "$WORK/bg.tiff"
window_rect = ((300, 300), (600, 428))
icon_locations = {"Pitwall.app": (150, 195), "Applications": (450, 195)}
icon_size = 112
text_size = 13
format = "UDZO"
EOF
python3 -m venv "$WORK/venv"
"$WORK/venv/bin/pip" install --quiet --disable-pip-version-check dmgbuild
"$WORK/venv/bin/dmgbuild" -s "$WORK/settings.py" Pitwall "$WORK/Pitwall.dmg" >/dev/null
mv -f "$WORK/Pitwall.dmg" "$ROOT/dist/Pitwall.dmg"
echo "Built $ROOT/dist/Pitwall.dmg"
