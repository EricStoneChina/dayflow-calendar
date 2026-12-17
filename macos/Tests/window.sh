#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
src=dist-mac/Dayflow.app/Contents
test -f "$src/Resources/Web/index.html" || { echo 'Run npm run build:mac -- --app-only first'; exit 1; }
out="$(mktemp -d "${TMPDIR:-/tmp}/dayflow-window.XXXXXXXX")"
trap 'rm -rf "$out"' EXIT
contents="$out/Fixture.native/Contents"
mkdir -p "$contents/MacOS" .build
cp -RX "$src/Resources" "$contents/"
cp Info.plist "$contents/Info.plist"
plutil -replace CFBundleIdentifier -string com.dayflow.local-window-test "$contents/Info.plist"
plutil -remove CFBundleURLTypes "$contents/Info.plist"
swiftc -O -swift-version 6 -target arm64-apple-macosx13.0 -module-cache-path "$PWD/.build/swift-cache" \
  Sources/DayflowSchemeHandler.swift Sources/DayflowWindow.swift Tests/WindowHarness.swift -o "$contents/MacOS/Dayflow"
codesign --force --sign - --timestamp=none "$out/Fixture.native"
mv "$out/Fixture.native" "$out/Fixture.app"
"$out/Fixture.app/Contents/MacOS/Dayflow"
