#!/bin/sh
# Starts the Windows app on Linux through Wine. Keep this file next to PITWALL.exe and the data folder.
set -e
cd "$(dirname "$(readlink -f "$0")")"
if ! command -v wine >/dev/null 2>&1; then
  echo "Wine is not installed. On Ubuntu or Debian: sudo apt install wine wine64" >&2
  exit 1
fi
if [ ! -f PITWALL.exe ] || [ ! -d data ]; then
  echo "Put this file next to PITWALL.exe and the data folder." >&2
  exit 1
fi
export WINEPREFIX="${WINEPREFIX:-${XDG_DATA_HOME:-$HOME/.local/share}/pitwall-wine}"
export WINEDLLOVERRIDES="${WINEDLLOVERRIDES:-mscoree,mshtml=}"
export WINEDEBUG="${WINEDEBUG:--all}"
mkdir -p "$WINEPREFIX"
exec wine PITWALL.exe "$@"
