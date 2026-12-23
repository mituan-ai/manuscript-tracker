import test from 'node:test';
import assert from 'node:assert/strict';
import { send } from '../ui/common.js';

test('读状态和追踪列表 10 秒超时，排队 15 秒的保存、删除、连接和恢复仍返回实际结果', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.chrome = { runtime: { sendMessage: ({ type }) => new Promise((resolve) =>
    setTimeout(() => resolve({ ok: true, type }), 15000)) } };
  const reads = ['ui:state', 'ui:getIds'].map((type) => send(type));
  const writes = ['ui:saveCred', 'ui:deleteCred', 'ui:setIds', 'ui:session', 'ui:importBackup', 'ui:clearAll'];
  const results = writes.map((type) => send(type));
  t.mock.timers.tick(10000);
  for (const reply of reads) assert.equal((await reply).ok, false);
  t.mock.timers.tick(5000);
  assert.deepEqual(await Promise.all(results), writes.map((type) => ({ ok: true, type })));
});

test('写入消息失败时把原始异常交给调用方', async () => {
  const error = new Error('offline');
  globalThis.chrome = { runtime: { sendMessage: async () => { throw error; } } };
  await assert.rejects(send('ui:saveCred'), (e) => e === error);
});
