#!/bin/zsh -f
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v npm >/dev/null || [[ ! -d node_modules ]]; then
  print '请使用 Node.js 24 并在仓库根目录运行 npm ci。也可直接打开 research-dist/index.html 离线演示。'
  exit 1
fi
port=${RESEARCH_PORT:-5188}
url="http://127.0.0.1:$port"
if curl -fsS --max-time 2 "$url/api/status" 2>/dev/null | grep -q '"enabled":.*"model":.*"hostname":'; then
  print '科研服务已运行。'
  open "$url"
  exit 0
fi
npm run build:research
print '请保留此终端窗口，按 Ctrl+C 停止科研服务。'
exec node research/server.mjs --open
