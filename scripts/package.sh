#!/usr/bin/env bash
# npm run package 保留原商店 ZIP 路径。--all 生成三个按目标命名的包。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/dist"
python3 -I - "$ROOT" "$@" <<'PY'
import json, shutil, sys, zipfile
from pathlib import Path

root = Path(sys.argv[1])
mode = sys.argv[2] if len(sys.argv) > 2 else ''
if len(sys.argv) > 3 or mode not in ('', '--files', '--all', '--chrome', '--edge', '--firefox'):
    sys.exit('用法：package.sh [--files|--all|--chrome|--edge|--firefox]')
include = ['manifest.json', 'background.js', 'offscreen.html', 'offscreen.js', 'LICENSE',
           '_locales', 'adapters', 'content', 'lib', 'ui', 'icons']
if mode == '--files':
    print(*include, sep='\n')
    sys.exit()

base = json.loads((root / 'manifest.json').read_text(encoding='utf-8'))
base.pop('key', None)
files = {}
for name in include:
    path = root / name
    for f in ([path] if path.is_file() else sorted(path.rglob('*'), key=str)):
        if f.is_file():
            files[f.relative_to(root).as_posix()] = f

def build(suffix='', overlay=None):
    out = root / 'dist' / f"manuscript-tracker-{base['version']}{suffix}.zip"
    manifest, entries = base.copy(), files.copy()
    if overlay:
        for key in overlay['remove']:
            manifest.pop(key)
        manifest.update(overlay['manifest'])
        manifest['permissions'] = [p for p in base['permissions'] if p not in overlay['removePermissions']]
        for name in overlay['exclude']:
            del entries[name]
        entries.update({name: root / src for name, src in overlay['files'].items()})
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, source in entries.items():
            if name == 'manifest.json':
                data = json.dumps(manifest, ensure_ascii=False, indent=2) + '\n'
                z.writestr(zipfile.ZipInfo.from_file(source, name), data, compress_type=zipfile.ZIP_DEFLATED)
            else:
                z.write(source, name)
    print(out)
    return out

if mode == '--all':
    chrome = build('-chrome')
    edge = chrome.with_name(chrome.name.replace('-chrome.zip', '-edge.zip'))
    shutil.copyfile(chrome, edge)
    print(edge)
elif mode != '--firefox':
    build(mode.removeprefix('-'))
if mode in ('--all', '--firefox'):
    build('-firefox', json.loads((root / 'scripts/firefox/overlay.json').read_text(encoding='utf-8')))
PY
