import assert from 'node:assert/strict';

export async function rex({ sw, base, p, open, send, waitUntil, idle, password }) {
  await open('settings');
  await sw.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ 'state:rex': { noSession: false }, platforms: { rex: { lastOkAt: 1 } } });
    globalThis.rexTest = { notices: [], create: chrome.notifications.create };
    chrome.notifications.create = async (_, opts) => rexTest.notices.push(opts.message);
    globalThis.fetch = async (url) => {
      if (url.endsWith('/api/rex/v2/user')) return Response.json({ userId: 'private-' + rexTest.id });
      if (!url.includes('/submissions/_search?')) return Response.json({ siteName: 'demo' });
      const total = rexTest.id === 'A' ? 11 : 4;
      const hits = Array.from({ length: total }, (_, i) => ({
        journal: { id: 'demo', name: 'Demo Journal' },
        actualStage: { data: { editorialReferenceCode: rexTest.id + '-' + i, state: rexTest.changed && !i ? 'Accepted' : 'Under Review', eeoSystem: 'S1M', dateSubmitted: Date.now() } },
      }));
      return Response.json({ total, hits });
    };
  });
  const refreshRex = async (id) => {
    await sw.evaluate((id) => { rexTest.id = id; }, id);
    await send('refresh', { id: 'rex' });
    await idle();
    return send('state');
  };
  assert.equal(Object.keys((await refreshRex('A')).items).length, 11);
  const second = await refreshRex('B');
  assert.equal(Object.keys(second.items).length, 15);
  assert.deepEqual(second.discovered.ieeeSites, ['demo']);
  await send('refresh', { id: 'scholarone' });
  await idle();
  assert.equal((await send('state')).platforms.scholarone.status, 'disabled');
  await waitUntil(() => sw.evaluate(async () => await chrome.action.getBadgeText({}) === '15'), () => '换账号后角标不是 15');
  await p.goto(base + 'popup.html');
  await p.waitForSelector('a.ms');
  assert.equal(await p.locator('a.ms').count(), 15);
  await open('all');
  await p.waitForSelector('.ms');
  assert.equal(await p.locator('.ms').count(), 15);
  const saved = await send('exportBackup', { password });
  assert.ok(saved.ok);
  await open('settings');
  await sw.evaluate(() => chrome.storage.local.clear());
  assert.ok((await send('importBackup', { password, text: saved.text })).ok);
  await idle();
  assert.equal(Object.keys((await send('state')).items).length, 15);
  assert.equal(await sw.evaluate(async () => Object.keys((await chrome.storage.local.get('items')).items).length), 15);
  await sw.evaluate(() => chrome.storage.local.set({ 'state:rex': { noSession: false } }));
  assert.equal(Object.keys((await refreshRex('A')).items).length, 15);
  assert.ok((await send('trackItem', { key: 'rex:A-0' })).ok);
  await sw.evaluate(() => { rexTest.changed = true; });
  const stopped = await refreshRex('A');
  assert.ok(!stopped.items['rex:A-0']);
  assert.equal(Object.keys(stopped.items).length, 14);
  const notices = await sw.evaluate(() => {
    chrome.notifications.create = rexTest.create;
    return rexTest.notices;
  });
  assert.equal(notices.length, 2);
  assert.doesNotMatch(notices[1], /A-\d/);
  console.log('✓ IEEE 换账号 11 → 15，角标、弹窗、面板和备份恢复均为 15，换回不重复通知，停止追踪后无新通知');
}
