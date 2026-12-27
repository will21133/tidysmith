#!/usr/bin/env bash
# Build the macOS disk image with hdiutil (no Finder scripting needed).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/src-tauri/target/release/bundle/macos/Tidysmith.app"
VERSION="$(node -p "require('$ROOT/package.json').version")"
ARCH="$(uname -m)"
OUT="$ROOT/src-tauri/target/release/bundle/dmg/Tidysmith_${VERSION}_${ARCH}.dmg"
[ -d "$APP" ] || { echo "Missing $APP. Run: npx tauri build --bundles app"; exit 1; }
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -R "$APP" "$STAGE/"
# Seal the whole app with an ad hoc signature. Without it macOS calls a downloaded app "damaged" and offers no way to open it.
SEALED="$STAGE/$(basename "$APP")"
codesign --force --sign - "$SEALED"
codesign --verify --deep --strict "$SEALED"
ln -s /Applications "$STAGE/Applications"
mkdir -p "$(dirname "$OUT")"
rm -f "$OUT"
hdiutil create -volname "Tidysmith" -srcfolder "$STAGE" -ov -format UDZO -quiet "$OUT"
echo "$OUT"
