#!/usr/bin/env python3
"""诊断报告接收：扩展里用户点「发送」后 POST 一份 JSON（按 text/plain 发，免预检），存成文件，回一个报告编号。

只监听本机，由 nginx 反代（report.eonmaze.com）。不记 IP，报告保存 90 天。
"""
import json, os, secrets, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DATA = os.environ.get('REPORT_DIR', '/var/lib/mt-report')
PORT = int(os.environ.get('PORT', '8795'))
MAX_BYTES = 512 * 1024
KEEP_DAYS = 90
last_sweep = 0.0


def sweep():
    """每天最多一次：删掉超过 90 天的报告。"""
    global last_sweep
    if time.time() - last_sweep < 86400:
        return
    last_sweep = time.time()
    cutoff = last_sweep - KEEP_DAYS * 86400
    for name in os.listdir(DATA):
        path = os.path.join(DATA, name)
        if os.path.getmtime(path) < cutoff:
            os.remove(path)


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
        size = int(self.headers.get('Content-Length') or 0)
        if not 0 < size <= MAX_BYTES:
            return self.reply(413, {'error': 'too large'})
        try:
            report = json.loads(self.rfile.read(size))
            assert isinstance(report, dict)
        except Exception:
            return self.reply(400, {'error': 'bad json'})
        rid = time.strftime('%Y%m%d') + '-' + secrets.token_hex(3)
        report['receivedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        with open(os.path.join(DATA, f'{rid}.json'), 'x', encoding='utf-8') as f:
            json.dump(report, f, ensure_ascii=False, indent=1)
        sweep()
        self.reply(200, {'id': rid})

    def log_message(self, *args):
        pass  # 不记访问日志（含 IP）


if __name__ == '__main__':
    os.makedirs(DATA, exist_ok=True)
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
