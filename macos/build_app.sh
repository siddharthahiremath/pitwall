#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
APP="$DIST/Pitwall.app"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Build Pitwall.app on macOS." >&2
  exit 1
fi
if [ -e "$APP" ] && [ "$(defaults read "$APP/Contents/Info.plist" CFBundleIdentifier 2>/dev/null)" != "com.pitwall.desktop" ]; then
  echo "Refusing to overwrite $APP: it isn't a Pitwall build." >&2
  exit 1
fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/pitwall-app-build.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

CONTENTS="$WORK/Pitwall.app/Contents"
mkdir -p "$CONTENTS/MacOS" "$CONTENTS/Resources"
cp "$ROOT/macos/Info.plist" "$CONTENTS/Info.plist"
cp "$ROOT/macos/AppIcon.icns" "$CONTENTS/Resources/AppIcon.icns"
cp -R "$ROOT/macos/graphics" "$CONTENTS/Resources/graphics"
for arch in arm64 x86_64; do
  swiftc -parse-as-library -O -target "$arch-apple-macosx13.0" -o "$WORK/$arch" "$ROOT"/macos/*.swift &
done
wait %1
wait %2
lipo -create "$WORK/arm64" "$WORK/x86_64" -output "$CONTENTS/MacOS/Pitwall"
codesign --force --sign - --timestamp=none "$WORK/Pitwall.app"
codesign --verify --strict "$WORK/Pitwall.app"

# Replace the last build only once this one has succeeded.
mkdir -p "$DIST"
rm -rf "$APP"
ditto "$WORK/Pitwall.app" "$APP"
echo "Built $APP"
if pgrep -qf "$APP/Contents/MacOS/Pitwall"; then
  echo "Pitwall is running. Quit and reopen it to use this build."
fi
