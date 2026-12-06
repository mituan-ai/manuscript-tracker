#!/usr/bin/env bash
# 端到端测试用浏览器（WSL）：Playwright 下载的 Chrome for Testing，加载本仓库的扩展，开 CDP 端口给 scripts/e2e/run.mjs 操作。
# 品牌版 Chrome / Edge 已不支持 --load-extension，所以用 Chrome for Testing。窗口经 WSLg 显示在 Windows 桌面上。
# 测试目录 ~/.cache/mituan-e2e/profile 独立于日常浏览器：第一次要在这个窗口里手动登录各投稿网站，之后一直保留。
#
# 用法：npm run e2e:browser            启动（已在运行就什么都不做）
#       npm run e2e:browser -- stop    关闭
# 改完代码后用 npm run e2e:reload 重新加载扩展（单纯重启浏览器会沿用缓存的 service worker 脚本）。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PORT="${MITUAN_E2E_PORT:-9333}"
PROFILE="$HOME/.cache/mituan-e2e/profile"
MATCH="--user-data-dir=$PROFILE"
up() { curl -s --noproxy '*' -m 2 "http://127.0.0.1:$PORT/json/version" > /dev/null; }

if [ "${1:-}" = stop ]; then
  pkill -f -- "chrome-linux64/chrome $MATCH" || true
  exit 0
fi
if up; then
  echo "测试浏览器已在运行（CDP 127.0.0.1:$PORT）"
  exit 0
fi

# 最新的 Chrome for Testing；没有就先装：npx playwright install chromium
CHROME="$(ls -d "$HOME"/.cache/ms-playwright/chromium-*/chrome-linux64/chrome 2> /dev/null | sort -V | tail -1 || true)"
[ -x "$CHROME" ] || { echo "没有找到 Chrome for Testing，先运行：npx playwright install chromium" >&2; exit 1; }

# 和系统一样走代理（WSL 里是 https_proxy）；没有代理就直连
PROXY="${https_proxy:-${HTTPS_PROXY:-}}"
mkdir -p "$PROFILE"
nohup "$CHROME" "$MATCH" --remote-debugging-port="$PORT" \
  ${PROXY:+--proxy-server="$PROXY" --proxy-bypass-list="<local>;127.*;localhost"} \
  --load-extension="$ROOT" --disable-extensions-except="$ROOT" \
  --no-first-run --no-default-browser-check \
  "chrome-extension://dohmncmimffpejlgnfellofohdnngppm/ui/options.html#accounts" > "$HOME/.cache/mituan-e2e/browser.log" 2>&1 &
for _ in $(seq 1 40); do up && { echo "测试浏览器已启动：$("$CHROME" --version)，CDP 127.0.0.1:$PORT"; exit 0; }; sleep 0.5; done
echo "测试浏览器没有启动，见 ~/.cache/mituan-e2e/browser.log" >&2
exit 1
