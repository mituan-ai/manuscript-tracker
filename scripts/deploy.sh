#!/usr/bin/env bash
# 开发用：在 WSL 同步开发版，随后在专用 Windows Chrome 里用 ext-page.mjs 重载。
# 用法：npm run deploy            → 复制到 %USERPROFILE%\Extensions\mituan-dev
#       npm run deploy -- <目录>  → 复制到指定目录
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
if [ $# -ge 1 ]; then
  DEST="$1"
else
  WINHOME="$(wslpath "$(cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')")"
  DEST="$WINHOME/Extensions/mituan-dev"
fi
mkdir -p "$DEST"
DEST="$(realpath "$DEST")"
# 只同步运行文件。只在本扩展自己的目录中删除已淘汰的文件。
if [ -n "$(ls -A "$DEST")" ]; then
  node - "$SRC" "$DEST" <<'JS'
const fs = require('node:fs');
const [src, dest] = process.argv.slice(2).map((p) => fs.realpathSync(p));
const key = (dir) => JSON.parse(fs.readFileSync(dir + '/manifest.json', 'utf8')).key;
if (dest === src || fs.existsSync(dest + '/.git') || !fs.existsSync(dest + '/manifest.json') || key(dest) !== key(src)) {
  console.error('目标不是本扩展的开发副本，请指定空目录。');
  process.exit(1);
}
JS
fi
cd "$SRC"
files="$(bash scripts/package.sh --files)"
mapfile -t files <<< "$files"
rsync -a --delete -- "${files[@]}" "$DEST/"
echo "已复制到：$(wslpath -w "$DEST" 2>/dev/null || echo "$DEST")"
if [ "$#" -eq 0 ]; then
  echo '在专用 Chrome（127.0.0.1:9222）重载开发版，请运行 npm run e2e:reload，或用 ext-page.mjs 执行以下命令'
  cat <<'CMD'
node "$HOME/.orca/bots/bot/skills/agent-chrome/ext-page.mjs" 'new Promise(r => chrome.developerPrivate.reload("dohmncmimffpejlgnfellofohdnngppm", {failQuietly:false}, () => r(chrome.runtime.lastError?.message || "reloaded")))'
CMD
else
  echo '专用 Chrome 只加载 Extensions\mituan-dev。若复制到该目录，请运行 npm run e2e:reload 重载开发版。'
fi
