#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .build
tmp="$(mktemp -d "${TMPDIR:-/tmp}/dayflow-registration.XXXXXXXX")"
trap 'rm -rf "$tmp"' EXIT
export CODEX_HOME="$tmp/test-profile"
export DAYFLOW_MCP_DIRECTORY="$tmp/test-exchange"
mkdir -m 700 "$CODEX_HOME"
cli="$(command -v codex || true)"
if [[ -z "$cli" ]]; then
  cli="/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
fi
[[ -x "$cli" ]] || { echo 'This isolated integration test requires the Codex CLI.' >&2; exit 1; }
swiftc -swift-version 6 -target arm64-apple-macosx13.0 -module-cache-path "$PWD/.build/swift-cache" \
  Sources/CalendarExchange.swift Sources/MCPRegistration.swift Tests/MCPRegistrationHarness.swift -o "$tmp/check"
"$tmp/check" "$cli" "$(command -v node)" "$PWD/../scripts/dayflow-mcp.mjs"
