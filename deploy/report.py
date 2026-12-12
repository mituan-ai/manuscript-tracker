#!/usr/bin/env python3
"""诊断报告接收：扩展里用户点「发送」后 POST 一份 JSON（按 text/plain 发，免预检），存成文件，回一个报告编号。

只监听本机，由 nginx 反代（report.eonmaze.com）。不记 IP，报告保存 90 天。
设了 NOTIFY_URL 时，每收到一份报告就 POST 一行摘要过去（ntfy 之类的推送地址），开发者不用盯着服务器。
"""
import json, os, secrets, threading, time, logging, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DATA = os.environ.get('REPORT_DIR', '/var/lib/mt-report')
PORT = int(os.environ.get('PORT', '8795'))
MAX_BYTES = 1024 * 1024
NOTIFY_URL = os.environ.get('NOTIFY_URL', '')
KEEP_DAYS = 90


class ReportServer(ThreadingHTTPServer):
    next_sweep = 0

    def service_actions(self):
        # 不依赖新报告触发清理，清理失败也不影响已接收的报告。
        if time.monotonic() < self.next_sweep:
            return
        self.next_sweep = time.monotonic() + 3600
        cutoff = time.time() - KEEP_DAYS * 86400
        for entry in os.scandir(DATA):
            try:
                if entry.name.endswith('.json') and entry.stat().st_mtime < cutoff:
                    os.remove(entry.path)
            except OSError:
                logging.exception('Report cleanup failed')


SCHEMA2 = ('schema', 'version', 'browser', 'os', 'uiLang', 'at', 'settings', 'platforms', 'connections', 'schedule', 'manuscripts', 'logs', 'pages', 'note')


def notify(rid, report):
    """一行摘要：编号、版本、出问题的平台。推送服务是第三方，不带备注和报告内容。失败只记一笔，不影响接收。"""
    bad = [f"{k}:{v.get('status')}" for k, v in (report.get('platforms') or {}).items() if isinstance(v, dict) and v.get('status') not in ('ok', 'disabled', None)]
    pages = report.get('pages') or []
    lines = [f"{rid} · v{report.get('version')} · {report.get('browser') or ''} {report.get('os') or ''}".strip(),
             ('异常平台：' + ', '.join(bad)) if bad else '平台都正常',
             (f"附页面结构 {len(pages)} 个") if pages else '',
             '有备注' if report.get('note') else '']
    body = '\n'.join(x for x in lines if x).encode()
    try:
        urllib.request.urlopen(urllib.request.Request(NOTIFY_URL, data=body, headers={'Title': 'mituan report ' + rid}), timeout=10).close()
    except Exception:
        logging.exception('Notify failed')


def subset(data, keys):
    return {k: data[k] for k in keys if k in data} if isinstance(data, dict) else {}


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body=None):
        data = json.dumps(body or {}).encode()
        self.send_response(code)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        try:
            size = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            return self.reply(400, {'error': 'bad length'})
        if not 0 < size <= MAX_BYTES:
            return self.reply(413, {'error': 'too large'})
        try:
            report = json.loads(self.rfile.read(size))
            if not isinstance(report, dict):
                raise ValueError()
        except (ValueError, RecursionError):
            return self.reply(400, {'error': 'bad json'})
        platforms = report.get('platforms')
        if not isinstance(platforms, dict):
            return self.reply(400, {'error': 'bad report'})
        if report.get('schema') == 2:
            # schema 2：扩展端已脱敏（lib/report.js），只挑已知字段存
            report = {k: report[k] for k in SCHEMA2 if k in report}
        else:
            # 旧客户端的整页内容、日志和自由文本报错不落盘
            report = {
                'version': report.get('version'),
                'browser': report.get('browser'),
                'sites': report.get('sites') if isinstance(report.get('sites'), int) else None,
                'settings': subset(report.get('settings'), ('notify', 'captureLogins', 'lang', 'interval')),
                'platforms': {k: subset(v, ('status', 'count', 'lastRunAt', 'lastOkAt')) for k, v in platforms.items()},
                'note': report.get('note'),
            }
        report['note'] = str(report.get('note') or '')[:1000]
        rid = time.strftime('%Y%m%d') + '-' + secrets.token_hex(3)
        report['receivedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        try:
            with open(os.path.join(DATA, f'{rid}.json'), 'x', encoding='utf-8') as f:
                json.dump(report, f, ensure_ascii=False, indent=1)
        except OSError:
            return self.reply(503, {'error': 'storage unavailable'})
        self.reply(200, {'id': rid})
        if NOTIFY_URL:
            threading.Thread(target=notify, args=(rid, report), daemon=True).start()

    def log_message(self, *args):
        pass  # 不记访问日志（含 IP）


if __name__ == '__main__':
    os.makedirs(DATA, exist_ok=True)
    ReportServer(('127.0.0.1', PORT), Handler).serve_forever()
