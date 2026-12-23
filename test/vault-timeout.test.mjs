import test from 'node:test';
import assert from 'node:assert/strict';
import { readVault } from '../lib/vault.js';

globalThis.chrome = { storage: { local: { get: async () => ({ vault: {} }) } } };

for (const fault of ['打开超时', '打开受阻', '事务超时']) {
  test(`账号库${fault}后报错并释放连接`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let closed = false, aborted = false;
    const tx = { objectStore: () => ({ get: () => ({}) }), abort() { aborted = true; } };
    const db = { transaction: () => tx, close() { closed = true; } };
    const req = { result: db };
    globalThis.indexedDB = { open: () => req };
    let error;
    const done = readVault().catch((e) => { error = e; });
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    await flush();
    if (fault === '事务超时') req.onsuccess();
    if (fault === '打开受阻') req.onblocked?.();
    await flush();
    if (fault !== '打开受阻') {
      t.mock.timers.tick(4999);
      await flush();
      assert.equal(error, undefined);
      t.mock.timers.tick(1);
      await flush();
    }
    const failed = error?.code;
    // 迟到的打开结果也要关掉，否则会阻止后面的删除。中止事件让旧实现也能结束。
    if (fault !== '事务超时') req.onsuccess();
    await flush();
    tx.onabort?.();
    await done;
    assert.equal(failed, 'vault-unreadable');
    assert.ok(closed);
    if (fault === '事务超时') assert.ok(aborted);
  });
}
