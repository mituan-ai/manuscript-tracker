import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishFirefox, submissionMetadata } from '../scripts/firefox/amo.mjs';

const conf = { AMO_API_KEY: 'user:42:1', AMO_API_SECRET: 'offline-test-secret' };
const guid = 'manuscript-tracker@eonmaze.com';
const detail = '/addons/addon/' + encodeURIComponent(guid) + '/';
const version = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url))).version;
const publicVersion = { version: '0.0.1', file: { status: 'public', url: 'https://example.org/old.xpi' } };

// 在内存中读真实的 Request（含 multipart 边界），只返回合成响应。
function service(t, initial = null) {
  t.mock.method(console, 'log', () => {}); // 假服务的发布进度不混入测试进程的输出。
  const stateDir = mkdtempSync(join(tmpdir(), 'amo-test-'));
  t.after(() => rmSync(stateDir, { force: true, recursive: true }));
  const state = { calls: [], tokens: new Set(), versions: initial ? [publicVersion] : [], item: initial,
    upload: { processed: true, valid: true, submitted: false, uuid: 'test-upload', version, channel: 'listed' } };
  const fetcher = async (url, options) => {
    const req = new Request(url, options);
    assert.equal(url.origin, 'https://addons.mozilla.org');
    assert.ok(url.pathname.startsWith('/api/v5/'));
    assert.equal(req.redirect, 'error');
    const path = url.pathname.slice('/api/v5'.length);
    const route = req.method + ' ' + path;
    state.calls.push(route);
    if (!req.headers.has('Authorization')) {
      assert.equal(route, 'GET ' + detail);
      if (state.publicStatus) return Response.json({}, { status: state.publicStatus });
      return state.item?.status === 'public' ? Response.json(state.item) : Response.json({}, { status: 404 });
    }
    const auth = req.headers.get('Authorization');
    assert.match(auth, /^JWT /);
    const [header, payload, sig] = auth.slice(4).split('.');
    assert.equal(createHmac('sha256', conf.AMO_API_SECRET).update(header + '.' + payload).digest('base64url'), sig);
    const parse = value => JSON.parse(Buffer.from(value, 'base64url'));
    assert.equal(parse(header).alg, 'HS256');
    const { iss, jti, exp, iat } = parse(payload);
    assert.equal(iss, conf.AMO_API_KEY);
    assert.ok(jti && !state.tokens.has(jti));
    state.tokens.add(jti);
    assert.ok(Math.abs(Date.now() / 1000 - iat) < 10 && exp - iat === 60);
    if (route === 'GET /accounts/profile/') return Response.json({ id: 42 }, { status: state.profileStatus || 200 });
    if (route === 'GET ' + detail) return Response.json(state.item || {}, { status: state.item ? 200 : 404 });
    if (route === 'GET ' + detail + 'versions/') {
      assert.equal(url.searchParams.get('filter'), 'all_without_unlisted');
      if (!url.searchParams.get('page') && state.next) return Response.json({ results: [], next: state.next });
      return Response.json({ results: state.versions, next: null });
    }
    if (route === 'POST /addons/upload/') {
      const form = await req.formData();
      assert.equal(form.get('channel'), 'listed');
      assert.equal(form.get('upload').name, 'offline.zip');
      assert.equal(await form.get('upload').text(), 'synthetic');
      return Response.json({ uuid: 'test-upload' }, { status: 201 });
    }
    if (route === 'GET /addons/upload/test-upload/') {
      assert.equal(url.searchParams.get('full_check'), 'true');
      assert.equal(url.searchParams.get('addon'), initial ? String(initial.id) : null);
      return Response.json(state.upload);
    }
    if (route === 'POST /addons/addon/' || route === 'POST ' + detail + 'versions/') {
      const data = state.created = await req.json();
      if (state.rejectVersion) return Response.json({ upload: ['version_exists'] }, { status: 400 });
      const result = { id: 88, version, file: { status: 'unreviewed' } };
      state.versions.unshift(result);
      state.upload.submitted = true;
      state.item ||= { id: 123, guid, status: 'nominated' };
      if (state.lostResponse) throw new Error('connection lost');
      return Response.json(initial ? result : { ...state.item, version: result }, { status: 201 });
    }
    if (route === 'PATCH ' + detail + 'eula_policy/') {
      state.policy = await req.json();
      return Response.json(state.policy);
    }
    if (route === 'GET ' + detail + 'eula_policy/') return Response.json(state.policy);
    assert.fail('意外请求 ' + route);
  };
  const packageFile = () => ({ bytes: Buffer.from('synthetic'), filename: 'offline.zip', ...submissionMetadata() });
  state.run = opts => publishFirefox(conf, { stateDir, packageFile, fetcher, attempts: 2, delay: 0, ...opts });
  state.writes = () => state.calls.filter(r => !r.startsWith('GET'));
  state.receipts = () => readdirSync(stateDir).map(file => JSON.parse(readFileSync(join(stateDir, file))));
  return state;
}

