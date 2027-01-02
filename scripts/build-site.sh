#!/usr/bin/env bash
# 生成官网静态文件到 dist/site/：页面、扩展的基础样式和 logo。扩展只从浏览器的扩展商店安装，网站不提供 zip 下载。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/manifest.json').version")"
# 三个商店都使用固定地址。Firefox 与扩展共用同一条目。
EDGE_URL="https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd"
CHROME_URL="https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo"
FIREFOX_URL="$(cd "$ROOT" && node --input-type=module -e "import { STORE_REVIEW } from './scripts/firefox/distribution.js'; console.log(STORE_REVIEW.amo)")"
# 标题用的中文衬线字体是按页面上的字截取的子集，标题里出现新字时提醒重新生成
python3 -I "$ROOT/scripts/make-font-sc.py" --check
OUT="$ROOT/dist/site"
rm -rf "$OUT"
mkdir -p "$OUT"
# site/img 中共用的图标链接到 ui，发布目录必须能独立部署。
cp -rL "$ROOT/site/." "$OUT/"
rm "$OUT/font/chars.txt" # 只给 make-font-sc.py --check 用，不发布
cp "$ROOT/ui/style.css" "$OUT/base.css"
# 官网页面在共用的主题脚本之后、首屏绘制之前选择语言网址。扩展仍只加载 ui/theme.js。
cat "$ROOT/ui/theme.js" "$ROOT/site/page.js" > "$OUT/theme.js"
rm "$OUT/page.js"

# base.css 里的 @font-face 用相对路径 fonts/，字体放在站点根目录的 fonts/ 下
cp -r "$ROOT/ui/fonts" "$OUT/fonts"
cp "$ROOT/ui/logo.svg" "$OUT/logo.svg"
cp "$ROOT/icons/128.png" "$OUT/icon-128.png"
sed -i -e "s|__VERSION__|$VERSION|g" -e "s|__EDGE_URL__|$EDGE_URL|g" -e "s|__CHROME_URL__|$CHROME_URL|g" -e "s|__FIREFOX_URL__|$FIREFOX_URL|g" "$OUT/index.html"
# 同一份正文生成原网址和 /zh/，同时输出两种语言的 sitemap。
node "$ROOT/scripts/site-pages.mjs"
echo "官网已生成：$OUT（扩展 v$VERSION）"
