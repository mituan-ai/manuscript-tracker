#!/usr/bin/env bash
# 生成官网静态文件到 dist/site/：页面、扩展的基础样式和 logo。扩展只从浏览器的扩展商店安装，网站不提供 zip 下载。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/manifest.json').version")"
# 商店的扩展 ID。生成时会查询商店：还没上架的，页面上显示“审核中”，不放打不开的链接；上架后重新生成一次就换成安装按钮。
EDGE_ID="hkljgniplahnifceaoaehfkefbcilmpd"
CHROME_ID="cgegoafnapldoacegnnapjbhpfnmjijo"
probe() { curl -sL --max-time 20 -o /dev/null "$@" || { echo "查询扩展商店失败，检查网络后重试" >&2; return 1; }; }
EDGE_URL="" CHROME_URL=""
# Edge：已上架的扩展，这个接口返回 200 和详情；没上架的返回 404
EDGE_CODE="$(probe -w '%{http_code}' "https://microsoftedge.microsoft.com/addons/getproductdetailsbycrxid/$EDGE_ID")"
case "$EDGE_CODE" in
  200) EDGE_URL="https://microsoftedge.microsoft.com/addons/detail/$EDGE_ID" ;;
  404) ;;
  *) echo "Edge 商店状态未知（HTTP $EDGE_CODE），停止构建" >&2; exit 1 ;;
esac
CHROME_RESULT="$(probe -w '%{http_code} %{url_effective}' "https://chromewebstore.google.com/detail/$CHROME_ID")"
case "$CHROME_RESULT" in
  "200 https://chromewebstore.google.com/detail/empty-title/$CHROME_ID"*|"404 "*) ;;
  "200 https://chromewebstore.google.com/detail/"*"$CHROME_ID"*) CHROME_URL="https://chromewebstore.google.com/detail/$CHROME_ID" ;;
  *) echo "Chrome 商店状态未知，停止构建" >&2; exit 1 ;;
esac
FIREFOX_URL="$(cd "$ROOT" && node --input-type=module -e "import { publicStoreURL } from './scripts/firefox/amo.mjs'; console.log(await publicStoreURL())")"
echo "Firefox 附加组件：${FIREFOX_URL:-审核中}"
echo "Edge 加载项：${EDGE_URL:-审核中}"
echo "Chrome 应用商店：${CHROME_URL:-审核中}"
# 标题用的中文衬线字体是按页面上的字截取的子集，标题里出现新字时提醒重新生成
python3 -I "$ROOT/scripts/make-font-sc.py" --check
OUT="$ROOT/dist/site"
rm -rf "$OUT"
mkdir -p "$OUT"
cp -r "$ROOT/site/." "$OUT/"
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