const published = { guid, id: 123, status: 'public', current_version: publicVersion };

test('AMO --check 仅签名查身份，401 时不上传', async t => {
  const s = service(t);
  await s.run({ check: true });
  assert.deepEqual(s.calls, ['GET /accounts/profile/']);
  s.profileStatus = 401;
  await assert.rejects(s.run(), /401/);
  assert.deepEqual(s.writes(), []);
  assert.deepEqual(s.receipts(), []);
});

test('AMO 首发附中英文资料、许可与审核说明，写入回读隐私链接，重跑不重复提交', async t => {
  const s = service(t);
  await s.run();
  assert.deepEqual(s.writes(), ['POST /addons/upload/', 'POST /addons/addon/', 'PATCH ' + detail + 'eula_policy/']);
  assert.deepEqual(s.created.categories.firefox, ['alerts-updates']);
  for (const lang of ['en-US', 'zh-CN']) {
    assert.ok(s.created.name[lang] && s.created.summary[lang] && s.created.description[lang].includes('#support'));
    assert.ok(s.policy.privacy_policy[lang].endsWith('privacy.html'));
  }
  assert.equal(s.created.version.upload, 'test-upload');
  assert.match(s.created.version.approval_notes, /ntfy/);
  assert.equal(s.created.version.custom_license.text['en-US'], readFileSync(new URL('../LICENSE', import.meta.url), 'utf8'));
  assert.equal(s.receipts()[0].privacy, true);
  assert.ok(!JSON.stringify(s.receipts()).includes(conf.AMO_API_SECRET));
  await s.run();
  assert.equal(s.writes().length, 3);
});

test('AMO 更新只创建版本，翻页查到同号审核中版本后不再传包', async t => {
  const s = service(t, published);
  s.next = 'https://addons.mozilla.org/api/v5' + detail + 'versions/?filter=all_without_unlisted&page=2';
  await s.run();
  assert.deepEqual(s.writes(), ['POST /addons/upload/', 'POST ' + detail + 'versions/']);
  assert.ok(s.created.release_notes['zh-CN'].includes(version));
  assert.ok(!s.created.version && s.created.custom_license && s.created.upload);
  await s.run();
  assert.equal(s.writes().length, 2);
});

test('AMO 审核未结束不升版，--status 不打包或写入', async t => {
  const s = service(t, published);
  s.versions.unshift({ version: '0.9', file: { status: 'unreviewed' } });
  await s.run({ status: true, packageFile: () => assert.fail('不应打包') });
  await assert.rejects(s.run(), /上一版未上架/);
  assert.deepEqual(s.writes(), []);
});

for (const [name, response, message] of [
  ['校验失败', { valid: false, validation: { messages: [{ type: 'error', id: ['manifest', 'invalid'] }] } }, /manifest\/invalid/],
  ['version_exists', { valid: false, validation: { messages: [{ id: ['submission', 'version_exists'] }] } }, /version_exists/],
  ['版本不符', { version: '9.9.9' }, /版本不符/],
  ['旧上传已使用', { submitted: true }, /已提交/],
  ['非公开渠道', { channel: 'unlisted' }, /渠道/],
]) test('AMO ' + name + ' 不创建版本', async t => {
  const s = service(t);
  Object.assign(s.upload, response);
  await assert.rejects(s.run(), message);
  assert.deepEqual(s.writes(), ['POST /addons/upload/']);
});

