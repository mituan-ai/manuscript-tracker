import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { openReport } from '../ui/feedback.js';
import { getLang, setLang } from '../lib/i18n.js';

async function draft(t, permissions, category = 'other', context = {}, language = 'en') {
  const lang = getLang();
  setLang(language);
  t.after(() => setLang(lang));
  const dom = parseHTML('<html><body></body></html>');
  globalThis.document = dom.document;
  dom.HTMLElement.prototype.showModal = () => {};
  Object.defineProperty(dom.HTMLSelectElement.prototype, 'selectedOptions', { configurable: true, get() { return [this.options[0]]; } });
  t.after(() => { delete dom.HTMLSelectElement.prototype.selectedOptions; });
  const local = { get: async () => ({}) };
  globalThis.chrome = { runtime: { getManifest: () => ({ version: '1' }) }, storage: { local }, permissions };
  t.after(() => { delete globalThis.document; delete globalThis.chrome; delete dom.HTMLElement.prototype.showModal; });
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    sent.push(JSON.parse(body));
    return Response.json({ id: 'test' });
  });
  const adapters = ['snapp', 'mdpi', 'web', 'edas'].map(id => ({ id }));
  await openReport({ state: { settings: {}, adapters, platforms: { mdpi: { status: 'ok' } }, items: {} }, category, context });
  const q = sel => document.querySelector('dialog ' + sel);
  Object.defineProperty(q('[type=email]'), 'validity', { value: { valid: true } });
  const platform = q('[name=platform]');
  Object.defineProperty(platform, 'value', { value: platform.value || '', writable: true });
  q('[type=checkbox]').checked = false;
  q('textarea').value = '草稿';
  return { q, sent, submit: () => q('[data-send]').onclick() };
}

test('申请支持粘贴带空格的 Snapp 详情页，显示连接入口，不申请发送权限也不上传', async t => {
  const request = t.mock.fn(async () => true);
  const { q, sent, submit } = await draft(t, { getAll: async () => ({ data_collection: [] }), request }, 'support', { from: 'dashboard' }, 'zh');
  const site = q('[name=siteUrl]');
  site.value = '  https://submission.springernature.com/submission-details/00000000-0000-4000-8000-000000000000  ';
  site.oninput();
  await submit();
  assert.equal(request.mock.callCount(), 0);
  assert.equal(sent.length, 0);
  assert.match(q('[role=status]').textContent, /这个网站可以直接连接/);
  const link = q('[data-goto="#accounts/springer-nature"]');
  assert.match(link.textContent, /连接.*Springer Nature/);
  assert.equal(q('[data-send]').hidden, true);
  let closed = false;
  document.querySelector('dialog').close = () => { closed = true; };
  link.click();
  assert.ok(closed);
});

test('申请支持自动带入已支持网站，换成相似的未知主机后仍能提交', async t => {
  const { q, sent, submit } = await draft(t, { getAll: async () => ({}) }, 'support',
    { from: 'popup', url: 'https://susy.mdpi.com/user/manuscripts' });
  assert.ok(q('[data-panel="#accounts/mdpi"]'));
  assert.match(q('[role=status]').textContent, /You can connect this site/);
  const site = q('[name=siteUrl]');
  site.value = ' https://susy.mdpi.com.example.invalid/user/manuscripts ';
  site.oninput();
  assert.equal(q('[data-send]').hidden, false);
  await submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].siteUrl, site.value.trim());
});

test('申请支持提交前复核网址，切回登录反馈后不会拦截', async t => {
  const { q, sent, submit } = await draft(t, { getAll: async () => ({}) }, 'support');
  q('[name=siteUrl]').value = 'https://submission.springernature.com/your-submissions';
  await submit();
  assert.equal(sent.length, 0);
  const category = q('[name=category]');
  category.querySelector('[value=login]').selected = true;
  category.onchange();
  assert.equal(q('[data-send]').hidden, false);
  await submit();
  assert.equal(sent[0].category, 'login');
  assert.equal(sent[0].siteUrl, undefined);
});

