#!/usr/bin/env bash
# npm run e2e:browser 只检查或启动小谜团专用 Windows Chrome，保留已有会话。
set -euo pipefail
if [ "$#" -ne 0 ]; then
  echo '专用 Chrome 由用户和多个任务共用，本命令不接受参数，也不会关闭浏览器。' >&2
  exit 2
fi

endpoint=http://127.0.0.1:9222
chrome_ready() {
  curl -fs --noproxy '*' -m 2 "$endpoint/json/version" | grep -qE '"Browser":[[:space:]]*"Chrome/'
}

if ! chrome_ready; then
  cd /mnt/c/Users/91794
  powershell.exe -NoProfile -Command "Start-Process -FilePath 'C:\Program Files\Google\Chrome\Application\chrome.exe' -ArgumentList '--user-data-dir=C:\Users\91794\AgentChrome\Data','--remote-debugging-port=9222','--no-first-run','--no-default-browser-check'"
  for _ in {1..40}; do
    chrome_ready && break
    sleep 0.5
  done
  chrome_ready || { echo "专用 Chrome 未就绪（$endpoint）" >&2; exit 1; }
fi
echo "专用 Chrome 已就绪（$endpoint）" >&2
