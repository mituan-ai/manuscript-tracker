import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// 独立的一次性浏览器配置，避免故意挂起的请求影响其他用例。所有外部链接只记录地址。
export async function harden(ctx, waitUntil) {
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
      window.closes = 0;
      window.panelMessages = 0;
      window.close = () => closes++;
      const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async (opts) => {
        opened.push(opts.url);
        if (opts.url.startsWith(chrome.runtime.getURL('ui/'))) return create(opts);
      };
      chrome.runtime.reload = () => reloads++;
      chrome.runtime.sendMessage = async ({ type }) => {
        if (type === 'ui:openPanel') panelMessages++;
        if (type === 'ui:saveCred') return new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 15000));
        if (fault === 'reject') throw new Error('offline');
        return new Promise(() => {});
      };
    }, fault);
    await p.goto(base + path);
    return p;
  };
  const popup = await page('popup.html', 'hang', 'light');
  // 首次安装会异步打开欢迎页。若只关此刻可见的页面，稍后出现的欢迎页会被首次点击复用。
  const panelTabs = async (url) => {
    let ids;
    await waitUntil(async () => {
      ids = await popup.evaluate(async (url) => {
        const tabs = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
        return tabs.filter((c) => c.documentUrl === url).map((c) => c.tabId);
      }, url);
      return ids.length;
    }, () => `未找到面板文档 ${url}`, 4000);
    return ids;
  };
  const [welcome] = await panelTabs(base + 'options.html#welcome');
  await popup.evaluate((id) => chrome.tabs.remove(id), welcome);
  for (const p of ctx.pages()) if (p !== popup) await p.close();
  const issue = 'https://github.com/mituan-ai/manuscript-tracker/issues/new/choose';
  const failures = [];
  const check = (label, ok) => { if (!ok) failures.push(label); };
  // 在第一次查询返回前连点两次，随后再单击验证复用和激活。
  for (const n of [2, 3]) {
    await popup.bringToFront();
    if (n === 2) await popup.locator('#panel').evaluate((button) => { button.click(); button.click(); });
    else await popup.click('#panel');
    // 面板激活后，弹窗标签页可能不再出动画帧。让 Node 轮询，避免 waitForFunction 等不到下一帧。
    let calls;
    await waitUntil(async () => {
      calls = await popup.evaluate(() => ({ closes, creates: opened.length }));
      return calls.closes === n;
    }, () => `点击面板 ${n} 次，window.close ${calls.closes} 次，tabs.create ${calls.creates} 次。${errors.join(' ')}`, 4000);
    // tabs.create 返回时页面可能还没加载。等面板文档出现，再用标签页编号核对是否激活。
    const panels = await panelTabs(base + 'options.html');
    const active = await popup.evaluate((ids) => Promise.all(ids.map(async (id) => (await chrome.tabs.get(id)).active)), panels);
    check(`第${n}次点击面板`, active.length === 1 && active[0]);
  }
  await popup.click('#footer [data-panel="#feedback"]');
  for (const p of ctx.pages()) if (p !== popup) await p.close();
  const panel = await page('options.html', 'hang', 'dark');
  const rejected = await page('options.html#settings', 'reject', 'light');
  // 提交真实表单，只替换后台响应。等待期间不应出现失败提示。
  await rejected.evaluate(() => {
    const form = document.querySelector('form[data-id=scholarone]');
    form.elements.username.value = 'demo';
    form.elements.password.value = 'example';
    form.requestSubmit();
  });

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

  const reload = (p) => p.getByRole('button', { name: '重新加载扩展' });
  for (const [name, p] of [['弹窗', popup], ['面板', panel], ['后台报错', rejected]]) {
    await reload(p).waitFor({ timeout: 6000 }).catch(() => {});
    const body = await p.innerText('body');
    check(name, body.includes('读取不到扩展数据') && !body.includes('加载中') && await reload(p).isVisible());
  }
  const dir = process.env.TRACKER_SCREENSHOTS || tmpdir();
  await popup.locator('body').screenshot({ path: join(dir, 't7-light.png') });
  await panel.screenshot({ path: join(dir, 't7-dark.png') });
  if (await reload(popup).isVisible()) await reload(popup).click();
  check('重新加载扩展', await popup.evaluate(() => reloads === 1));
  check('追踪面板和反馈不请求后台开页', await popup.evaluate(() => panelMessages === 0));
  check('追踪面板只创建一次', await popup.evaluate(() => opened).then((urls) => urls.filter((u) => u === base + 'options.html').length === 1));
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
  await rejected.waitForSelector('#toast', { state: 'attached', timeout: 7000 });
  check('排队 15 秒保存成功', (await rejected.textContent('#toast')).includes('已保存'));
  assert.deepEqual([...failures, ...errors], []);
  console.log('✓ 保存账号等 15 秒后仍提示成功，弹窗连点两次再单击只创建一个面板，面板和反馈均未请求后台开页');
  console.log(`✓ 后台无响应和报错、默认设置、面板和反馈、单键故障、账号库超时 ${ms} ms、免读取清除，截图 ${dir}/t7-{light,dark}.png`);
}
