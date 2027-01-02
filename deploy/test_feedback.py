import json
import re
import tempfile
import threading
import time
import unittest
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from pathlib import Path
import report
from triage import NAMES, classify, issue, public


class Feedback(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        report.DATA = Path(tmp.name)
        env = patch.multiple(report, GITHUB_TOKEN='', NOTIFY_URL='', wake=threading.Event())
        env.start()
        self.addCleanup(env.stop)
        self.server = None

    def call(self, path, obj=None, headers=None):
        if self.server is None:
            self.server = report.ThreadingHTTPServer(('127.0.0.1', 0), report.Handler)
            threading.Thread(target=self.server.serve_forever, daemon=True).start()
            self.addCleanup(self.server.server_close)
            self.addCleanup(self.server.shutdown)
        url = 'http://127.0.0.1:%d/' % self.server.server_port + path
        request = urllib.request.Request(url, None if obj is None else json.dumps(obj).encode(), headers or {})
        with urllib.request.urlopen(request, timeout=8) as res:
            return res.read()

    def sweep_once(self):
        self.assertTrue(report.wake.wait(2))
        report.sweep()

    def test_abbreviation(self):
        pair = dict(journal='Journal of Examples', abbr='JoE')
        token = json.loads(self.call('', pair))
        saved = report.read(report.DATA / (token['id'] + '.json'))
        private = issue(token['id'], saved)
        self.assertEqual(private['title'], '期刊简称 · JoE · Journal of Examples')
        for value in pair.values():
            self.assertIn(value, private['body'])
            self.assertNotIn(value, str(public(saved)))
        for bad in [dict(pair, title='paper'), dict(pair, journal=''), dict(pair, abbr=['x']), dict(pair, journal='https://example.org/')]:
            with self.assertRaises(urllib.error.HTTPError) as e:
                self.call('', bad)
            self.assertEqual(e.exception.code, 400)

    def test_abbreviation_private_values(self):
        pair = dict(journal='Journal of Examples', abbr='JoE')
        for value in ['//example.org/paper', 'See example.org/a', 'demo.org:80', 'alias%40example.org',
                      'alias%40intranet', 'A\tB', 'A\x00B', 'A\x7fB', 'A\x85B', 'A\u2028B']:
            for field in pair:
                with self.subTest(value=value, field=field), self.assertRaises(ValueError):
                    report.clean({**pair, field: value})

    def test_submit(self):
        start = time.monotonic()
        token = json.loads(self.call('', dict(schema=2, platforms={}, note='<script>alert(1)</script>', password='private')))
        self.assertLess(time.monotonic() - start, 2)
        self.assertEqual(set(token), {'id', 'key'})
        self.assertFalse(list(report.DATA.glob('*.gh')))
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
        calls, numbers = [], {'manuscript-tracker': 4, 'manuscript-tracker-feedback': 2}
        replied = threading.Event()
        def api(path, data=None, method=None, repo=report.GITHUB_REPO, timeout=None):
            name = repo.split('/')[1]
            calls.append((name, path, method))
            if method == 'POST':
                numbers[name] += 1
                return dict(number=numbers[name])
            if method is None and name == 'manuscript-tracker-feedback':
                self.assertTrue(replied.wait(2), '公开编号应在私有 Issue 建好前返回')
                if int(path.split('/')[-1]) > numbers[name]:
                    raise urllib.error.HTTPError(path, 404, 'Not Found', {}, None)
                return dict(number=int(path.split('/')[-1]))
            return dict(state='closed')
        with patch.object(report, 'GITHUB_TOKEN', 'x'), patch.object(report, 'github', side_effect=api):
            with ThreadPoolExecutor(1) as worker:
                sweep = worker.submit(self.sweep_once)
                token = json.loads(self.call('', dict(schema=2, platforms={}, note='hi', email='a@b.c')))
                replied.set()
                sweep.result()
            rid = token['id']
            self.assertEqual(token['issue'], 5)
            report.open_issue(rid, report.read(report.DATA / (rid + '.json')))  # 重试不重复建
            self.assertEqual(json.loads(self.call('status', [token])), {rid: dict(state='closed', issue=5)})
            self.assertEqual(json.loads(self.call('status', [token])), {rid: dict(state='closed', issue=5)})
        # 私有仓库落后 3 号：先补两个关闭的占位，正式 Issue 与公开同号；第二次查进度走缓存
        private = 'manuscript-tracker-feedback'
        self.assertEqual(calls, [('manuscript-tracker', '/issues', 'POST'),
                                 (private, '/issues/4', None),
                                 (private, '/issues', 'POST'), (private, '/issues/3', 'PATCH'),
                                 (private, '/issues', 'POST'), (private, '/issues/4', 'PATCH'),
                                 (private, '/issues', 'POST'),
                                 ('manuscript-tracker', '/issues/5', None)])
        self.assertEqual(numbers[private], 5)

    def test_status_reply(self):
        issues = {7: dict(state='closed', comments=3), 8: dict(state='open', comments=2), 9: dict(state='closed', comments=1)}
        comments = {7: [dict(author_association='OWNER', body='旧回复'), dict(author_association='OWNER', body=' 已修复，1.2 起生效。\n请更新。 '),
                        dict(author_association='NONE', body='别人的评论')],
                    9: [dict(author_association='CONTRIBUTOR', body='不是 mituan')]}
        calls = []
        def api(path, data=None, method=None, repo=report.GITHUB_REPO, timeout=None):
            calls.append(path)
            n = int(path.split('/')[2].split('?')[0])
            return comments[n] if '/comments' in path else issues[n]
        tokens = {}
        for n in issues:
            token = json.loads(self.call('', dict(platforms={})))
            p = report.DATA / (token['id'] + '.json')
            report.save(p, dict(report.read(p), _public=n))
            tokens[n] = token
        ask = lambda: json.loads(self.call('status', list(tokens.values())))
        with patch.object(report, 'GITHUB_TOKEN', 'x'), patch.object(report, 'github', side_effect=api):
            got = ask()
            self.assertEqual(got[tokens[7]['id']], dict(state='closed', issue=7, reply='已修复，1.2 起生效。\n请更新。'))
            self.assertEqual(got[tokens[8]['id']], dict(state='received', issue=8))
            self.assertEqual(got[tokens[9]['id']], dict(state='closed', issue=9))
            self.assertEqual(sorted(calls), ['/issues/7', '/issues/7/comments?per_page=100&page=1', '/issues/8',
                                             '/issues/9', '/issues/9/comments?per_page=100&page=1'])
            calls.clear()
            self.assertEqual(ask(), got)  # 缓存命中不再查
            self.assertEqual(calls, [])
            # 正文截断；旧版缓存只有字符串，照样读得出
            long = report.DATA / (tokens[7]['id'] + '.state')
            long.unlink()
            comments[7][1]['body'] = 'x' * 1500
            self.assertEqual(len(ask()[tokens[7]['id']]['reply']), 1000)
            report.DATA.joinpath(tokens[9]['id'] + '.state').write_text('"closed"')
            report.DATA.joinpath(tokens[8]['id'] + '.state').write_text('"received"')
            calls.clear()
            got = ask()
            self.assertEqual(got[tokens[9]['id']], dict(state='closed', issue=9))
            self.assertEqual(got[tokens[8]['id']], dict(state='received', issue=8))
            self.assertEqual(calls, [])

    def test_issue_timeout(self):
        with patch.multiple(report, GITHUB_TOKEN='x', ISSUE_WAIT=0.15), patch.object(report, 'github') as api:
            start = time.monotonic()
            token = json.loads(self.call('', dict(platforms={})))
            elapsed = time.monotonic() - start
            self.assertGreaterEqual(elapsed, 0.15)
            self.assertLess(elapsed, 2)
            self.assertEqual(set(token), {'id', 'key'})
            self.assertFalse(report.issue_waiters)
            api.assert_not_called()
            api.return_value = dict(number=84)
            p = report.DATA / (token['id'] + '.json')
            now = time.time()
            received = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now - 7*86400))
            report.save(p, dict(report.read(p), receivedAt=received))
            report.sweep()
            report.sweep()
            self.assertEqual(report.read(p)['_public'], 84)
            self.assertEqual(api.call_count, 3)  # 公开、对齐查询、私有
            legacy = report.DATA / 'legacy.json'
            report.save(legacy, {})
            for ext in ('.state', '.gh', '.pending'):
                p.with_suffix(ext).touch()
            with patch.object(report.time, 'time', return_value=now + 84*86400), patch.object(report, 'notify') as notify:
                report.sweep()
                self.assertEqual(list(report.DATA.iterdir()), [legacy])
                notify.assert_not_called()
            with patch.object(report.time, 'time', return_value=now + 91*86400):
                report.sweep()
                self.assertFalse(legacy.exists())

    def test_issue_failure(self):
        with patch.object(report, 'GITHUB_TOKEN', 'x'), patch.object(report, 'github', side_effect=OSError) as api:
            with ThreadPoolExecutor(1) as worker:
                sweep = worker.submit(self.sweep_once)
                start = time.monotonic()
                token = json.loads(self.call('', dict(platforms={})))
                self.assertLess(time.monotonic() - start, 2)
                sweep.result()
            self.assertEqual(set(token), {'id', 'key'})
            self.assertTrue((report.DATA / (token['id'] + '.gh')).exists())
            api.assert_called_once()

    def test_align_noop(self):
        calls = []
        def api(path, data=None, method=None, repo=report.GITHUB_REPO, timeout=None):
            calls.append((path, method))
            return dict(number=7)
        with patch.object(report, 'github', side_effect=api):
            report.align(8)
        self.assertEqual(calls, [('/issues/7', None)])

    def test_classify(self):
        r = dict(platforms={'scholarone': {'status': 'skipped'}}, note='private', browser='private', version='private')
        self.assertEqual(classify(r)['kind'], 'other')
        r['connections'] = dict(vaultError=True)
        self.assertEqual(classify(r)['kind'], 'vault')
        self.assertNotIn('private', json.dumps(classify(r)))
        r = dict(platforms={'snapp': dict(status='ok', count=0)}, manuscripts=[dict(platform='snapp')])
        self.assertEqual(classify(r)['kind'], 'empty')
        r['platforms']['snapp']['status'] = 'partial'
        self.assertEqual(classify(r)['kind'], 'empty')
        r = dict(platforms={'mdpi': dict(status='partial', count=0)}, manuscripts=[dict(platform='mdpi')])
        self.assertEqual(classify(r)['kind'], 'failure')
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
        self.assertTrue(out['title'].startswith('空列表 · snapp · v0.11.0（旧） · 查不到 ＠someone'))
        self.assertTrue(body.startswith('> 查不到 ＠someone'))
        self.assertIn('ok 2 → ok 0', body)
        self.assertIn('| mdpi | error |', body)
        self.assertIn('at parse (adapters/snapp.js:10)', body)
        self.assertNotIn('quiet', body)
        self.assertIn('联系邮箱', body)
        for leak in ('me@x.org', 'secret'):
            self.assertNotIn(leak, body)
        for removed in ('排查起点', '**提交**', '**类型**', '提示', '@someone'):
            self.assertNotIn(removed, body)
        bare = dict(platforms={}, category='stale')
        self.assertIn('无诊断', issue('x', bare)['title'])
        self.assertNotIn('平台状态', issue('x', bare)['body'])
        self.assertEqual(public(bare)['body'], '来自扩展内反馈。')
        r['_public'] = 3
        self.assertIn('https://github.com/mituan-ai/manuscript-tracker/issues/3', issue('x', r)['body'])
        pub = public(r)
        self.assertEqual(pub['title'], 'Springer Nature Snapp：查询返回空列表')
        self.assertEqual(pub['labels'], ['用户反馈', 'bug'])
        self.assertEqual(pub['body'], '来自扩展内反馈，版本 0.11.0。')
        for leak in ('查不到', 'someone', 'me@x.org', 'HTTP 500', 'boom', 'snapp.js', 'Edg'):
            self.assertNotIn(leak, pub['title'] + pub['body'])

    def test_issue_group(self):
        r = report.clean(dict(schema=2, here='demo.msubmit.net', platforms={
            'mdpi': dict(status='ok', count=0), 'aip': dict(status='parse-error')}))
        old, pub = issue('x', r), public(r)
        self.assertNotIn('分组：', old['body'])
        r['platforms']['mdpi']['code'] = 'empty'
        self.assertEqual(issue('x', r), old)
        r['platforms']['aip']['code'] = 'unrecognized'
        self.assertEqual(classify(r)['code'], 'unrecognized')
        new = issue('x', r)
        self.assertIn('分组：aip/unrecognized', new['body'].splitlines())
        self.assertEqual(dict(new, body=new['body'].replace('\n\n分组：aip/unrecognized', '')), old)
        self.assertEqual(public(r), pub)

    def test_registered_platform_names(self):
        # lib/platforms.js 在 ADAPTERS 中用平台 id 同名变量注册，含 css、ras、ssph 等共用文件的适配器。
        source = (Path(__file__).resolve().parents[1] / 'lib' / 'platforms.js').read_text(encoding='utf-8')
        registered = re.search(r'const ADAPTERS\s*=\s*\[([^\]]+)\]', source)
        self.assertIsNotNone(registered)
        ids = {name.strip() for name in registered[1].split(',') if name.strip()}
        self.assertEqual(ids - NAMES.keys(), set())
        for site in ids:
            with self.subTest(site=site):
                r = dict(platforms={}, focus='x', manuscripts=[dict(id='x', platform=site)])
                source = classify(r)['source']
                self.assertTrue((Path(__file__).resolve().parents[1] / source).is_file(), source)

    def test_single_platform_feedback(self):
        r = dict(platforms={'edas': dict(status='parse-error', code='unrecognized')})
        self.assertEqual(classify(r)['site'], 'edas')
        self.assertEqual(public(r)['title'], 'EDAS：查询异常')
        self.assertIn('分组：edas/unrecognized', issue('x', r)['body'])
        self.assertEqual(public(dict(platforms={}, platform='yiigle', category='missing'))['title'], '中华系列杂志：查不到稿件')

    def test_public_platform_names(self):
        for platform, host, name in [('aip', 'advances-submit.agu.org', 'eJournalPress（AIP、SIAM、AGU 等）'),
                                     ('emsubmit', 'submit.editorialmanager.com', 'Elsevier 新版投稿')]:
            for source in [dict(platform=platform), dict(here=host)]:
                r = dict(platforms={}, category='missing', **source)
                self.assertEqual(public(r)['title'], name + '：查不到稿件')

    def test_platform_sources_and_lookalike_hosts(self):
        for site, host, name, source in [
                ('researchsquare', 'www.researchsquare.com', 'Research Square', 'adapters/researchsquare.js'),
                ('imrpress', 'submit.imrpress.com', 'IMR Press', 'adapters/imrpress.js'),
                ('elsevierCN', 'webapps.elsevier.cn', 'Elsevier 中国稿件查询', 'adapters/elsevier-cn.js'),
                ('manuscriptmanager', 'demo-j.manuscriptmanager.net', 'ManuscriptManager', 'adapters/manuscriptmanager.js')]:
            for context in [dict(here=host), dict(platform=site)]:
                with self.subTest(site=site, context=context):
                    r = report.clean(dict(schema=2, platforms={site: dict(status='parse-error')}, **context))
                    t = classify(r)
                    self.assertEqual((t['site'], t['kind'], t['source']), (site, 'failure', source))
                    self.assertEqual(public(r)['title'], name + '：查询异常')
                    self.assertIn(source, issue('x', r)['body'])
        for host in ['sub.webapps.elsevier.cn', 'webapps.elsevier.cn.example.org', 'manuscriptmanager.net',
                     'www.manuscriptmanager.net', 'x.y.manuscriptmanager.net', '-bad.manuscriptmanager.net',
                     'demo.manuscriptmanager.net.example.org', 'submit.imrpress.com.example.org', 'imrpress.com']:
            self.assertEqual(classify(dict(here=host, platforms={}))['site'], 'web', host)

    def test_page_before_guess(self):
        old = dict(platform='wiley', category='support', platforms={'wiley': dict(status='error')},
                   pages=[dict(url='https://rp.tandfonline.com/dashboard?private=1')])
        self.assertEqual(public(old)['title'], 'Taylor & Francis：申请支持新网站')
        self.assertIn('tandf/rp.tandfonline.com', issue('x', old)['title'])
        for host, site in [
                ('publishingportal.ieee.org', 'rex'), ('cmsworkshops.com', 'cmsworkshops'),
                ('confcomm.ieee-eds.org', 'eds'), ('confcomm.ieee-ies.org', 'ies'),
                ('edas.info', 'edas'), ('peerj.com', 'peerj'), ('prism.optica.org', 'optica'),
                ('www.the-jci.org', 'jci'), ('ijs.tspsubmission.com', 'ijs'), ('app.scholasticahq.com', 'scholastica'),
                ('www.oaecenter.com', 'oae'), ('authorhub.spie.org', 'spie'), ('indersciencesubmissions.com', 'inderscience'),
                ('myfrontiers.ssph-journal.org', 'ssph'), ('www.pnascentral.org', 'aip')]:
            with self.subTest(host=host):
                r = dict(platforms={}, here=host, platform=site, category='missing')
                self.assertEqual(classify(r)['site'], site)
                self.assertEqual(public(r)['title'], NAMES[site] + '：查不到稿件')
        new = dict(platforms={}, here='new.example.org', platform='wiley', pages=[dict(platform='edas')])
        self.assertEqual(public(new)['title'], 'EDAS：其他问题或建议')
        for platform, expected in [('peerj', 'peerj'), ('web', 'edas')]:
            r = dict(new, here='openreview.net', focus='x', manuscripts=[dict(id='x', platform=platform)])
            self.assertEqual(classify(r)['site'], expected)
        self.assertEqual(classify(dict(new, pages=[dict(platform='private')]))['site'], 'web')
        self.assertEqual(classify(dict(new, here='openreview.net', pages=[dict(platform='web')]))['site'], 'openreview')
        for host, expected in [('advances-submit.agu.org', 'aip'), ('mc03.manuscriptcentral.com', 'scholarone'),
                               ('openreview.net', 'openreview'), ('private.example.org', 'web')]:
            current = report.clean(dict(old, schema=2, here=host, shown={'reviewing': 2}, **{'from': 'popup'}))
            self.assertEqual(classify(current)['site'], expected)
            self.assertIn('弹窗显示 reviewing 2', issue('x', current)['body'])
            self.assertNotIn(host, str(public(current)))
        request = report.clean(dict(schema=2, platforms={}, siteUrl='https://nestor.aanda.org/dashboard'))
        self.assertIn(request['siteUrl'], issue('x', request)['body'])
        self.assertEqual(classify(request)['site'], 'nestor')

    def test_focus_findings_and_deduplication(self):
        m = dict(id='abcdef12', idShape='AA-999', venue='Journal', platform='scholarone', site='demo',
                 status='Unknown status', stage='unknown', history=[{}, {}], firstSeenAt=1766000000000,
                 candidates=[dict(id='ff123456', score=0.812)], manualEnd=dict(stage='expired', at=1766000000000))
        log = dict(level='error', source='ScholarOne', msg='demo：请打开一次该期刊的作者中心')
        r = report.clean(dict(schema=2, version='1.0.0', category='stale', note='状态不一致\n请查看 test@example.com',
                              platforms=dict(scholarone=dict(status='ok'), mdpi=dict(status='ok'), aps=dict(status='error')),
                              focus=m['id'], manuscripts=[m, dict(m, platform='rex'), dict(m, hidden=True, stage='revised')],
                              logs=[log, dict(log, stack='at check (file.js:1)'), dict(level='info', msg='quiet')], **{'from': 'item'}))
        result = issue('test', r)
        self.assertEqual(result['title'], '状态 · scholarone/demo · v1.0.0（旧） · 重复1 · 未识别2 · 状态不一致 请查看 [邮箱已隐藏]')
        body = result['body']
        for part in ['> 状态不一致\n> 请查看', 'v1.0.0（旧） · item', 'abcdef12', 'AA-999', 'Unknown status → unknown',
                     '历史 2 条', 'ff123456 (0.812)', '手动结束 expired', '未打开作者中心的子站 demo',
                     'adapters/scholarone.js', '未识别状态 Unknown status × 2', 'ScholarOne × 2', '| aps | error |']:
            self.assertIn(part, body)
        self.assertEqual(body.count(log['msg']), 1)
        self.assertNotIn('mdpi', body)
        self.assertNotIn('example.com', body)
        self.assertNotIn('abcdef12', str(public(r)))
        markers = ['涉及稿件', '自动发现', '平台状态', '最近的警告和错误', '完整报告']
        self.assertEqual([body.index(k) for k in markers], sorted(body.index(k) for k in markers))
        minimal = dict(platforms={}, focus=m['id'], manuscripts=[{k: m[k] for k in ('platform','id','venue','status')}])
        self.assertIn('无诊断', issue('x', minimal)['title'])
        self.assertIn('Journal', issue('x', minimal)['body'])
        self.assertNotIn('历史', issue('x', minimal)['body'])


if __name__ == '__main__':
    unittest.main()
