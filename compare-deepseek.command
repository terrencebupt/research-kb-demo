#!/bin/zsh -f
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ ! -e .env.research.local && -z "${DEEPSEEK_API_KEY:-}" && -z "${RESEARCH_API_KEY:-}" ]]; then
  ./configure-model.command
  [[ -e .env.research.local ]] || exit 0
fi
print '将向 DeepSeek 发送 20 道公开样例与论文证据，原方案和候选方案各一次，最多 40 次请求，会消耗 API 额度。'
read -r 'ok?输入 y 开始评测，其他输入退出 > '
[[ "$ok" == [Yy] ]] || exit 0
node research/compare.mjs
open artifacts/deepseek
