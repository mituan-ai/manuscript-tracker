#!/usr/bin/env bash
# 开发用：把扩展复制到 Windows 目录，供 Edge / Chrome「加载解压缩的扩展」测试（WSL 下运行）。用户从扩展商店安装。
# 用法：npm run deploy            → 复制到 %USERPROFILE%\Extensions\submission-tracker
#       npm run deploy -- <目录>  → 复制到指定目录
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
if [ $# -ge 1 ]; then
  DEST="$1"
else
  WINHOME="$(wslpath "$(cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')")"
  DEST="$WINHOME/Extensions/submission-tracker"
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
echo "开发用。首次：edge://extensions → 打开「开发人员模式」→「加载解压缩的扩展」→ 选择上面的目录"
echo "之后更新：再运行一次本命令，然后在 edge://extensions 里点这个扩展的「重新加载」"
