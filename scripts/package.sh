#!/usr/bin/env bash
# npm run package 生成商店 ZIP 包，详见 deploy/README.md。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/manifest.json').version")"
OUT="$ROOT/dist/manuscript-tracker-$VERSION.zip"
mkdir -p "$ROOT/dist"
python3 -I - "$ROOT" "$OUT" "${1:-}" <<'PY'
import json, os, sys, zipfile
root, out, mode = sys.argv[1:]
include = ['manifest.json', 'background.js', 'offscreen.html', 'offscreen.js', 'LICENSE', 'README.md',
           '_locales', 'adapters', 'content', 'lib', 'ui', 'icons']
if mode == '--files':
    print(*include, sep='\n')
    sys.exit()
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for name in include:
        path = os.path.join(root, name)
        files = [path] if os.path.isfile(path) else [os.path.join(d, f) for d, _, fs in os.walk(path) for f in fs]
        for f in sorted(files):
            rel = os.path.relpath(f, root)
            if rel == 'manifest.json':
                with open(f, encoding='utf-8') as fh:
                    manifest = json.load(fh)
                manifest.pop('key', None)
                z.writestr(rel, json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
            else:
                z.write(f, rel)
print(out)
PY
