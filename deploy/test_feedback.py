import json
import tempfile
import threading
import unittest
import urllib.request
from unittest.mock import patch
from pathlib import Path
import report
from triage import classify, issue, public


class Feedback(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        report.DATA = Path(tmp.name)
        self.server = report.ThreadingHTTPServer(('127.0.0.1', 0), report.Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def call(self, path, obj=None, headers=None):
        url = 'http://127.0.0.1:%d/' % self.server.server_port + path
        request = urllib.request.Request(url, None if obj is None else json.dumps(obj).encode(), headers or {})
        with urllib.request.urlopen(request) as res:
            return res.read()

    def test_submit(self):
        token = json.loads(self.call('', dict(schema=2, platforms={}, note='<script>alert(1)</script>', password='private')))
        rid = token['id']
        self.assertEqual(json.loads(self.call('status', [token])), {rid: dict(state='received', issue=None)})
        self.assertEqual(json.loads(self.call('status', [dict(id=rid, key='bad')])), {})
        with self.assertRaises(urllib.error.HTTPError):
            self.call('detail/' + rid)
        page = self.call('detail/' + rid, headers={'X-Operator': 'mituan'})
        for value in [b'<script>', b'private', b'_key', token['key'].encode()]:
            self.assertNotIn(value, page)
        self.assertIn(b'&lt;script&gt;', page)

    def test_issue_flow(self):
        calls = []
        def api(path, data=None, method=None, repo=report.GITHUB_REPO):
            calls.append((repo.split('/')[1], path, method))
            if method == 'POST':
                return dict(number=len(calls))
            return dict(state='closed')
        with patch.object(report, 'GITHUB_TOKEN', 'x'), patch.object(report, 'github', side_effect=api):
            token = json.loads(self.call('', dict(schema=2, platforms={}, note='hi', email='a@b.c')))
            rid = token['id']
            report.open_issue(rid, report.read(report.DATA / (rid + '.json')))
            self.assertEqual(json.loads(self.call('status', [token])), {rid: dict(state='closed', issue=1)})
            self.assertEqual(json.loads(self.call('status', [token])), {rid: dict(state='closed', issue=1)})
        # Public first, private links to it, progress follows the public one; second lookup cached.
        self.assertEqual(calls, [('manuscript-tracker', '/issues', 'POST'),
                                 ('manuscript-tracker-feedback', '/issues', 'POST'),
                                 ('manuscript-tracker', '/issues/1', None)])

    def test_classify(self):
        r = dict(platforms={'scholarone': {'status': 'skipped'}}, note='private', browser='private', version='private')
        self.assertEqual(classify(r)['kind'], 'other')
        r['connections'] = dict(vaultError=True)
        self.assertEqual(classify(r)['kind'], 'vault')
        self.assertNotIn('private', json.dumps(classify(r)))
        r = dict(platforms={'snapp': dict(status='ok', count=0)}, manuscripts=[dict(platform='snapp')])
        self.assertEqual(classify(r)['kind'], 'empty')
        self.assertNotIn('logs', report.clean(dict(platforms={}, logs=['private'])))

    def test_issue_body(self):
        r = report.clean(dict(schema=2, version='0.11.0', browser='Edg/131', category='missing', platform='snapp',
                              note='查不到 @someone ```x```', email='me@x.org', image='', platforms={
                                  'snapp': dict(status='ok', count=0, lastOkAt=1766000000000, checks=[dict(status='ok', count=2), dict(status='ok', count=0)]),
                                  'mdpi': dict(status='error', message='HTTP 500 | @bot')},
                              manuscripts=[dict(platform='snapp')],
                              logs=[dict(at=1766000000000, level='error', source='snapp', msg='boom', stack='Error\n    at parse (adapters/snapp.js:10)'),
                                    dict(level='info', msg='quiet')]))
        r['_key'] = 'secret'
        out = issue('20261218-abcdef', r)
        body = out['body']
        self.assertEqual(out['labels'], ['P2', 'bug'])
        self.assertTrue(out['title'].startswith('查询返回空列表 · snapp：查不到 ＠someone'))
        self.assertIn('````text\n查不到 @someone ```x```\n````', body)  # note fenced, mentions inert
        self.assertIn('ok 2 → ok 0', body)
        self.assertIn('HTTP 500 \\| ＠bot', body)
        self.assertIn('at parse (adapters/snapp.js:10)', body)
        self.assertNotIn('quiet', body)
        self.assertIn('联系邮箱', body)
        for leak in ('me@x.org', 'secret'):
            self.assertNotIn(leak, body)
        self.assertIn('用户未附带诊断信息', issue('x', dict(platforms={}))['body'])
        r['_public'] = 3
        self.assertIn('https://github.com/mituan-ai/manuscript-tracker/issues/3', issue('x', r)['body'])
        pub = public(r)
        self.assertEqual(pub['title'], 'Springer Nature Snapp：查询返回空列表')
        self.assertEqual(pub['labels'], ['用户反馈', 'bug'])
        for leak in ('查不到', 'someone', 'me@x.org', 'HTTP 500', 'boom', 'snapp.js', 'Edg'):
            self.assertNotIn(leak, pub['title'] + pub['body'])


if __name__ == '__main__':
    unittest.main()
