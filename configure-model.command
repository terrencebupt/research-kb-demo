#!/bin/zsh -f
set -eu
cd "${0:A:h}"
umask 077
setopt NO_CLOBBER
file=.env.research.local
if [[ -e "$file" || -L "$file" ]]; then
  print '已有 .env.research.local，未覆盖。请在本机编辑该文件，再在网页中刷新配置。'
  exit 1
fi
print '仅为本项目配置 DeepSeek。密钥保存在本机 .env.research.local，输入时不显示。'
read -rs 'token?DeepSeek API Key（留空取消）> '
print
[[ -n "$token" ]] || exit 0
if [[ "$token" == *[^A-Za-z0-9._-]* ]]; then
  print '密钥格式异常，未保存。'
  exit 1
fi
printf 'RESEARCH_API_BASE_URL=https://api.deepseek.com\nDEEPSEEK_API_KEY=%s\n' "$token" > "$file"
unset token
print '已保存。进入科研问答页，点击「本地」→「刷新配置」→「模型问答」→「用模型重答上一题」。'
print '本次仅保存配置，发送问题后才会调用模型。'
