import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// 独立的一次性浏览器配置，避免故意挂起的请求影响其他用例。所有外部链接只记录地址。
export async function harden(ctx) {
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const base = new URL('ui/', sw.url()).href;
  const errors = [];
  const page = async (path, fault, colorScheme) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    await p.emulateMedia({ colorScheme });
    await p.addInitScript((fault) => {
      chrome.i18n.getUILanguage = () => 'zh-CN';
      window.rawSend = chrome.runtime.sendMessage.bind(chrome.runtime);
      window.opened = [];
      window.reloads = 0;
      window.close = () => {};
      chrome.tabs.create = async ({ url }) => opened.push(url);
      chrome.runtime.reload = () => reloads++;
      chrome.runtime.sendMessage = async () => {
        if (fault === 'reject') throw new Error('offline');
        return new Promise(() => {});
      };
    }, fault);
    await p.goto(base + path);
    return p;
  };
  const popup = await page('popup.html', 'hang', 'light');
  const panel = await page('options.html', 'hang', 'dark');
  const rejected = await page('options.html#settings', 'reject', 'light');
  for (const p of ctx.pages()) if (![popup, panel, rejected].includes(p)) await p.close();
  const issue = 'https://github.com/mituan-ai/manuscript-tracker/issues/new/choose';
  const failures = [];
  const check = (label, ok) => { if (!ok) failures.push(label); };
  await popup.click('#panel');
  await popup.click('#footer [data-panel="#feedback"]');

  await sw.evaluate(async () => {
    await chrome.alarms.clearAll();
    await chrome.storage.local.set({ items: { demo: { key: 'demo', status: 'Submitted' } }, settings: { interval: 720 } });
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    chrome.storage.local.get = (key) => {
      if ([key].flat().includes('platforms')) throw new Error('bad key');
      return get(key);
    };
  });
  const state = () => panel.evaluate(() => Promise.race([
    rawSend({ type: 'ui:state' }), new Promise((resolve) => setTimeout(() => resolve({}), 7500)),
  ]));
  const partial = await state();
  check('单键抛错', partial.storageErrors?.includes('platforms') && !Object.keys(partial.platforms).length &&
    partial.items.demo && partial.settings.interval === 720);
  await sw.evaluate(async () => {
    await chrome.storage.local.set({ vault: { v: 1 } });
    await chrome.storage.session.set({ demo: 1 });
    indexedDB.open = () => ({});
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    chrome.storage.local.get = (key) => key === 'state:web' ? new Promise(() => {}) : get(key);
  });
  const start = Date.now();
  const stalled = await state();
  const ms = Date.now() - start;
  check('账号库打开超时', stalled.vaultError && stalled.vaultErrorType === 'TimeoutError' && ms >= 4900 && ms < 7000);
  check('网站读取挂起', stalled.storageErrors?.includes('state:web') && stalled.items.demo && !stalled.web.length);

  const reload = (p) => p.getByRole('button', { name: '重新加载插件' });
  for (const [name, p] of [['弹窗', popup], ['面板', panel], ['后台报错', rejected]]) {
    await reload(p).waitFor({ timeout: 6000 }).catch(() => {});
    const body = await p.innerText('body');
    check(name, body.includes('读取不到插件数据') && !body.includes('加载中') && await reload(p).isVisible());
  }
  const dir = process.env.TRACKER_SCREENSHOTS || tmpdir();
  await popup.locator('body').screenshot({ path: join(dir, 't7-light.png') });
  await panel.screenshot({ path: join(dir, 't7-dark.png') });
  if (await reload(popup).isVisible()) await reload(popup).click();
  check('重新加载插件', await popup.evaluate(() => reloads === 1));
  check('追踪面板', await popup.evaluate(() => opened).then((urls) => urls.includes(base + 'options.html')));
  check('弹窗反馈', await popup.evaluate(() => opened).then((urls) => urls.includes(issue)));
  await panel.click('[data-tab=settings]');
  await panel.waitForSelector('#view-settings');
  check('默认值', await panel.evaluate(() => freq.value === '240' && theme.value === 'system' &&
    lang.value === 'auto' && notify.checked && capture.checked));
  check('追踪链接', await panel.evaluate(() => {
    const form = document.querySelector('form[data-ids=elsevier]');
    return form.elements.links.placeholder.includes('authorhub') && form.querySelector('[data-submit]').textContent.trim();
  }));
  await panel.click('#sendReport');
  await panel.click('#footer [data-panel="#feedback"]');
  check('设置和页脚反馈', await panel.evaluate(() => opened).then((urls) => urls.filter((u) => u === issue).length === 2));
  await panel.evaluate(async () => {
    await new Promise((resolve) => {
      indexedDB.open('submission-tracker-vault').onsuccess = ({ target }) => { target.result.close(); resolve(); };
    });
    window.reads = 0;
    for (const area of [chrome.storage.local, chrome.storage.session]) {
      area.get = () => { reads++; return new Promise(() => {}); };
    }
  });
  panel.once('dialog', (d) => d.dismiss());
  await panel.click('#clearAll');
  check('取消清除', await sw.evaluate(async () => (await chrome.storage.local.get('items')).items.demo));
  panel.once('dialog', (d) => d.accept());
  await panel.click('#clearAll');
  await panel.waitForFunction(() => reloads, null, { timeout: 2000 }).catch(() => {});
  check('清除不读取并重载', await panel.evaluate(() => !reads && reloads === 1));
  check('清除本地和会话存储', await sw.evaluate(async () => !(await chrome.storage.local.get('items')).items &&
    !(await chrome.storage.session.get('demo')).demo));
  check('删除账号数据库', await panel.evaluate(async () => !(await indexedDB.databases()).some((db) => db.name === 'submission-tracker-vault')));
  assert.deepEqual([...failures, ...errors], []);
  console.log(`✓ 后台无响应和报错、默认设置、面板和反馈、单键故障、账号库超时 ${ms} ms、免读取清除，截图 ${dir}/t7-{light,dark}.png`);
}
