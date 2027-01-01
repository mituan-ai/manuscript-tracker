import assert from 'node:assert/strict';
import { contact, dashboard, journals, pages, portal, profile, ref } from '../../../test/helpers/ieee-pages.mjs';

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
  await sw.evaluate(async ({ hits, names, contact, authorPages, recovered }) => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      settings: { notify: false, lang: 'zh' },
      'state:rex': { noSession: false, siteOf: { 'delta-soc': { site: 'delta', name: names['delta-soc'] } } },
      'state:scholarone': { names, tokens: Object.fromEntries(Object.keys(names).map(site =>
        [site, { roleId: 'role', pairs: [['XIK_CUR_USER_ID', 'session']] }])) },
    });
    globalThis.fetch = async (url, opts) => {
      if (url.endsWith('/api/rex/v2/user')) return Response.json({ userId: 'me', email: contact });
      if (url.includes('/submissions/_search?')) return Response.json({ hits });
      const site = new URL(url).pathname.slice(1);
      const queue = opts.body.get('MS_LIST_TO_DISPLAY');
      const html = !queue && rexTest.found && recovered[site] || authorPages.find(([s, q]) => s === site && (!queue || q === queue))?.[2];
      if (!html) throw Error('unknown queue');
      return Object.defineProperty(new Response(html), 'url', { value: url });
    };
  }, { hits: journals.map(portal), names: Object.fromEntries(journals), contact,
    authorPages: pages.map(([site, q]) => [site, q, dashboard(site, q)]),
    recovered: Object.fromEntries(['bravo', 'delta-soc'].map(s => [s, dashboard(s, null, { recovered: true })])) });
  await refreshRex('C');
  await send('refresh', { id: 'scholarone' });
  await idle(15000);
  const hints = (await send('state')).ieeeHints;
  assert.equal(Object.keys(hints).length, 2);
  const viewport = p.viewportSize();
  const lang = await p.evaluate(() => {
    const old = localStorage.getItem('mt-lang');
    localStorage.setItem('mt-lang', 'zh');
    return old;
  });
  await p.setViewportSize({ width: 460, height: 600 });
  await p.goto(base + 'popup.html');
  await p.waitForSelector('.ieee-hint');
  const alert = p.locator(`[data-key="rex:${ref('bravo')}"] + .ieee-hint`);
  assert.deepEqual(await alert.locator('bdi').allTextContents(), [profile, contact]);
  assert.equal(await alert.locator('a').getAttribute('href'), 'https://mc.manuscriptcentral.com/bravo');
  assert.equal(await alert.locator('button').getAttribute('data-panel'), '#accounts/ieee/s1/bravo');
  assert.equal(await p.locator('.ieee-hint').count(), 2);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.evaluate(() => document.fonts.ready);
  assert.ok(await p.locator('.ieee-hint').first().evaluate(el => el.getBoundingClientRect().bottom < innerHeight));
  await p.screenshot({ path: process.env.IEEE_HINT_SCREENSHOT || '/tmp/ieee-account-popup.png' });
  await p.evaluate(old => old ? localStorage.setItem('mt-lang', old) : localStorage.removeItem('mt-lang'), lang);
  if (viewport) await p.setViewportSize(viewport);
  await open('all');
  await p.locator('[data-goto="#accounts/ieee/s1/bravo"]').click();
  const form = p.locator('form[data-id=scholarone]');
  await form.waitFor();
  assert.equal(await form.locator('[name=site]').inputValue(), 'bravo');
  await sw.evaluate(() => { rexTest.found = true; });
  await send('refresh', { id: 'scholarone' });
  await idle(15000);
  assert.deepEqual((await send('state')).ieeeHints, {});
  await p.goto(base + 'popup.html');
  await p.waitForSelector('a.ms');
  assert.equal(await p.locator('.ieee-hint, a.ms[data-key^="rex:"]').count(), 0);
  console.log('✓ IEEE 七份作者响应仅两篇提示邮箱不一致，添加账号定位到该刊，补齐后提示消失');
}
