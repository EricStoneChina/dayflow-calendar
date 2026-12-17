#!/bin/zsh -f
# Optional launcher for a private ChatGPT connection. Run only in a trusted local terminal.
set -eu
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"
mcp="/Applications/Dayflow.app/Contents/Resources/dayflow-mcp.mjs"
if [[ ! -r "$mcp" && -r "${0:A:h}/dayflow-mcp.mjs" ]]; then mcp="${0:A:h}/dayflow-mcp.mjs"; fi
if [[ ! -r "$mcp" ]]; then
  echo '请先将新版 Dayflow.app 安装到“应用程序”，再打开它并开启“设置与数据 → ChatGPT 接入”。'
  exit 1
fi
if ! command -v node >/dev/null || ! command -v tunnel-client >/dev/null; then
  echo '本机需要 Node.js 和 OpenAI tunnel-client。安装说明见同目录的《安装与 GPT 接入》。'
  exit 1
fi
node_path="$(command -v node)"
echo '仅用于从 ChatGPT 对话访问 Dayflow。请先确认隧道只关联自己信任的工作区。'
echo '首次使用请输入 OpenAI 隧道 ID。已配置 dayflow-local 时直接回车。'
read -r tunnel
if [[ -n "$tunnel" && ! "$tunnel" =~ '^tunnel_[a-zA-Z0-9_-]+$' ]]; then
  echo '隧道 ID 应以 tunnel_ 开头。'
  exit 1
fi
if [[ -z "${CONTROL_PLANE_API_KEY:-}" ]]; then
  echo '请在当前终端输入有隧道运行权限的密钥。字符不会显示。'
  read -rs CONTROL_PLANE_API_KEY
  echo
  [[ -n "$CONTROL_PLANE_API_KEY" ]] || exit 1
  export CONTROL_PLANE_API_KEY
fi
if [[ -n "$tunnel" ]]; then
  tunnel-client init --sample sample_mcp_stdio_local --profile dayflow-local \
    --tunnel-id "$tunnel" --mcp-command "\"$node_path\" \"$mcp\""
fi
tunnel-client doctor --profile dayflow-local --explain
echo '连接期间请保留此窗口。按 Control-C 停止。'
exec tunnel-client run --profile dayflow-local
