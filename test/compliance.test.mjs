import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { events, stored, scripts, popup, mockLoginStorage } from './helpers/background.mjs';
import { makeCtx, byId, platformEnabled } from '../lib/platforms.js';
import { request } from '../lib/http.js';
import { scanPage } from '../lib/scan.js';
import * as report from '../lib/report.js';

const hash = value => createHash('sha256').update(value).digest('hex');
test('设置页先加载原版二维码库，两个引导码保留原尺寸和全部像素', async t => {
  const options = new URL('../ui/options.html', import.meta.url);
  const { document } = parseHTML(readFileSync(options, 'utf8'));
  const src = document.querySelector('script[src$="qrcodegen.js"]')?.getAttribute('src');
  assert.ok(src);
  const file = readFileSync(new URL(src, options), 'utf8');
  assert.equal(hash(file), '6a1116192ed1dd67fa1bf31e77f5817103d71c23bbac24c382e698b7668bdd01');
  const context = {};
  runInNewContext(file, context);
  globalThis.qrcodegen = context.qrcodegen;
  t.after(() => { delete globalThis.qrcodegen; });
  const { qrSvg } = await import('../lib/qrcode.js');
  for (const [text, digest] of [
    ['https://apps.apple.com/app/id1403753865', '622aadd9697587c9c95fd5510c39fa0a6074e039f5eea10ca1d1200caed93313'],
    ['mituan-abcdefgh2345', '083a2cbc880093e70a493cc064b00c00d65d6d74321f86a5212f8bc009036b6c'],
  ]) assert.equal(hash(qrSvg(text)), digest);
  assert.throws(() => qrSvg('x'.repeat(79)), RangeError);
});

const site = 'http://journals.example/journalx_demo';
const home = site + '/author/Author.action';
const folder = site + '/author/Author!disposing.action';
function secureOnly(t) {
  t.mock.method(chrome.runtime, 'getManifest', () => ({ optional_host_permissions: ['https://*/*'], content_scripts: [] }));
}

test('清单只允许 HTTPS，旧备份和临时网页授权都不能启用 HTTP 查询或续登', async t => {
  secureOnly(t);
  const pending = mockLoginStorage(t);
  stored['state:web'].pages = {
    [site]: { site, url: home },
    other: { site: 'other', url: 'http://other.example/author' },
  };
  const ctx = await makeCtx(byId.web);
  const actions = [];
  ctx.request = async url => { actions.push(url); return { status: 401 }; };
  ctx.getCred = async () => ({ savedAt: 1 });
  ctx.signIn = async () => { actions.push('login'); return false; };
  await byId.web.run(ctx);
  assert.deepEqual(actions, []);
  assert.equal(await platformEnabled('web'), false);
  await events.added({});
  assert.ok(!scripts.has('journalx-login') && !scripts.has('web-capture'));
  await new Promise(resolve => events.message({ type: 'tracker:capture', platform: 'journalx', username: 'demo', password: 'test' },
    { tab: { id: 7 }, url: site + '/authorLogOn.action' }, resolve));
  assert.equal(pending['capture:7'], undefined);
  const secure = 'https://other.example/author';
  stored['state:web'].pages.secure = { site: 'secure', url: secure };
  assert.equal(await platformEnabled('web'), true);
  await byId.web.run(ctx);
  assert.deepEqual(actions, [secure]);
  assert.ok(stored['state:web'].pages[site]);
});

test('不得直接请求清单不支持的协议', async t => {
  secureOnly(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('unexpected'));
  await assert.rejects(request(home), /HTTP/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('只读模式在已打开的经典版作者文件夹中识别稿件，弹窗保存行且不申请后台权限', async t => {
  secureOnly(t);
  const { document } = parseHTML('<html><body><table><tr bgcolor="#B3B8EA"><td>编号</td><td>文题</td><td>状态</td></tr>' +
    '<tr><td>DEMO-5</td><td>Sample</td><td>初审</td></tr></table></body></html>');
  const { rows } = scanPage(document, folder, { visibleOnly: true });
  assert.equal(rows[0]?.status, '初审');
  assert.deepEqual(scanPage(document, site + '/author/Author!unknown.action', { visibleOnly: true }).rows, []);
  const permission = t.mock.method(chrome.permissions, 'contains', async () => true);
  assert.ok((await popup('webAdd', { url: folder, rows, journal: '测试期刊' })).ok);
  assert.equal(stored.items['web:' + site + ':DEMO-5'].status, '初审');
  const other = site + '/author/Author!accepted.action';
  await popup('webAdd', { url: other, rows: [{ id: 'DEMO-6', title: 'Second', status: '已经录用' }] });
  assert.equal(stored.items['web:' + site + ':DEMO-6'].url, other);
  assert.ok(!permission.mock.calls.some(c => c.arguments[0].origins[0].startsWith('http:')));
  assert.ok(!scripts.has('web-capture'));
});

test('按实际反馈字段分类，稿件状态本身不追加访问记录权限', () => {
  const base = { version: '1', manuscripts: [{ status: 'Pending' }] };
  const types = (...extra) => ['technicalAndInteraction', ...extra].sort();
  const fields = data => report.reportDataTypes({ ...base, ...data }).sort();
  assert.deepEqual(fields({}), types());
  assert.deepEqual(fields({ note: '问题' }), types('personalCommunications'));
  assert.deepEqual(fields({ email: 'demo@example.org' }), types('personallyIdentifyingInfo'));
  assert.deepEqual(fields({ note: '请联系 demo@example.org' }), types('personalCommunications', 'personallyIdentifyingInfo'));
  assert.deepEqual(fields({ logs: [{ stack: 'lib/view.js:17' }] }), types());
  assert.deepEqual(fields({ image: 'data:image/jpeg;base64,AA' }), types('personalCommunications', 'personallyIdentifyingInfo', 'browsingActivity'));
  for (const data of [{ siteUrl: home }, { here: 'journals.example' }, { connections: { web: [{ host: 'journals.example' }] } },
    { pages: [{ url: home }] }, { manuscripts: [{ site }] }, { logs: [{ msg: 'error https://site.example/a' }] }, { logs: [{ msg: 'journals.example 超时' }] }])
    assert.deepEqual(fields(data), types('browsingActivity'));
});