test('AMO 轮询超时后复用同一次上传', async t => {
  const s = service(t);
  s.upload.processed = false;
  await assert.rejects(s.run(), /超时/);
  assert.deepEqual(s.writes(), ['POST /addons/upload/']);
  s.upload.processed = true;
  await s.run();
  assert.equal(s.writes().filter(x => x === 'POST /addons/upload/').length, 1);
});

test('AMO 首发响应丢失，重跑查到本版只补隐私政策', async t => {
  const s = service(t);
  s.lostResponse = true;
  await assert.rejects(s.run(), /connection lost/);
  await s.run();
  assert.deepEqual(s.writes(), ['POST /addons/upload/', 'POST /addons/addon/', 'PATCH ' + detail + 'eula_policy/']);
  assert.equal(s.receipts()[0].privacy, true);
});

test('AMO 创建时报 version_exists 不换版本且不重发 POST', async t => {
  const s = service(t, published);
  s.rejectVersion = true;
  await assert.rejects(s.run(), /version_exists/);
  await assert.rejects(s.run(), /核实/);
  assert.equal(s.writes().length, 2);
});

test('AMO 翻页不得把 JWT 发给其他主机', async t => {
  const s = service(t, published);
  s.next = 'https://example.org/api/v5/';
  await assert.rejects(s.run(), /无效的 AMO 地址/);
  assert.deepEqual(s.writes(), []);
});

test('AMO 互斥参数、撤回和只提交均在访问商店前拒绝', () => {
  for (const arg of ['--edge', '--chrome', '--cancel', '--submit-only', '--invalid', '--status --check']) {
    const child = spawnSync(process.execPath, ['scripts/publish-stores.mjs', '--firefox', ...arg.split(' ')],
      { encoding: 'utf8', env: { MITUAN_STORES_ENV: '/no-such-file' } });
    assert.equal(child.status, 1);
    assert.match(child.stderr, /只能|不支持|仅用于|未知参数/);
  }
});

test('AMO 用独立商店名称，英文包内名称不跟着缩短', () => {
  const { listing } = submissionMetadata();
  assert.equal(listing.name['en-US'], 'mituan Manuscript Tracker · Submission Alerts');
  assert.equal(listing.name['zh-CN'], 'mituan 投稿追踪 · 论文投稿状态与审稿进度提醒');
  const en = JSON.parse(readFileSync(new URL('../_locales/en/messages.json', import.meta.url)));
  assert.equal(en.extName.message, 'mituan Manuscript Tracker · Submission Status Alerts');
});

for (const check of [true, false]) {
  test(`AMO ${check ? '--check' : '提交'} 在访问商店前检查双语名称 50 字和审核说明 3000 字上限`, async t => {
    const s = service(t);
    const pkg = { bytes: Buffer.from('synthetic'), filename: 'offline.zip', ...submissionMetadata() };
    const run = () => s.run({ check, packageFile: () => pkg });
    for (const locale of ['zh-CN', 'en-US']) {
      pkg.listing.name[locale] = '稿'.repeat(51);
      await assert.rejects(run(), /名称.*50/);
      pkg.listing.name[locale] = '稿'.repeat(50);
    }
    pkg.fields.approval_notes = 'a'.repeat(3001);
    await assert.rejects(run(), /审核说明.*3000/);
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.receipts(), []);
    pkg.fields.approval_notes = 'a'.repeat(3000);
    await run();
    assert.equal(s.calls[0], 'GET /accounts/profile/');
    assert.equal(s.writes().length, check ? 0 : 3);
  });
}

test('AMO 在审条目的匿名查询返回 401 时仍能核对作者版本，重跑不再上传', async t => {
  const s = service(t, { guid, id: 123, status: 'nominated' });
  s.publicStatus = 401;
  s.versions = [{ version, file: { status: 'unreviewed' } }];
  await s.run({ status: true });
  await s.run();
  assert.ok(s.calls.includes('GET ' + detail + 'versions/'));
  assert.deepEqual(s.writes(), []);
});
