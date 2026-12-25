#!/usr/bin/env bash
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
echo '同步到 mituan-dev 后，运行 npm run e2e:reload 在专用 Chrome 里重载。'
