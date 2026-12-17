#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
src=dist-mac/Dayflow.app/Contents
test -f "$src/Resources/Web/index.html" || { echo 'Build the Mac app first'; exit 1; }
out="$(mktemp -d "${TMPDIR:-/tmp}/dayflow-native.XXXXXXXX")"
out="$(cd "$out" && pwd -P)"
trap 'rm -rf "$out"' EXIT
export CODEX_HOME="$out/test-profile"
export DAYFLOW_MCP_DIRECTORY="$out/test-exchange"
mkdir -m 700 "$CODEX_HOME"
contents="$out/Fixture.native/Contents"
mkdir -p "$contents/MacOS" .build
cp -RX "$src/Resources" "$contents/"
cp Info.plist "$contents/Info.plist"
plutil -replace CFBundleIdentifier -string com.dayflow.native-connect-test "$contents/Info.plist"
plutil -remove CFBundleURLTypes "$contents/Info.plist"
swiftc -swift-version 6 -target arm64-apple-macosx13.0 -module-cache-path "$PWD/.build/swift-cache" \
  Sources/{DayflowSchemeHandler,DayflowWebViewController,DayflowWindow,NotificationManager,CalendarExchange,GPTPlanner,PlannerKey,MCPRegistration}.swift \
  Tests/NativeConnectionHarness.swift -o "$contents/MacOS/Dayflow"
codesign --force --sign - --timestamp=none "$out/Fixture.native"
mv "$out/Fixture.native" "$out/Fixture.app"
"$out/Fixture.app/Contents/MacOS/Dayflow"
