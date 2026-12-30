import test from 'node:test';
import assert from 'node:assert/strict';
import { events, send } from './helpers/background.mjs';

test('后台更新：未下载时拒绝重载，下载后空闲时立即重载一次', async t => {
  const session = {};
  chrome.storage.session = { get: async () => session, set: async patch => Object.assign(session, patch) };
  chrome.runtime.getManifest = () => ({ version: '1.0', update_url: 'https://example.org/update' });
  const reload = chrome.runtime.reload = t.mock.fn();
  assert.equal((await send('reloadForUpdate')).ok, false);
  assert.equal(reload.mock.callCount(), 0);
  await events.updateAvailable({ version: '2.0' });
  assert.deepEqual(await send('reloadForUpdate'), { ok: true, waiting: false });
  await send('reloadForUpdate');
  assert.equal(reload.mock.callCount(), 1);
});
