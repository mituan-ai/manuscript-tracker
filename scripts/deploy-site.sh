#!/usr/bin/env bash
# npm run deploy:site 构建并发布官网，详见 deploy/README.md。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOST="${SITE_HOST:-dmit}"
DIR="${SITE_DIR:-/var/www/manuscript-tracker}"
bash "$ROOT/scripts/build-site.sh"
tar czf - -C "$ROOT/dist/site" . | ssh "$HOST" "set -e
  rm -rf '$DIR.new' && mkdir -p '$DIR.new' && tar xzf - -C '$DIR.new'
  chmod -R a+rX '$DIR.new'
  rm -rf '$DIR.old'
  if [ -d '$DIR' ]; then mv '$DIR' '$DIR.old'; fi
  if ! mv '$DIR.new' '$DIR'; then
    if [ -d '$DIR.old' ]; then mv '$DIR.old' '$DIR'; fi
    exit 1
  fi
  rm -rf '$DIR.old'"
echo "已发布到 $HOST:$DIR"
