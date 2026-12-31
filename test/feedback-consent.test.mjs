import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { openReport } from '../ui/feedback.js';

async function draft(t, permissions) {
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
  await openReport({ state: { settings: {}, adapters: [], platforms: {}, items: {} }, category: 'other' });
  const q = sel => document.querySelector('dialog ' + sel);
  Object.defineProperty(q('[type=email]'), 'validity', { value: { valid: true } });
  Object.defineProperty(q('[name=platform]'), 'value', { value: '' });
  q('[type=checkbox]').checked = false;
  q('textarea').value = '草稿';
  return { q, sent, submit: () => q('[data-send]').onclick() };
}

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
