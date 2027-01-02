#!/usr/bin/env python3
"""只监听本机，nginx 转发。每条反馈存盘，再建 GitHub Issue、推手机通知。"""
import base64, hashlib, html, json, logging, os, re, secrets, tempfile, threading, time, urllib.error, urllib.request
from concurrent.futures import Future, ThreadPoolExecutor, TimeoutError
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from triage import classify, headline, issue, public, PUBLIC_REPO

DATA = Path(os.environ.get('REPORT_DIR', '/var/lib/mt-report'))
NOTIFY_URL = os.environ.get('NOTIFY_URL', '')
GITHUB_TOKEN = os.environ.get('GITHUB_TOKEN', '')
GITHUB_REPO = os.environ.get('GITHUB_REPO', 'mituan-ai/manuscript-tracker-feedback')
MAX_BYTES = 1024 * 1024
REPLY_CHARS = 1000
RID = re.compile(r'[0-9]{8}-[a-f0-9]{6,24}')
FIELDS = ('schema version browser os uiLang at settings platforms connections schedule manuscripts logs pages '
          'note category platform email image focus siteUrl here from shown').split()
wake = threading.Event()
ISSUE_WAIT = 6
issue_waiters = {}


def save(path, obj):
    # 多个请求可能同时写同一份报告，各用各的临时文件
    fd, tmp = tempfile.mkstemp(dir=path.parent, suffix='.tmp')
    try:
        with os.fdopen(fd, 'w') as f:
            json.dump(obj, f, allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def read(path):
    return json.loads(path.read_text())


def github(path, data=None, method=None, repo=GITHUB_REPO, timeout=15):
    req = urllib.request.Request(f'https://api.github.com/repos/{repo}{path}', method=method,
                                 data=None if data is None else json.dumps(data).encode(),
                                 headers={'Authorization': 'Bearer ' + GITHUB_TOKEN, 'User-Agent': 'mt-report',
                                          'Accept': 'application/vnd.github+json'})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.loads(res.read() or b'{}')


def progress(p, r):
    # 用户看到的进度跟公开 Issue 走：打开 = 已收到，关闭 = 已处理，关闭时附上 mituan 最后一条评论。缓存 10 分钟
    cache = p.with_suffix('.state')
    old = {'state': 'received'}
    if cache.exists():
        saved = read(cache)  # 旧缓存只存了状态字符串
        old = saved if isinstance(saved, dict) else {'state': 'closed' if saved == 'closed' else 'received'}
    if not (r.get('_public') and GITHUB_TOKEN) or (cache.exists() and cache.stat().st_mtime > time.time() - 600):
        return old
    try:
        n = int(r['_public'])
        found = github(f'/issues/{n}', repo=PUBLIC_REPO, timeout=4)
        state = {'state': 'closed' if found['state'] == 'closed' else 'received'}
        if state['state'] == 'closed' and found.get('comments'):
            comments = github(f'/issues/{n}/comments?per_page=100&page={(found["comments"] - 1) // 100 + 1}',
                              repo=PUBLIC_REPO, timeout=4)
            mine = [c.get('body') or '' for c in comments if c.get('author_association') == 'OWNER']
            if mine and mine[-1].strip():
                state['reply'] = mine[-1].strip()[:REPLY_CHARS]
    except Exception:
        logging.warning('Issue lookup failed %s', p.stem)
        return old
    save(cache, state)
    return state


def clean(r):
    if not isinstance(r, dict):
        raise ValueError()
    if set(r) == {'journal', 'abbr'}:
        for key, limit in [('journal', 1000), ('abbr', 32)]:
            value = r[key]
            if (not isinstance(value, str) or not value.strip() or len(value) > limit
                    or re.search(r'[\x00-\x1f\x7f-\x9f\u2028\u2029@]|%40|//|\bwww\.|[a-z0-9-]\.[a-z]{2,}\b', value, re.I | re.ASCII)):
                raise ValueError()
        r = dict(category='abbreviation', journal=r['journal'].strip(), abbr=r['abbr'].strip(), platforms={})
    elif not isinstance(r.get('platforms'), dict) or r.get('category') == 'abbreviation':
        raise ValueError()
    elif r.get('schema') == 2:
        r = {k: r[k] for k in FIELDS if k in r}
    else:
        r = dict(version=r.get('version'), browser=r.get('browser'), note=r.get('note'),
                 platforms={k: {a: v[a] for a in ('status','count','lastRunAt','lastOkAt') if a in v}
                            for k,v in r['platforms'].items() if isinstance(v, dict)})
    r['note'] = str(r.get('note') or '')[:1000]
    if r.get('image'):
        data = str(r['image']).removeprefix('data:image/jpeg;base64,')
        if not base64.b64decode(data, validate=True).startswith(b'\xff\xd8\xff'):
            raise ValueError()
        r['image'] = 'data:image/jpeg;base64,' + data
    if len(str(r.get('email', ''))) > 254:
        raise ValueError()
    r['receivedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    return r


def detail(rid, r):
    image = r.pop('image', '')
    r.pop('_key', None)
    r.pop('_public', None)
    n = r.pop('_issue', None)
    link = f'<p><a href="https://github.com/{GITHUB_REPO}/issues/{int(n)}">GitHub #{int(n)}</a></p>' if n else ''
    note = html.escape(str(r.pop('note', '')))
    shot = f'<img alt="截图" src="{html.escape(image)}">' if image else ''
    return f"""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
    <title>{rid}</title><style>body{{font:16px/1.6 system-ui;max-width:960px;margin:auto;padding:16px}}
    img{{max-width:100%}}pre,p{{white-space:pre-wrap;overflow-wrap:anywhere}}pre{{font-size:13px}}</style>
    <h2>{headline(classify(r))}</h2>{rid}{link}<p>{note}</p>{shot}<details open><summary>诊断详情</summary>
    <pre>{html.escape(json.dumps(r, ensure_ascii=False, indent=2))}</pre></details>""".encode()


def notify(rid, r):
    t = classify(r)
    body = ' · '.join([*([f"v{t['version']}"] if t['version'] else []), f"异常平台 {t['errors']} 个",
                       *(label for k, label in [('note','有说明'),('image','有截图'),('pages','有页面结构')] if t[k])])
    click = f"https://github.com/{GITHUB_REPO}/issues/{r['_issue']}" if r.get('_issue') else 'https://report.eonmaze.com/detail/' + rid
    headers = {'Title': headline(t).encode('utf-8'), 'Click': click, 'Priority': '4' if t['priority']=='P1' else '3'}
    with urllib.request.urlopen(urllib.request.Request(NOTIFY_URL, data=body.encode(), headers=headers), timeout=10):
        pass


def maintain():
    while True:
        wake.clear()
        try:
            sweep()
        except Exception:
            logging.exception('Maintenance failed')
        wake.wait(60)


def sweep():
    now = time.time()
    found = []
    for p in DATA.glob('*.json'):
        try:
            found.append((p.stat().st_mtime, p))
        except FileNotFoundError:
            pass
    for mtime, p in sorted(found):  # 旧的先处理
        try:
            r = read(p)
            received = datetime.strptime(r['receivedAt'], '%Y-%m-%dT%H:%M:%S%z').timestamp() if 'receivedAt' in r else mtime
            if received <= now - 90*86400:
                for ext in ('.json','.state','.pending','.gh'):
                    p.with_suffix(ext).unlink(missing_ok=True)
                continue
            # 先建 Issue，通知才能点开它；失败的 5 分钟后重试
            for ext, send in (('.gh', open_issue), ('.pending', notify)):
                job = p.with_suffix(ext)
                if job.exists() and job.stat().st_mtime <= now:
                    try:
                        send(p.stem, r)
                        job.unlink()
                    except Exception:
                        os.utime(job, (now+300, now+300))
                        logging.warning('%s pending %s', ext, p.stem)
        except Exception:
            logging.warning('Cleanup or delivery failed %s', p.stem)


def align(target):
    # 公开仓库有人直接提 Issue 时会多跳号。私有仓库用关闭的占位号补齐，两边编号保持一致。
    # 按编号查询而不用列表：列表接口有几秒延迟，会多补占位
    try:
        github(f'/issues/{target - 1}')
        return
    except urllib.error.HTTPError as e:
        if e.code not in (404, 410):
            raise
    for _ in range(20):
        n = github('/issues', {'title': '编号占位', 'body': '与公开仓库编号对齐'}, 'POST')['number']
        github(f'/issues/{n}', {'state': 'closed', 'state_reason': 'not_planned'}, 'PATCH')
        if n >= target - 1:
            return


def open_issue(rid, r):
    # 先建公开的，私有的才能链接过去；每建一条就存盘，重试时跳过已建的
    if not r.get('_public'):
        try:
            r['_public'] = github('/issues', public(r), 'POST', PUBLIC_REPO)['number']
            save(DATA / (rid+'.json'), r)
        finally:
            waiter = issue_waiters.pop(rid, None)
            if waiter:
                waiter.set_result(r.get('_public'))
    if not r.get('_issue'):
        try:
            align(r['_public'])
        except Exception:
            logging.warning('Issue number alignment failed')
        r['_issue'] = github('/issues', issue(rid, r), 'POST')['number']
        save(DATA / (rid+'.json'), r)


def queue_delivery(rid):
    waiter = Future() if GITHUB_TOKEN else None
    try:
        if waiter:
            # 定时扫描可能在 wake.set() 前就发现任务。
            issue_waiters[rid] = waiter
            (DATA / (rid+'.gh')).touch()
        if NOTIFY_URL:
            (DATA / (rid+'.pending')).touch()
        wake.set()
        if waiter:
            return waiter.result(timeout=ISSUE_WAIT)
    except TimeoutError:
        return None
    finally:
        issue_waiters.pop(rid, None)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, obj=None):
        page = isinstance(obj, bytes)
        data = obj if page else json.dumps(obj or {}).encode()
        self.send_response(code)
        self.send_header('Content-Type', ('text/html' if page else 'application/json')+'; charset=utf-8')
        self.send_header('Cache-Control', 'private, no-store')
        self.send_header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'")
        self.send_header('Referrer-Policy', 'no-referrer')
        if not page:
            self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        rid = self.path.removeprefix('/detail/')
        # nginx 校验过操作员密码才带这个头
        if self.headers.get('X-Operator') == 'mituan' and RID.fullmatch(rid):
            p = DATA / (rid+'.json')
            if p.exists():
                return self.reply(200, detail(rid, read(p)))
        self.reply(404)

    def do_POST(self):
        try:
            self.connection.settimeout(12)
            size = int(self.headers.get('Content-Length') or 0)
            if not 0 < size <= MAX_BYTES:
                return self.reply(413)
            obj = json.loads(self.rfile.read(size))
            if self.path == '/status':
                if not isinstance(obj, list) or len(obj) > 10:
                    return self.reply(400)
                mine = []
                for token in obj:
                    rid = str(token.get('id'))
                    if not RID.fullmatch(rid):
                        continue
                    p = DATA / (rid+'.json')
                    key = hashlib.sha256(str(token.get('key')).encode()).hexdigest()
                    r = read(p) if p.exists() else {}
                    if secrets.compare_digest(key, r.get('_key', '')):
                        mine.append((p, r))
                # 扩展只等 6 秒，各条同时查
                with ThreadPoolExecutor(10) as pool:
                    states = list(pool.map(lambda pr: progress(*pr), mine))
                return self.reply(200, {p.stem: dict(s, issue=r.get('_public')) for (p, r), s in zip(mine, states)})
            if self.path != '/':
                return self.reply(404)
            r = clean(obj)
            key = secrets.token_urlsafe(32)
            r['_key'] = hashlib.sha256(key.encode()).hexdigest()
            rid = time.strftime('%Y%m%d') + '-' + secrets.token_hex(8)
            save(DATA / (rid+'.json'), r)
        except (ValueError, AttributeError, RecursionError, OverflowError):
            return self.reply(400)
        except OSError:
            return self.reply(503)
        response = {'id': rid, 'key': key}
        number = queue_delivery(rid)
        if number:
            response['issue'] = number
        self.reply(200, response)

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    os.umask(0o077)
    DATA.mkdir(exist_ok=True)
    threading.Thread(target=maintain, daemon=True).start()
    ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT','8795'))), Handler).serve_forever()