for (const [lang, address, expected, chosen] of [
  ['zh', 'https://submission.springernature.com/submission-details/private-example', 'snapp'],
  ['en', 'https://www.editorialmanager.com/demo/default.aspx?private-example', 'web'],
  ['zh', 'https://edas.info/?private-example', 'edas'],
  ['en', 'https://edas.info/?private-example', 'snapp', true],
]) {
  test(`转缺稿反馈保留说明和${chosen ? '手选' : '识别'}平台 ${expected}，不附手填网址（${lang}）`, async t => {
    const { q, sent, submit } = await draft(t, { getAll: async () => ({}) }, 'support', {}, lang);
    const platform = q('[name=platform]');
    assert.equal(platform.value, 'mdpi');
    if (chosen) { platform.value = expected; platform.onchange(); }
    const site = q('[name=siteUrl]');
    site.value = address;
    site.oninput();
    q('[type=checkbox]').checked = lang === 'zh';
    const missing = q('[role=status] [data-missing]');
    assert.equal(missing?.textContent, lang === 'zh' ? '仍查不到稿件？' : 'Still missing a manuscript?');
    missing.click();
    assert.equal(q('[name=category]').value, 'missing');
    assert.ok(site.hidden && q('[role=status]').hidden);
    assert.equal(q('[data-send]').hidden, false);
    assert.equal(q('textarea').value, '草稿');
    assert.equal(sent.length, 0);
    await submit();
    assert.equal(sent[0].category, 'missing');
    assert.equal(sent[0].platform, expected);
    assert.equal(sent[0].note, '草稿');
    assert.ok(!('siteUrl' in sent[0]));
    assert.doesNotMatch(JSON.stringify(sent), /private-example/);
  });
}

test('从期刊网站连接的平台显示原有添加方法，不把 ScholarOne 统一指向 IEEE', async t => {
  const { q, sent, submit } = await draft(t, { getAll: async () => ({}) }, 'support');
  const site = q('[name=siteUrl]');
  for (const [url, hint] of [
    ['https://mc.manuscriptcentral.com/demo', /Author Center/],
    ['https://www.editorialmanager.com/demo/default.aspx', /Author Main Menu/],
    ['https://demo.cbpt.cnki.net/', /author center/i],
    ['https://edas.info/', /Connect to EDAS/],
  ]) {
    site.value = url;
    site.oninput();
    await submit();
    assert.equal(sent.length, 0);
    assert.equal(q('[role=status] span').textContent, 'You can connect this site');
    assert.match(q('[role=status]').textContent, hint);
    assert.doesNotMatch(q('[role=status]').textContent, /IEEE/);
  }
});

test('点击同步申请缺项，拒绝保留草稿，重试同意才发送', async t => {
  const granted = ['technicalAndInteraction'];
  const requests = [];
  const form = await draft(t, {
    getAll: async () => ({ data_collection: [...granted] }),
    request: async permission => {
      requests.push(permission);
      if (requests.length === 1) return false;
      granted.push(...permission.data_collection);
      return true;
    },
  });
  const result = form.submit();
  assert.deepEqual(requests, [{ data_collection: ['personalCommunications'] }]);
  await result;
  assert.equal(form.sent.length, 0);
  assert.equal(form.q('textarea').value, '草稿');
  assert.ok(form.q('[role=alert]').textContent);
  assert.equal(form.q('[data-send]').disabled, false);
  await form.submit();
  assert.equal(form.sent[0].note, '草稿');
  assert.equal(form.sent.length, 1);
});

test('打开后撤销同意，复查拦截发送，重试时重新申请', async t => {
  let granted = ['technicalAndInteraction', 'personalCommunications'];
  const request = t.mock.fn(async p => { granted = p.data_collection; return true; });
  const form = await draft(t, { getAll: async () => ({ data_collection: granted }), request });
  granted = [];
  await form.submit();
  assert.equal(form.sent.length, 0);
  assert.equal(request.mock.callCount(), 0);
  await form.submit();
  assert.equal(request.mock.callCount(), 1);
  assert.equal(form.sent.length, 1);
});

test('读取同意状态失败时保留草稿，不误判为无同意机制', async t => {
  const form = await draft(t, { getAll: async () => { throw Error('failed'); } });
  await form.submit();
  assert.equal(form.sent.length, 0);
  assert.equal(form.q('textarea').value, '草稿');
});

test('没有 data_collection 字段不额外申请权限，保留原反馈字段', async t => {
  const request = t.mock.fn();
  const form = await draft(t, { getAll: async () => ({ origins: [], permissions: [] }), request });
  await form.submit();
  assert.equal(request.mock.callCount(), 0);
  assert.equal(form.sent.length, 1);
  assert.equal(form.sent[0].note, '草稿');
  assert.ok(!('logs' in form.sent[0]));
});
