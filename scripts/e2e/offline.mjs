// 使用一次性配置，不读开发浏览器的账号。外部域名不可解析，投稿接口用虚构数据。
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { cleanSettings, openBackup } from '../../lib/backup.js';
import { readNotes } from '../../adapters/openreview.js';
import { readDashboard } from '../../adapters/tandf.js';
import { naturePage } from '../../test/nature-page.mjs';
import { authorPage, revision, site as cbptSite, submitted } from '../../test/cbpt-page.mjs';
import { peerj } from './peerj.mjs';
import { ame } from './ame.mjs';
import { dove } from './dove.mjs';
import { spie } from './spie.mjs';
import { editorialSystem } from './editorialsystem.mjs';
import { sciCloud } from './scicloud.mjs';
import { accountUI, manualOwners, scholarDiscovery, scholarDots } from './accounts.mjs';
import { cookiesRoundTrip } from './rotation.mjs';
import { classicEm } from './em-classic.mjs';
import { harden } from './harden.mjs';
import { ojs } from './ojs.mjs';
import { journalXClassic } from './journalx-classic.mjs';
import { verification, journalPopup } from './verification.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
// 与 browser.sh 一样，优先使用当前版本，缺失时可复用已安装的 Chrome for Testing。
function browserPath() {
  const preferred = process.env.CHROME_BIN || chromium.executablePath();
  if (process.env.CHROME_BIN || existsSync(preferred)) return preferred;
  const cache = dirname(dirname(dirname(preferred)));
  const binary = relative(dirname(dirname(preferred)), preferred);
  if (existsSync(cache)) {
    const versions = readdirSync(cache).filter((name) => /^chromium-\d+$/.test(name)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const name of versions) if (existsSync(join(cache, name, binary))) return join(cache, name, binary);
  }
  throw new Error('请安装 Chrome for Testing 或设置 CHROME_BIN');
}
// 在一次性副本里预授 ACS、Frontiers、EasyChair、Inderscience、Editorial System、Dove、PeerJ、Science 和 CONNECT 权限，让浏览器实际注入登录脚本、分发带网址的标签页事件。
const extension = mkdtempSync(join(tmpdir(), 'tracker-offline-'));
let ctx;
try {
  for (const name of ['_locales', 'adapters', 'background.js', 'content', 'icons', 'lib', 'offscreen.html', 'offscreen.js', 'ui'])
    cpSync(join(root, name), join(extension, name), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  manifest.host_permissions.push('https://publish.acs.org/*', 'https://login.acs.org/*', 'https://*.scienceconnect.io/*');
  const frontiersOrigins = ['https://myfrontiers.frontiersin.org/*', 'https://ebhub-api.frontiersin.org/*', 'https://www.frontiersin.org/*'];
  const inderscienceOrigins = ['https://www.indersciencesubmissions.com/*', 'https://indersciencesubmissions.com/*'];
  manifest.host_permissions.push(...frontiersOrigins, 'https://easychair.org/*', ...inderscienceOrigins);
  manifest.host_permissions.push('https://cts.sciencemag.org/*', 'https://www.editorialsystem.com/*');
  manifest.host_permissions.push('https://journals.example/*', 'https://www.dovepress.com/*', 'https://peerj.com/*');
  manifest.host_permissions.push('https://authorhub.spie.org/*', 'https://oauth.spie.org/*');
  manifest.host_permissions.push('https://*.amegroups.org/*', 'https://auth.amegroups.cn/*');
  manifest.host_permissions.push('https://' + cbptSite + '/*');
  writeFileSync(join(extension, 'manifest.json'), JSON.stringify(manifest));
  const launch = () => chromium.launchPersistentContext('', {
    headless: true, executablePath: browserPath(),
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension, '--host-resolver-rules=MAP * ~NOTFOUND', '--no-proxy-server'],
  });
  // 在 Node 端等待异步检查完成，避免把尚未兑现的 Promise 当成真值。
  const waitUntil = async (check, message, timeout = 6000) => {
    const deadline = Date.now() + timeout;
    while (!(await check())) {
      if (Date.now() >= deadline) throw new Error(message());
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  ctx = await launch();
  await harden(ctx, waitUntil);
  await ctx.close();
  ctx = await launch();
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  // Playwright 的 ctx.route 拦不到未选中标签页里由浏览器或页面发起的导航（新开、跨站跳转都会落到 chrome-error，无头、有界面都一样，AutoDL 实测），
  // 由 Playwright 自己发起的导航能拦到。落到错误页时取出原地址重新打开一次；同一地址再失败（route 主动 abort）就不再试。
  // 真浏览器走真实网络，无此问题：后台标签页在 Windows 专用 Chrome 实测正常加载。
  ctx.on('page', (page) => {
    const tried = new Set();
    const reopen = async () => {
      if (!page.url().startsWith('chrome-error://')) return;
      const cdp = await ctx.newCDPSession(page).catch(() => null);
      const history = await cdp?.send('Page.getNavigationHistory').catch(() => null);
      await cdp?.detach().catch(() => {});
      const url = history?.entries[history.currentIndex]?.url;
      if (!url || url.startsWith('chrome-error://') || tried.has(url)) return;
      tried.add(url);
      await page.goto(url).catch(() => {});
    };
    page.on('framenavigated', (frame) => frame === page.mainFrame() && reopen());
    page.waitForLoadState('domcontentloaded').then(reopen, () => {});
  });
  const base = new URL('ui/', sw.url()).href;
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => { errors.push(e.message); console.error(e.message); });
  p.setDefaultTimeout(6000);
  const send = (type, data = {}) => p.evaluate((m) => chrome.runtime.sendMessage(m), { type: 'ui:' + type, ...data });
  const idle = async (timeout) => {
    let running;
    await waitUntil(async () => {
      ({ running } = await send('state'));
      return !running.length;
    }, () => `查询未结束：${running.join(', ')}`, timeout);
  };
  const open = async (hash) => {
    await p.goto(base + 'options.html#' + hash);
    // 只改 hash 时页面不重载，等 hashchange 里的 route() 切好页签再往下断言
    const tab = hash.startsWith('accounts') ? 'accounts' : hash === 'settings' || hash === 'feedback' ? 'settings' : 'manuscripts';
    await p.waitForSelector(`#tabs button.on[data-tab="${tab}"]`);
  };
  // 首次安装会打开欢迎页，可能复用刚开的面板标签；等它打开后再切到设置
  await waitUntil(() => ctx.pages().some((x) => x.url().endsWith('/ui/options.html#welcome')), () => '首次安装没打开欢迎页');
  await open('settings');
  for (const tab of ctx.pages()) if (tab !== p) await tab.close();
  await sw.evaluate(async () => {
    await chrome.alarms.clearAll();
    globalThis.fetch = async (url) => new Response(JSON.stringify(url.includes('tracker/')
      ? { PubdNumber: 'DEMO-123', JournalName: 'Demo', Status: 3 } : { stage: 0 }), { headers: { 'Content-Type': 'application/json' } });
  });
  const project = 'https://github.com/mituan-ai/manuscript-tracker';
  const projectLink = `a[href="${project}"]`;
  {
    const github = p.locator('#footer ' + projectLink);
    const zh = await p.locator('html').getAttribute('data-lang') === 'zh';
    const chromeReview = 'https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo/reviews';
    const edgeReview = 'https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd';
    const sentence = zh ? '觉得好用？请您支持！' : 'Like it? Pleasesupport us!';
    assert.equal(await github.innerText(), 'GitHub');
    const before = await sw.evaluate(async () => {
      const saved = await chrome.storage.local.get(['items', 'settings']);
      const key = 'mdpi:demo';
      await chrome.storage.local.set({ items: { [key]: { key, platform: 'mdpi', venue: 'Demo', manuscriptId: 'DEMO', status: 'Under Review' } } });
      return saved;
    });
    const restore = (keys) => sw.evaluate(async ([saved, keys]) => {
      await chrome.storage.local.remove(keys.filter((k) => !(k in saved)));
      await chrome.storage.local.set(Object.fromEntries(keys.filter((k) => k in saved).map((k) => [k, saved[k]])));
    }, [before, keys]);
    // 「觉得好用？请您 [商店五星] [GitHub Star] 支持！」：稿件页在筛选页签那行右侧，开发版也显示，顶栏不动
    const askLinks = (page) => page.$$eval('#ask a.ask-go', (as) => as.map((a) => [a.getAttribute('href'), a.title, a.innerText.trim(), a.querySelector('img')?.getAttribute('src') || '']));
    const sameRow = async (page, a, b) => {
      const [x, y] = await Promise.all([a, b].map((sel) => page.locator(sel).first().boundingBox()));
      return Math.abs(x.y + x.height / 2 - (y.y + y.height / 2)) < 8;
    };
    const tidy = (page, ...bars) => page.evaluate((bars) => bars.every((bar) => [...document.querySelectorAll(bar)].every((el) => el.scrollWidth <= el.clientWidth)), bars);
    await open('manuscripts');
    await p.waitForSelector('#ask:not([hidden])');
    assert.deepEqual(await askLinks(p), [
      [chromeReview, zh ? '去 Chrome 商店好评' : 'Rate on the Chrome Web Store', '', 'browsers/chrome.svg'],
      [project, zh ? 'GitHub 点 Star' : 'Star on GitHub', '', ''],
    ]);
    assert.equal(await p.textContent('#ask'), sentence);
    assert.equal(await p.locator('#ask .stars .st').count(), 5);
    assert.equal(await p.locator('.bar #ask').count(), 0, '不在顶栏');
    assert.ok(await p.$eval('#ask', (el) => el.parentElement.classList.contains('filters')) && await sameRow(p, '#filterBtns button', '#ask'));
    assert.ok(await p.$eval('#checked', (el) => getComputedStyle(el).display !== 'none') && await tidy(p, '.bar .wrap', '.filters'));
    // 放不下时整块挪到页签下面一行，文字不藏
    for (const width of [800, 560, 360]) {
      await p.setViewportSize({ width, height: 720 });
      await waitUntil(() => tidy(p, '.bar .wrap', '.filters'), () => `${width}px 被挤乱`);
      assert.equal(await p.textContent('#ask'), sentence);
      assert.equal(await p.locator('#ask a.ask-go:visible').count(), 2);
      const own = await p.$eval('#ask', (el) => el.classList.contains('own-row'));
      assert.ok(own ? await p.$eval('#ask', (el) => el.parentElement.id === 'dash') : await sameRow(p, '#filterBtns button', '#ask'), `${width}px`);
    }
    assert.ok(await p.$eval('#ask', (el) => el.classList.contains('own-row')), '360px 单独一行');
    await p.setViewportSize({ width: 1280, height: 720 });
    await waitUntil(() => p.$eval('#ask', (el) => el.parentElement.classList.contains('filters')), () => '宽屏放回页签行');
    // 弹出小窗：放在统计那行，放不下时在统计下面一行；标题栏不动
    const popup = await ctx.newPage();
    await popup.goto(base + 'popup.html');
    await popup.waitForSelector('#ask:not([hidden])');
    assert.deepEqual(await askLinks(popup), await askLinks(p));
    assert.equal(await popup.textContent('#ask'), sentence);
    assert.equal(await popup.locator('.top #ask').count(), 0);
    const pageNames = zh ? ['投稿追踪', '审稿追踪'] : ['Submissions', 'Reviews'];
    const checkSingle = async () => {
      assert.deepEqual(await popup.locator('.top #switcher > :visible').allInnerTexts(), [pageNames[0]]);
      assert.equal(await popup.locator('.top .product, #pages, #reviews, #switcher button, #switcher [aria-pressed]').count(), 0);
      assert.ok(await popup.$$eval('#switcher, #switcher *', (els) => els.every((el) =>
        el.tabIndex < 0 && !el.onclick && !el.hasAttribute('role') && getComputedStyle(el).cursor !== 'pointer')), '单段标题不可点');
      assert.equal(await popup.$eval('#switcher', (el) => getComputedStyle(el, '::before').left), '0px');
    };
    await checkSingle();
    // 刚装好还没查过时「几分钟前查询」是空的，只看它没被藏
    assert.ok(await popup.$eval('#sumWhen', (el) => getComputedStyle(el).display !== 'none'), '查询时间不藏');
    assert.ok(await tidy(popup, '.top', '#summary'), '小窗标题栏和统计行不溢出');
    assert.ok(await popup.$eval('#ask', (el) => el.parentElement.id === 'summary' || (el.classList.contains('own-row') && el.previousElementSibling?.id === 'summary')));
    assert.equal(await p.locator('#ask a.ask-go[data-ask="github"] svg.gst').count(), 1, 'GitHub 用自己的空心星');
    assert.equal(await p.locator('#ask a.ask-go[data-ask="github"] .st').count(), 0);
    // Edge 商店装的用 Edge 图标；点一个只藏一个（两页共用），两个都点过整句收起
    const panel = await ctx.newPage();
    await panel.addInitScript(() => {
      const manifest = chrome.runtime.getManifest();
      chrome.runtime.getManifest = () => ({ ...manifest, update_url: 'https://edge.microsoft.com/extensionwebstorebase/v1/crx' });
    });
    await panel.goto(base + 'options.html');
    await panel.waitForSelector('#ask:not([hidden])');
    assert.deepEqual((await askLinks(panel))[0], [edgeReview, zh ? '去 Edge 商店好评' : 'Rate on Edge Add-ons', '', 'browsers/edge.svg']);
    const clickOpen = async (selector, url) => {
      const [tab] = await Promise.all([ctx.waitForEvent('page'), panel.click(selector)]);
      await waitUntil(() => tab.url().startsWith(url) || tab.url().startsWith('chrome-error://'), () => tab.url());
      await tab.close();
    };
    await clickOpen('#ask a.ask-go[data-ask="store"]', edgeReview);
    assert.ok(await panel.isVisible('#ask') && await panel.isHidden('#ask [data-ask="store"]') && await panel.isVisible('#ask [data-ask="github"]'), '点商店只藏商店');
    await waitUntil(async () => (await send('state')).settings.ratedStore === true, () => '未记住点过商店');
    await popup.waitForSelector('#ask [data-ask="store"]', { state: 'hidden' });
    assert.ok(await popup.isVisible('#ask [data-ask="github"]'));
    await clickOpen('#ask a.ask-go[data-ask="github"]', project);
    assert.ok(await panel.isHidden('#ask'), '两个都点过整句收起');
    await waitUntil(async () => (await send('state')).settings.starredGithub === true, () => '未记住点过 GitHub');
    await popup.waitForSelector('#ask', { state: 'hidden' });
    await panel.reload();
    await panel.waitForSelector('.ms[data-key="mdpi:demo"]');
    assert.ok(await panel.isHidden('#ask'));
    const backup = await openBackup((await send('exportBackup', { password: 'sample-123' })).text, 'sample-123');
    assert.ok(backup.settings.ratedStore && backup.settings.starredGithub && !('rate' in backup));
    // 恢复后点 × 也一样收起
    await restore(['settings']);
    await panel.reload();
    await panel.waitForSelector('#ask:not([hidden])');
    await panel.click('#ask .ask-x');
    assert.ok(await panel.isHidden('#ask'));
    await waitUntil(async () => (await send('state')).settings.ratePrompted === true, () => '未记住点了 ×');
    await open('settings');
    assert.ok(!await p.isChecked('#reviews'));
    await checkSingle();
    const measure = async () => ({
      ...await popup.locator('#switcher').boundingBox(),
      textLeft: (await popup.locator('#switcher [data-l]:visible').first().boundingBox()).x,
      headerHeight: (await popup.locator('.top').boundingBox()).height,
    });
    const single = await measure();
    assert.equal(await p.getAttribute('#reviews', 'aria-label'), zh ? '审稿追踪' : 'Reviews');
    await p.hover('[aria-describedby=reviewsTip]');
    assert.equal(await p.innerText('#reviewsTip'), zh ? '测试中，限 ScholarOne、经典版 Editorial Manager 和 Elsevier Reviewer Hub。' : 'In testing for ScholarOne, classic Editorial Manager and Elsevier Reviewer Hub.');
    await p.click('label:has(#reviews)');
    await waitUntil(async () => (await send('state')).settings.reviews, () => '未开启审稿追踪');
    await popup.waitForSelector('#submissions:not([inert]) #list .ms');
    assert.deepEqual(await popup.locator('.top #switcher button').allInnerTexts(), pageNames);
    assert.deepEqual(await popup.$$eval('#pages > div', (pages) => pages.map((page) => page.getAttribute('aria-label'))), pageNames);
    assert.equal(await popup.locator('.top .product').count(), 0);
    const capsule = await measure();
    for (const key of ['x', 'y', 'height', 'textLeft', 'headerHeight'])
      assert.ok(Math.abs(single[key] - capsule[key]) <= .5, `胶囊 ${key} 从 ${single[key]} 变为 ${capsule[key]}`);
    assert.ok(Math.abs(single.width - (await popup.locator('#switcher button').first().boundingBox()).width) <= .5);
    assert.ok(capsule.height <= 26 && (await popup.locator('#refresh').boundingBox()).x - capsule.x - capsule.width >= 10);
    await popup.click('#switcher [aria-controls=reviews]');
    await popup.waitForSelector('#reviews:not([inert]) .empty');
    assert.equal(await popup.innerText('#reviews'), zh ? '暂无审稿任务' : 'No review tasks');
    await popup.click('#switcher [aria-controls=submissions]');
    await popup.waitForSelector('#submissions:not([inert]) #list .ms');
    const url = 'https://mc.manuscriptcentral.com/demo';
    await sw.evaluate((url) => chrome.storage.local.set({ reviews: { demo: { at: Date.now(), tasks: [
      { journal: 'Long journal name '.repeat(6), id: 'TII-26-1234.R1', revision: true, due: new Date().setDate(new Date().getDate() - 2), invited: false, url },
    ] } } }), url);
    await popup.click('#switcher [aria-controls=reviews]');
    await popup.waitForSelector('#reviews:not([inert]) .overdue');
    assert.ok(await popup.$eval('#pages', (el) => Math.abs(el.scrollLeft - el.clientWidth) < 1), '审稿页已滑到窗口内');
    assert.equal(await popup.getAttribute('#reviews a', 'href'), url);
    assert.deepEqual(await popup.locator('#reviews a span').allInnerTexts(), ['TII', 'TII-26-1234.R1', zh ? '再审' : 'Re-review', zh ? '逾期 2 天' : '2 days overdue']);
    assert.ok(await tidy(popup, '#reviews a') && await popup.isVisible('#list .ms'));
    await p.click('label:has(#reviews)');
    await popup.waitForSelector('#pages', { state: 'detached' });
    await checkSingle();
    assert.deepEqual(await measure(), single);
    assert.ok(await popup.isVisible('#list .ms'));
    assert.deepEqual(await sw.evaluate(() => chrome.storage.local.get('reviews')), {});
    await Promise.all([panel.close(), popup.close()]);
    await restore(['items', 'settings']);
    await open('settings');
    console.log('✓ 「觉得好用？请您…支持！」在稿件页筛选行和小窗统计行，放不下整块换行不藏字，顶栏不动；点一个藏一个，都点过或点 × 整句收起，两页共用并写入备份');
  }
  await scholarDiscovery({ ctx, sw, p, send, idle, waitUntil });
  await verification({ ctx, sw, send, waitUntil, idle });
  await scholarDots({ p, sw, send, open, idle, waitUntil });
  await accountUI({ p, sw, send, open, idle, waitUntil });
  await cookiesRoundTrip(p);
  await manualOwners({ ctx, sw, p, send, waitUntil, idle });
  assert.ok(await p.isHidden('#removedItems'));
  await sw.evaluate(async () => {
    const key = 'web:demo:STOP';
    const row = { key, platform: 'web', status: 'Submitted', manuscriptId: 'STOP', venue: 'Demo' };
    await chrome.storage.local.set({ items: { [key]: row } });
  });
  await open('all');
  await p.click('.ms[data-key="web:demo:STOP"]');
  assert.equal(await p.locator('[data-stop]').count(), 1);
  assert.equal(await p.locator('.ms [data-delete], .ms [data-account]').count(), 0);
  await p.click('[data-stop]');
  await p.waitForSelector('.ms[data-key="web:demo:STOP"]', { state: 'detached' });
  // 不再追踪只是移到设置页最下方，可以恢复，不弹确认框，提示去哪里恢复。
  assert.match(await p.innerText('#toast'), /设置页最下方恢复|bottom of Settings/);
  const removedBackup = await send('exportBackup', { password: 'sample-123' });
  await sw.evaluate(() => chrome.storage.local.remove('removedItems'));
  assert.ok((await send('importBackup', { password: 'sample-123', text: removedBackup.text })).ok);
  await idle();
  await open('settings');
  await p.click('#removedItems summary');
  assert.match(await p.innerText('#removedItems'), /STOP/);
  await p.click('[data-restore]');
  await p.waitForSelector('#removedItems', { state: 'hidden' });
  assert.equal((await send('state')).items['web:demo:STOP'].status, 'Submitted');
  await sw.evaluate(() => chrome.storage.local.remove('items'));
  console.log('✓ 单账号详情仅增加不再追踪，提示恢复位置，设置按需显示，备份后逐篇恢复');
  await ojs({ ctx, sw, send, waitUntil, idle });
  await journalXClassic({ ctx, sw, p, base, send, waitUntil, idle });
  {
    await p.goto(base + 'popup.html');
    await p.evaluate(async () => {
      chrome.tabs.query = async () => [{ id: 1, url: 'https://edas.info/index.php' }];
      chrome.permissions.contains = async () => false;
      chrome.permissions.request = async ({ origins }) => { globalThis.requested = origins; return false; };
      await import('./popup.js?edas');
    });
    assert.match(await p.innerText('#hereSession'), /^(连接|Connect) EDAS$/);
    await p.click('#hereSession');
    await p.waitForSelector('#here .slim');
    assert.deepEqual(await p.evaluate(() => globalThis.requested), ['https://edas.info/*']);
    assert.ok(!(await send('state')).sessions.edas);
    await open('settings');
    console.log('✓ EDAS 小窗仅申请本站访问权限，拒绝后不连接');
  }
  {
    const origin = 'https://www.thno.org';
    await p.goto(base + 'popup.html');
    await p.evaluate(async (origin) => {
      chrome.tabs.query = async () => [{ id: 1, url: origin + '/ms/userlogin' }];
      chrome.permissions.request = async ({ origins }) => { globalThis.requested = origins; return false; };
      globalThis.fetch = async (url) => Object.defineProperty(new Response(
        '<h2>Manuscript ID 900001z</h2>Article type: Research<br>Title: Offline study<br>Authors: Example<br>Status: 900001z (valid)<br>Received on 2025-3-7'
      ), 'url', { value: url });
      chrome.scripting.executeScript = async ({ func, args }) => [{ result: await func(...args) }];
      await import('./popup.js?ivyspring');
    }, origin);
    await p.waitForSelector('#hereAdd');
    assert.equal(await p.inputValue('#hereJournal'), 'Theranostics');
    assert.match(await p.innerText('#here'), /验证码|CAPTCHA/);
    await p.click('#hereAdd');
    await p.waitForSelector('#here .slim');
    assert.deepEqual(await p.evaluate(() => globalThis.requested), [origin + '/*']);
    const state = await send('state');
    assert.equal(state.items['web:thno.org:900001z'].url, origin + '/ms/status');
    assert.equal(state.web.find((w) => w.site === 'thno.org').granted, false);
    await send('webRemove', { site: 'thno.org' });
    await open('settings');
    console.log('✓ Ivyspring 从账号页读取状态页，只申请当前刊权限，拒绝后仅手动更新');
  }
  {
    const site = 'journals.example';
    const url = 'https://' + site + '/userInfo/author/newManus?version=123';
    const tab = await ctx.newPage();
    await tab.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8',
      body: '<p class="head_p">示例学报</p><li onclick="menuSwitch(\'userInfo/author/handlingManus\')">正处理稿件</li>' }));
    await tab.goto(url);
    const id = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, url);
    await sw.evaluate(() => {
      globalThis.beforeJournalX = globalThis.fetch;
      globalThis.fetch = async (url) => {
        const rows = url.endsWith('/userInfo/author/handlingManuList?order=asc&offset=0&limit=10') ? [{ manuId: 42, manuNumber: 'J-42', phaseName: '外审', titleCnDisplay: '样稿' }] : [];
        return Object.defineProperty(Response.json({ code: 200, total: rows.length, rows }), 'url', { value: url });
      };
    });
    await p.goto(base + 'popup.html');
    await p.evaluate(async (tab) => {
      chrome.tabs.query = async () => [tab];
      await import('./popup.js?journalx');
    }, { id, url });
    await p.waitForSelector('#hereAdd');
    assert.match(await p.innerText('#here'), /验证码|CAPTCHA/);
    assert.equal(await p.inputValue('#hereJournal'), '示例学报');
    await p.click('#hereAdd');
    await p.waitForSelector('#here .slim');
    await idle();
    const state = await send('state');
    assert.equal(state.web.find((w) => w.site === site).url, 'https://' + site + '/userInfo/common/userMain');
    assert.equal(state.items['web:' + site + ':42'].status, '外审');
    await sw.evaluate(() => { globalThis.fetch = globalThis.beforeJournalX; delete globalThis.beforeJournalX; });
    await tab.close();
    await send('webRemove', { site });
    console.log('✓ JournalX3 从作者文件夹连接后按本刊接口自动读取');
  }
  {
    const tab = await ctx.newPage();
    const pages = { [submitted]: authorPage([['DEMO-1', '外审专家审回']]), [revision]: authorPage([['DEMO-2', '退改']], 1, '待修改稿件') };
    await tab.route('https://' + cbptSite + '/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: pages[route.request().url()] }));
    await tab.goto(submitted);
    const id = await sw.evaluate(async (url) => (await chrome.tabs.query({ url })).at(0).id, submitted);
    await p.goto(base + 'popup.html');
    await p.evaluate(async (tab) => {
      chrome.tabs.query = async () => [tab];
      await import('./popup.js?cbpt');
    }, { id, url: submitted });
    await p.waitForSelector('#hereAdd');
    assert.equal(await p.inputValue('#hereJournal'), '示例学报');
    await p.click('#hereAdd');
    await p.waitForSelector('#here .slim');
    const statuses = async () => Object.values((await send('state')).items).filter((it) => it.site === cbptSite).map((it) => it.status).sort();
    assert.deepEqual(await statuses(), ['外审专家审回', '退改']);
    await sw.evaluate((pages) => {
      globalThis.beforeCbpt = globalThis.fetch;
      globalThis.fetch = async (url) => Object.defineProperty(new Response(pages[url]), 'url', { value: url });
    }, { ...pages, [submitted]: authorPage([['DEMO-1', '等待责编处理']]) });
    await send('refresh', { id: 'web' });
    await idle();
    assert.deepEqual(await statuses(), ['等待责编处理', '退改']);
    pages[submitted] = authorPage([['DEMO-1', '终审']]);
    await tab.reload();
    await waitUntil(async () => (await statuses()).includes('终审'), () => '腾云重开列表未更新');
    assert.deepEqual(await statuses(), ['终审', '退改']);
    await sw.evaluate(() => { globalThis.fetch = globalThis.beforeCbpt; delete globalThis.beforeCbpt; });
    await tab.close();
    await send('webRemove', { site: cbptSite });
    await open('settings');
    console.log('✓ 知网腾云弹窗合并已投稿件和待修改稿件，后台重读更新状态');
  }
  await classicEm({ ctx, sw, p, open, send, waitUntil, idle });
  // 新版 EM 同域的旧作者菜单仍走通用识别。这里让浏览器实际分发标签页事件、注入登录脚本。
  const emSite = 'https://submit.editorialmanager.com';
  const emHome = emSite + '/DEMO';
  const emBoard = emSite + '/DEMO/submissions';
  const emApi = 'https://core.submit.editorialmanager.com/core/v1/user/';
  const emId = 'https://id.editorialmanager.com';
  const draft = { id: 'draft', journal: 'DEMO', status: 'INIT', submittedTime: null, metadata: null };
  const emPaper = { id: 'paper', journal: 'OTHER', journalTitle: 'Other journal', status: 'SUBMITTED',
    submittedTime: '2026-05-02T13:00:00Z', updatedTime: '2026-05-03T10:00:00Z',
    emStatus: 'Under Review', emNumber: 'OTHER-D-26-00123', metadata: { title: 'An example paper' } };
  await sw.evaluate(({ api, draft }) => {
    const fetch = globalThis.fetch;
    globalThis.em = { calls: [], signedIn: false, rows: [draft] };
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(api)) return fetch(url, opts);
      const path = url.slice(api.length);
      em.calls.push([path, opts.method, opts.credentials]);
      if (!em.signedIn) return new Response('{}', { status: 401 });
      if (path === 'session/DEMO') return Response.json({ userId: 'private-user', emails: ['private@example.invalid'] });
      if (path === 'submissions') return Response.json(em.rows);
      return new Response('', { status: 404 });
    };
    const create = chrome.tabs.create.bind(chrome.tabs);
    chrome.tabs.create = (opts) => {
      if (opts.url?.startsWith('https://submit.editorialmanager.com/')) em.tab = [opts.url, opts.active];
      return create(opts);
    };
  }, { api: emApi, draft });
  await ctx.route(emBoard, (route) => route.fulfill({ contentType: 'text/html', body: '<main>Submissions</main>' }));
  let homeVisits = 0;
  await ctx.route(emHome, (route) => {
    homeVisits++;
    return route.fulfill({ contentType: 'text/html', body: '<main>Journal</main>' });
  });
  const emTab = await ctx.newPage();
  await emTab.goto(emHome);
  await emTab.goto(emBoard);
  await waitUntil(() => sw.evaluate(() => em.calls.length > 0), () => '未检查 EM 登录状态');
  assert.equal((await send('state')).sessions.emsubmit, null);
  await sw.evaluate(() => { em.signedIn = true; });
  await emTab.evaluate(() => history.pushState({}, '', '?ready'));
  await waitUntil(async () => (await send('state')).platforms.emsubmit?.status === 'ok', () => 'EM 登录后没有自动连接');
  assert.equal((await send('state')).platforms.emsubmit.count, 0);
  assert.deepEqual(await sw.evaluate(() => em.calls), [
    ['session/DEMO', 'GET', 'include'], ['session/DEMO', 'GET', 'include'], ['submissions', 'GET', 'include'],
  ]);
  assert.ok((await send('session', { id: 'emsubmit', connect: false })).ok);
  await emTab.goto(emBoard);
  await emTab.close();
  assert.equal((await send('state')).sessions.emsubmit, null);
  await sw.evaluate((paper) => em.rows.push(paper), emPaper);
  await p.goto(base + 'popup.html');
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-emsubmit');
  }, emBoard);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [[emSite + '/*', 'https://core.submit.editorialmanager.com/*', emId + '/*']]);
  const emState = await send('state');
  assert.equal(emState.platforms.emsubmit.count, 1);
  assert.equal(emState.items['emsubmit:paper'].url, emSite + '/OTHER/submissions');
  assert.equal(emState.items['emsubmit:paper'].status, 'Under Review');
  assert.doesNotMatch(JSON.stringify(emState), /private-user|private@example|emsubmit:draft/);
  await sw.evaluate(() => {
    for (let i = 0; i < 6; i++) em.rows.push({ ...em.rows[1], id: 'missing-' + i, journal: 'DEMO',
      emNumber: null, journalTitle: 'Demo Journal', metadata: {} });
  });
  await send('refresh', { id: 'emsubmit' });
  await idle();
  const full = await send('state');
  assert.equal(full.platforms.emsubmit.count, 7);
  await sw.evaluate(() => { em.missing = em.rows.splice(2); });
  await send('refresh', { id: 'emsubmit' });
  await idle();
  const short = await send('state');
  assert.equal(short.platforms.emsubmit.status, 'partial');
  assert.equal(short.platforms.emsubmit.count, 1);
  for (let i = 0; i < 6; i++) {
    const key = 'emsubmit:missing-' + i;
    assert.deepEqual(short.items[key], full.items[key]);
  }
  await sw.evaluate(() => {
    em.missing[0].emUpdatedTime = '2026-05-04T10:00:00Z';
    em.rows.push(...em.missing);
  });
  await send('refresh', { id: 'emsubmit' });
  await idle();
  const resumed = await send('state');
  assert.equal(resumed.platforms.emsubmit.status, 'ok');
  assert.equal(resumed.platforms.emsubmit.count, 7);
  assert.equal(resumed.items['emsubmit:missing-0'].history.length, 2);
  assert.ok(!resumed.items['emsubmit:missing-0'].unseen);
  await open('accounts/elsevier');
  await p.waitForSelector('[data-session=emsubmit] [data-edit]');
  await sw.evaluate(() => { em.signedIn = false; });
  await ctx.route(emId + '/**', (route) => route.fulfill({ contentType: 'text/html', body: '<main>Sign in</main>' }));
  await send('refresh', { id: 'emsubmit' });
  await idle(12000);
  assert.equal((await send('state')).platforms.emsubmit.status, 'need-human');
  assert.deepEqual(await sw.evaluate(() => em.tab), [emBoard, false]);
  // 看板把过期会话送回期刊首页。第一次用已有的 Elsevier 会话，第二次实际走两步填表。
  const redirectHome = () => ctx.route(emBoard, (route) => route.fulfill({
    contentType: 'text/html', body: `<script>location.replace('${emHome}')</script>`,
  }), { times: 1 });
  await redirectHome();
  await ctx.route(emId + '/**', (route) => route.fulfill({
    contentType: 'text/html', body: `<script>location.replace('${emHome}/login-callback')</script>`,
  }), { times: 1 });
  await ctx.route(emHome + '/login-callback', async (route) => {
    await sw.evaluate(() => { em.signedIn = true; });
    return route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${emBoard}')</script>` });
  });
  await send('refresh', { id: 'emsubmit' });
  await idle(12000);
  assert.equal(homeVisits, 2);
  assert.equal((await send('state')).platforms.emsubmit.status, 'ok');
  await sw.evaluate(() => { em.signedIn = false; em.rows[1].emStatus = 'Accepted'; });
  await redirectHome();
  let emLogin;
  await ctx.route(emId + '/**', (route) => {
    emLogin = new URL(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: `<form method="post">
      <input id="bdd-email" type="email"><button id="bdd-elsPrimaryBtn" type="submit">Continue</button>
    </form><script>
      document.querySelector('form').onsubmit = function (e) {
        e.preventDefault();
        if (this.elements[0].value === 'demo@example.invalid')
          this.innerHTML = '<input type="password"><button type="submit">Sign in</button>';
        else if (this.elements[0].value === 'offline-only') location.href = '${emSite}/DEMO/login-callback';
      };
    </script>` });
  });
  assert.ok((await send('saveCred', { id: 'emsubmit', username: 'demo@example.invalid', password: 'offline-only' })).ok);
  await idle(15000);
  assert.equal(homeVisits, 3);
  assert.equal(emLogin.searchParams.get('provider'), 'ELSEVIER');
  assert.equal(emLogin.searchParams.get('redirectUrl'), emSite + '/DEMO/login-callback');
  const renewed = await send('state');
  assert.equal(renewed.platforms.emsubmit.status, 'ok', renewed.platforms.emsubmit.message);
  assert.equal(renewed.items['emsubmit:paper'].status, 'Accepted');
  assert.ok(!ctx.pages().some((tab) => tab.url() === emBoard || tab.url().startsWith(emId)));
  assert.ok((await send('session', { id: 'emsubmit', connect: false })).ok);
  await open('settings');
  console.log('✓ Elsevier 新版投稿会话确认、自动连接、三站授权、跨刊读取、7→1→7 部分读取与恢复、排除草稿、401 回本刊首页后借会话和两步登录');

  // Frontiers 的密码错误只出现在登录接口响应。临时浏览器实际注入两种脚本，站点和接口均离线。
  {
    const board = 'https://myfrontiers.frontiersin.org/overview';
    const login = 'https://www.frontiersin.org/people/login?returnUrl=demo';
    const home = 'https://www.frontiersin.org/';
    const journal = home + 'journals/demo';
    const endpoint = '/api/onboarding-ui/v1/session/login';
    const attempts = [];
    await sw.evaluate((board) => {
      const fetch = globalThis.fetch;
      const create = chrome.tabs.create.bind(chrome.tabs);
      globalThis.fr = { signedIn: false, tabs: [], calls: [] };
      // 只缩短 Frontiers 重查的等待时间，保留浏览器闹钟和后台调度。
      const schedule = fr.schedule = chrome.alarms.create.bind(chrome.alarms);
      chrome.alarms.create = (name, opts) => {
        if (name !== 'soon:frontiers') return schedule(name, opts);
        fr.retryMinutes = opts.delayInMinutes;
        return schedule(name, { when: Date.now() + 500 });
      };
      chrome.tabs.create = (opts) => {
        if (opts.url === board) fr.tabs.push(opts.active);
        return create(opts);
      };
      globalThis.fetch = async (url, opts) => {
        if (url !== 'https://ebhub-api.frontiersin.org/v2/projects') return fetch(url, opts);
        fr.calls.push([opts.method, opts.credentials]);
        if (!fr.signedIn) return new Response('', { status: 401 });
        return Response.json({ total: 3, items: [
          { assignmentType: 'reviewing', manuscriptId: 1, stage: 'submitted' },
          { assignmentType: 'draftSubmission', id: 2, stage: 'inPreparation' },
          { assignmentType: 'authoring', manuscriptId: 3, title: 'Offline paper', journal: 'Demo', stage: 'inInteractiveReview' },
        ] });
      };
    }, board);
    await ctx.route(board, async (route) => await sw.evaluate(() => fr.signedIn)
      ? route.fulfill({ contentType: 'text/html', body: '<main>Overview</main>' })
      : route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${login}')</script>` }));
    for (const url of [home, journal]) await ctx.route(url, (route) => route.fulfill({ contentType: 'text/html', body: '<main>Frontiers</main>' }));
    await ctx.route(login, (route) => route.fulfill({ contentType: 'text/html', body: `<form>
      <input name="emailAddress" type="email"><input name="password" type="password">
      <label><input type="checkbox">Remember me</label><button id="button-login">Log in with email</button>
      </form><script>
        const submit = window.fetch;
        document.querySelector('form').onsubmit = async function (e) {
          e.preventDefault();
          const ok = this.elements[0].value === 'demo@example.invalid' && this.elements[1].value === 'offline-only';
          const r = await submit('${endpoint}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ok, remember: this.elements[2].checked }) });
          if (r.ok) location.replace(this.elements[2].checked ? '${board}' : '#pending');
        };
      </script>` }));
    await ctx.route('https://www.frontiersin.org' + endpoint, async (route) => {
      const data = route.request().postDataJSON();
      attempts.push(data);
      if (!data.ok) return route.fulfill({ status: 412, json: { Code: 6 } });
      await sw.evaluate(() => { fr.signedIn = true; });
      return route.fulfill({ json: {} });
    });
    await p.goto(base + 'popup.html');
    await p.evaluate(async () => {
      chrome.tabs.query = async () => [{ id: 1, url: 'https://review.frontiersin.org/review/demo' }];
      chrome.permissions.contains = async () => false;
      globalThis.requests = [];
      chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
      await import('./popup.js?mock-frontiers');
    });
    await p.click('#hereSession');
    await p.waitForSelector('#here .slim');
    await idle(12000);
    assert.deepEqual(await p.evaluate(() => globalThis.requests), [frontiersOrigins]);
    const expired = (await send('state')).platforms.frontiers;
    assert.equal(expired.status, 'need-human', expired.message);
    assert.match(expired.message, /请登录一次 Frontiers/);
    assert.ok(!expired.tabId && !ctx.pages().some((t) => t.url() === login));
    assert.deepEqual(attempts, []);
    await open('accounts/frontiers');
    await p.waitForSelector('[data-session=frontiers] [data-edit]');
    assert.ok((await send('saveCred', { id: 'frontiers', username: 'demo@example.invalid', password: 'wrong' })).ok);
    await idle(12000);
    const rejected = (await send('state')).platforms.frontiers;
    assert.equal(rejected.status, 'auth-rejected', rejected.message);
    await send('refresh', { id: 'frontiers' });
    await idle();
    assert.deepEqual(attempts, [{ ok: false, remember: true }]);
    const pending = (id) => sw.evaluate(async (id) => Object.entries(await chrome.storage.session.get(null))
      .some(([k, v]) => k.startsWith('capture:') && v.platform === id), id);
    const calls = () => sw.evaluate(() => fr.calls.length);
    const beforeLogin = await calls();
    const manual = await ctx.newPage();
    await manual.goto(login);
    await manual.fill('[name=emailAddress]', 'demo@example.invalid');
    await manual.fill('[name=password]', 'offline-only');
    await manual.click('#button-login');
    // 接口已能读取，但仍在登录页，账号只能暂存。之后模拟实测的首页落点。
    await manual.waitForURL(login + '#pending', { timeout: 6000 });
    await waitUntil(() => pending('frontiers'), () => '未暂存手动提交的 Frontiers 账号');
    assert.equal((await send('state')).creds.creds.frontiers.source, 'manual');
    assert.equal(await calls(), beforeLogin);
    await manual.goto(home);
    await waitUntil(async () => (await send('state')).creds.creds.frontiers?.source === 'captured', () => '未记住手动登录的 Frontiers 账号');
    await waitUntil(async () => (await send('state')).platforms.frontiers.status === 'ok', () => '回到首页后未自动重查 Frontiers', 12000);
    assert.equal(await sw.evaluate(() => fr.retryMinutes), 1);
    assert.ok(await calls() >= beforeLogin + 2); // 确认会话，随后重查
    assert.equal((await send('state')).platforms.frontiers.count, 1);
    await manual.close();
    console.log('✓ Frontiers 留在登录页只暂存，回到官网首页后保存账号，定时重查从 auth-rejected 恢复为 ok');
    await sw.evaluate(() => { chrome.alarms.create = fr.schedule; fr.signedIn = false; });
    await send('refresh', { id: 'frontiers' });
    await idle(12000);
    const result = await send('state');
    assert.equal(result.platforms.frontiers.status, 'ok', result.platforms.frontiers.message);
    assert.equal(result.platforms.frontiers.count, 1);
    assert.equal(result.items['frontiers:3'].status, 'inInteractiveReview');
    assert.ok(!result.items['frontiers:1'] && !result.items['frontiers:2']);
    assert.deepEqual(attempts, [{ ok: false, remember: true }, { ok: true, remember: false }, { ok: true, remember: true }]);
    assert.deepEqual(await sw.evaluate(() => fr.tabs), Array(3).fill(false));
    assert.ok(await sw.evaluate(() => fr.calls.every(([method, credentials]) => method === 'GET' && credentials === 'include')));
    assert.ok(!ctx.pages().some((t) => t.url() === board || t.url() === login));
    // ORCID 在同一标签页直接回到官网，不能靠落点判定成功。
    const orcid = 'https://orcid.org/signin?client_id=APP-4DPEW6SVSNQHKC8G&redirect_uri=https://identityprovider.frontiersin.org/demo';
    await ctx.route(orcid, (route) => route.fulfill({ contentType: 'text/html', body:
      '<input id="username-input"><input type="password" id="password"><button id="signin-button">Sign in</button>' }));
    const tab = await ctx.newPage();
    await tab.goto(orcid);
    await waitUntil(async () => (await send('state')).orcid.used.includes('frontiers'), () => '未识别 Frontiers 的 ORCID 登录');
    await tab.fill('#username-input', 'demo@example.invalid');
    await tab.fill('#password', 'offline-only');
    await tab.click('#signin-button');
    await waitUntil(() => pending('orcid'), () => '未暂存 ORCID 账号');
    const beforeReturn = await calls();
    await sw.evaluate(() => { fr.signedIn = false; });
    await tab.goto(home);
    await waitUntil(async () => await calls() > beforeReturn, () => '未在首页核实 ORCID 登录');
    assert.ok(!(await send('state')).creds.creds.orcid);
    assert.ok(await pending('orcid'));
    await sw.evaluate(() => { fr.signedIn = true; });
    await tab.goto(journal);
    await waitUntil(async () => (await send('state')).creds.creds.orcid?.source === 'captured', () => '未在官网期刊页确认 ORCID 登录');
    await tab.close();
    await send('deleteCred', { id: 'orcid' });
    console.log('✓ Frontiers ORCID 回到首页但接口返回 401 时不保存，转到期刊页且接口成功后保存');
    assert.ok((await send('session', { id: 'frontiers', connect: false })).ok);
    await open('settings');
    console.log('✓ Frontiers 一次授权三站、无账号时关闭标签页、412 Code 6 停试、手动记账号、401 后台标签页续登、3 条只保存 1 篇作者稿件');
  }

  {
    const id = '2026XYZ1234', origin = 'https://review.ieice.org/*';
    assert.ok(!manifest.host_permissions.includes(origin));
    await sw.evaluate(({ id, origin }) => {
      const { fetch } = globalThis;
      const contains = chrome.permissions.contains.bind(chrome.permissions);
      globalThis.ieiceMock = { fetch, contains };
      chrome.permissions.contains = (q) => q.origins.includes(origin) || contains(q);
      globalThis.fetch = async (url, opts) => {
        if (url !== 'https://review.ieice.org/index_e.aspx') return fetch(url, opts);
        if (!opts.body) return new Response('<form><input name=__VIEWSTATE value=demo type=hidden><input name=txtPaperId><input name=txtPaperPass type=password></form>');
        if (opts.body.get('txtPaperPass') !== 'demo+correct|&') return new Response('<div>Not found - Manuscript ID.</div>');
        return new Response('<table id=tblPaperInfo><tr><td>ID:</td><td>' + id + '</td></tr><tr><td>Status:</td><td>Under 1st Evaluation</td></tr></table>');
      };
    }, { id, origin });
    await open('accounts/ieice');
    await p.evaluate(() => {
      chrome.permissions.request = async ({ origins }) => { globalThis.ieiceOrigins = origins; return true; };
    });
    const form = p.locator('form[data-ids=ieice]');
    const submit = async (password) => {
      await form.locator('[name=manuscriptId]').fill(id.toLowerCase());
      await form.locator('input[type=password]').fill(password);
      await form.locator('[data-submit]').click();
    };
    await submit('demo+wrong');
    await waitUntil(async () => (await send('state')).platforms.ieice?.status === 'need-credential', () => 'IEICE 错误稿号或密码未提示');
    assert.deepEqual(await p.evaluate(() => ieiceOrigins), [origin]);
    await p.click('[data-blk="ids:ieice"] [data-ids-add]');
    await submit('demo+correct|&');
    await waitUntil(async () => !!(await send('state')).items['ieice:' + id], () => 'IEICE 更新密码后未查到稿件');
    await idle();
    const state = await send('state');
    assert.equal(state.creds.trackCounts.ieice, 1);
    assert.equal(state.items['ieice:' + id].status, 'Under 1st Evaluation');
    const report = await p.evaluate(async (s) => (await import('../lib/report.js')).buildReport(s), state);
    assert.equal(report.manuscripts.find((it) => it.platform === 'ieice').stage, 'reviewing');
    assert.doesNotMatch(JSON.stringify([state, report, await sw.evaluate(() => chrome.storage.local.get(null))]), /demo\+(wrong|correct)/);
    await p.click('[data-blk="ids:ieice"] [data-ids-edit]');
    const field = form.locator('textarea');
    assert.equal(await field.inputValue(), id);
    await field.fill('');
    p.once('dialog', (d) => d.accept());
    await form.locator('[data-submit]').click();
    await waitUntil(async () => !(await send('state')).creds.trackCounts.ieice, () => 'IEICE 移除未生效');
    await idle();
    assert.ok(!(await send('state')).items['ieice:' + id]);
    await sw.evaluate(() => {
      chrome.permissions.contains = ieiceMock.contains;
      globalThis.fetch = ieiceMock.fetch;
      delete globalThis.ieiceMock;
    });
    console.log('✓ IEICE 可选授权、错密提示、同稿改密、清空，存储和诊断均无明文密码');
  }

  {
    const link = 'https://ams.msp.org/author.php?j=proc&key=testOnlySecret';
    const production = 'https://www.ams.org/mstrack/';
    const origins = ['https://ams.msp.org/*', 'https://www.ams.org/*'];
    await sw.evaluate(({ link, production, origins }) => {
      const contains = chrome.permissions.contains.bind(chrome.permissions);
      const original = globalThis.fetch;
      globalThis.amsMock = { contains, original };
      chrome.permissions.contains = async (p) => p.origins.some((o) => origins.includes(o))
        ? !!(await chrome.storage.session.get('amsAccess')).amsAccess : contains(p);
      globalThis.fetch = async (url, opts) => {
        if (url === link) return new Response('<p>Manuscript: PROC-22</p><p>Status: Awaiting Referee Assignment</p>');
        if (url !== production) return original(url, opts);
        if (!opts.body) return new Response('<form method="post"><input name=customer_code><input name=manid><input type=submit name=track value=Track></form>');
        amsMock.post = Object.fromEntries(opts.body);
        return new Response('<p>Production Status: Author proofreading</p>');
      };
    }, { link, production, origins });
    const popup = async (url) => {
      await p.goto(base + 'popup.html');
      await p.evaluate(async (url) => {
        chrome.tabs.query = async () => [{ id: 1, url }];
        chrome.scripting.executeScript = async () => [{ result: { html: '<p>AMS ID: customerA</p><p>Article ID: ART-123</p><p>Status: Author proofreading</p>' } }];
        globalThis.amsRequests = [];
        chrome.permissions.request = async ({ origins }) => {
          amsRequests.push(origins);
          await chrome.storage.session.set({ amsAccess: true });
          return true;
        };
        await import('./popup.js?mock-ams');
      }, url);
      await p.click('#hereAdd');
      await p.waitForSelector('#here .slim');
      await idle();
      return p.evaluate(() => amsRequests);
    };
    assert.equal((await send('setIds', { kind: 'ams', text: link, append: true })).code, 'permission');
    assert.deepEqual(await popup(link), [origins]);
    assert.deepEqual(await popup(production), []);
    assert.deepEqual(await sw.evaluate(() => amsMock.post), { customer_code: 'customerA', manid: 'ART-123', track: 'Track' });
    const state = await send('state');
    assert.equal(state.platforms.ams.count, 2);
    assert.equal(state.amsRefs.length, 2);
    const backup = await send('exportBackup', { password: 'ams-backup' });
    assert.ok(backup.ok);
    assert.doesNotMatch(JSON.stringify([state, backup.text, await sw.evaluate(() => chrome.storage.local.get(null))]), /testOnlySecret|customerA/);
    await open('accounts/ams');
    await p.click('[data-blk="ids:ams"] [data-ids-edit]');
    const field = p.locator('form[data-ids=ams] textarea');
    assert.equal(await field.inputValue(), link + '\ncustomerA ART-123');
    await field.fill('customerA ART-123');
    p.once('dialog', (d) => d.accept());
    await p.click('form[data-ids=ams] [data-submit]');
    await waitUntil(async () => (await send('state')).amsRefs.length === 1, () => 'AMS 删除未生效');
    await idle();
    assert.deepEqual(Object.values((await send('state')).items).filter((it) => it.platform === 'ams').map((it) => it.manuscriptId), ['ART-123']);
    await sw.evaluate(async () => {
      chrome.permissions.contains = amsMock.contains;
      globalThis.fetch = amsMock.original;
      delete globalThis.amsMock;
      await chrome.storage.session.remove('amsAccess');
    });
    assert.ok((await send('setIds', { kind: 'ams', text: '', before: ['customerA ART-123'] })).ok);
    await idle();
    assert.equal((await send('state')).platforms.ams.status, 'disabled');
    console.log('✓ AMS 首次追踪一次授权两站，邮件链接和生产编号查到 2 篇，密钥不进明文，管理页删除 1 篇后撤权清空');
  }

  {
    const origin = 'https://easychair.org';
    const login = origin + '/account/signin';
    const home = origin + '/my/conferences';
    const form = '<form method="post"><input name="email"><input type="password" name="password"><input type="submit" name="r4nd0m" value="Sign in"></form>';
    const signed = '<a href="/account/signout">Log out</a>';
    const attempts = [];
    const requests = [];
    await sw.evaluate(({ home, login, form }) => {
      const fetch = globalThis.fetch;
      const create = chrome.tabs.create.bind(chrome.tabs);
      globalThis.ecTabs = [];
      chrome.tabs.create = (opts) => {
        if (opts.url === login) ecTabs.push(opts.active);
        return create(opts);
      };
      globalThis.fetch = async (url, opts) => url === home
        ? Object.defineProperty(new Response(form), 'url', { value: login }) : fetch(url, opts);
    }, { home, login, form });
    const html = (route, body) => route.fulfill({ contentType: 'text/html', body });
    await ctx.route(login, (route) => {
      if (route.request().method() !== 'POST') return html(route, form);
      const data = new URLSearchParams(route.request().postData());
      const ok = data.get('email') === 'demo@example.invalid' && data.get('password') === 'offline' && data.has('r4nd0m');
      attempts.push(ok);
      if (!ok) return html(route, '<p>Incorrect username or password.</p>' + form);
      return html(route, attempts.length === 2 ? '<main>Redirecting</main>' : signed);
    });
    await ctx.route(home, (route) => html(route, signed + '<div id="content"><p><a href="/conferences/overview?a=1">Author</a></p><p><a href="/conferences/overview?a=2">PC member</a></p></div>'));
    await ctx.route(origin + '/conferences/**', (route) => {
      const url = new URL(route.request().url());
      requests.push(url.pathname + url.search);
      const header = signed + '<table><tr><td class="rolecell">Demo (author)</td></tr></table>';
      if (url.pathname === '/conferences/submission') return html(route, header + '<table><tr><th>Decision:</th><td>Accept</td></tr></table>');
      return html(route, header + '<table class="ct_table"><thead><tr><th>#</th><th>Authors</th><th>Title</th><th>View</th><th>Status</th></tr></thead>' +
        '<tbody><tr><td>7</td><td>Demo</td><td>Example</td><td><a href="/conferences/submission?a=1&amp;submission=88">View</a></td><td></td></tr>' +
        '<tr><td>8</td><td>Demo</td><td>Example draft</td><td></td><td>Draft</td></tr></tbody></table>');
    });
    await p.goto(base + 'popup.html');
    await p.evaluate(async (url) => {
      chrome.tabs.query = async () => [{ id: 1, url }];
      chrome.permissions.contains = async () => false;
      globalThis.requests = [];
      chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
      await import('./popup.js?mock-easychair');
    }, home);
    await p.click('#hereSession');
    await p.waitForSelector('#here .slim');
    await idle(12000);
    assert.deepEqual(await p.evaluate(() => globalThis.requests), [[origin + '/*']]);
    const expired = (await send('state')).platforms.easychair;
    assert.equal(expired.status, 'need-human', expired.message);
    assert.match(expired.message, /请登录一次 EasyChair/);
    assert.ok(!expired.tabId && !ctx.pages().some((tab) => tab.url() === login));
    await open('accounts/easychair');
    await p.waitForSelector('[data-session=easychair] [data-edit]');
    assert.ok((await send('saveCred', { id: 'easychair', username: 'demo@example.invalid', password: 'wrong' })).ok);
    await idle(12000);
    const rejected = (await send('state')).platforms.easychair;
    assert.equal(rejected.status, 'auth-rejected', rejected.message);
    await send('refresh', { id: 'easychair' });
    await idle();
    assert.deepEqual(attempts, [false]);
    const manual = await ctx.newPage();
    await manual.goto(login);
    await manual.fill('[name=email]', 'demo@example.invalid');
    await manual.fill('[name=password]', 'offline');
    await manual.click('input[type=submit]');
    await manual.waitForSelector('main');
    await waitUntil(() => sw.evaluate(async () => Object.values(await chrome.storage.session.get(null)).some((v) => v?.platform === 'easychair')), () => '未暂存 EasyChair 登录');
    assert.equal((await send('state')).creds.creds.easychair.source, 'manual');
    await manual.goto(home);
    await waitUntil(async () => (await send('state')).creds.creds.easychair?.source === 'captured', () => '未确认 EasyChair 登录');
    await manual.close();
    await send('refresh', { id: 'easychair' });
    await idle(15000);
    const result = await send('state');
    assert.equal(result.platforms.easychair.status, 'ok', result.platforms.easychair.message);
    assert.equal(result.platforms.easychair.count, 1);
    assert.equal(result.items['easychair:Demo#7'].status, 'Accept');
    assert.deepEqual(requests, ['/conferences/overview?a=1', '/conferences/submission?a=1&submission=88']);
    assert.deepEqual(attempts, [false, true, true]);
    assert.deepEqual(await sw.evaluate(() => ecTabs), Array(3).fill(false));
    assert.ok(!ctx.pages().some((tab) => tab.url().startsWith(origin)));
    assert.ok((await send('session', { id: 'easychair', connect: false })).ok);
    await open('settings');
    console.log('✓ EasyChair 一次授权、无账号时关闭标签页、错密停试、确认手动登录、后台标签页续登、跳过审稿和草稿、读到 1 篇录用');
  }

  // Inderscience 的后台请求始终没有会话。标签页走原生表单和同源请求，登录后仍有隐藏表单。
  {
    const home = 'https://www.indersciencesubmissions.com/index.php';
    const bare = 'https://indersciencesubmissions.com/';
    const board = bare + 'track/index.php';
    const list = 'https://www.indersciencesubmissions.com/track/index.php?mode=c';
    const form = `<form method="post" action="/other"><input type="submit" name="cmdSubmit" value="Save &amp; Continue"></form>
      <form method="post" action="/index.php?action=login"><input name="txtUsername"><input name="txtPassword" type="password">
      <input type="submit" name="cmdSubmit" value="Log in"></form>`;
    const signed = '<p class="login">Logged in as: demo_author <a href="/session/index.php?action=logout">Log out</a></p><div hidden>' + form + '</div>';
    const submissions = signed + `<table id="myTable1">
      <tr><td>Submission ID</td><td>Submission Title</td><td>Submission Date</td><td>Action</td><td>Status</td></tr>
      <tr><td>TEST-71</td><td>Paper</td><td>12-Jun-2026</td><td>View</td><td>Author Revising</td></tr>
      <tr><td>TEST-72</td><td>Draft</td><td>13-Jun-2026</td><td>Continue Submission</td><td>Incomplete</td></tr></table>`;
    await sw.evaluate(({ home, list, form }) => {
      const fetch = globalThis.fetch;
      const create = chrome.tabs.create.bind(chrome.tabs);
      globalThis.indTabs = [];
      chrome.tabs.create = (opts) => {
        if (opts.url === home) indTabs.push(opts.active);
        return create(opts);
      };
      globalThis.fetch = async (url, opts) => url === list
        ? Object.defineProperty(new Response(form), 'url', { value: home }) : fetch(url, opts);
    }, { home, list, form });
    const attempts = [];
    let confirmed = false;
    const html = (route, body) => route.fulfill({ contentType: 'text/html', body });
    // 首次停在 www，之后模拟无会话时跳到裸域登录。
    let redirect = false;
    await ctx.route(home, (route) => html(route, redirect ? '<script>location.replace("' + bare + 'index.php")</script>' : form));
    await ctx.route(bare + 'index.php', (route) => html(route, form));
    await ctx.route(bare + 'index.php?action=login', (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const fields = new URLSearchParams(req.postData());
        const ok = fields.get('txtUsername') === 'demo_author' && fields.get('txtPassword') === 'offline-only';
        attempts.push([fields.get('cmdSubmit'), ok]);
        if (!ok) return html(route, '<p>Incorrect username or password</p>' + form);
      }
      return html(route, '<script>location.replace("/track/index.php")</script>');
    });
    await ctx.route(board, (route) => html(route, confirmed ? signed : '<p>Loading</p>'));
    await ctx.route(board + '?mode=c', (route) => html(route, submissions));
    await p.goto(base + 'popup.html');
    await p.evaluate(async (url) => {
      chrome.tabs.query = async () => [{ id: 1, url }];
      chrome.permissions.contains = async () => false;
      globalThis.requests = [];
      chrome.permissions.request = async ({ origins }) => { requests.push(origins); return true; };
      await import('./popup.js?mock-inderscience');
    }, bare);
    await p.click('#hereSession');
    await p.waitForSelector('#here .slim');
    await idle(12000);
    assert.deepEqual(await p.evaluate(() => globalThis.requests), [inderscienceOrigins]);
    const expired = (await send('state')).platforms.inderscience;
    assert.equal(expired.status, 'need-human', expired.message);
    assert.match(expired.message, /请登录一次 Inderscience/);
    assert.ok(!expired.tabId && !ctx.pages().some((t) => t.url() === home));
    redirect = true;
    await open('accounts/inderscience');
    await p.waitForSelector('[data-session=inderscience] [data-edit]');
    assert.ok((await send('saveCred', { id: 'inderscience', username: 'demo_author', password: 'wrong' })).ok);
    await idle(12000);
    const rejected = (await send('state')).platforms.inderscience;
    assert.equal(rejected.status, 'auth-rejected', rejected.message);
    await send('refresh', { id: 'inderscience' });
    await idle();
    assert.deepEqual(attempts, [['Log in', false]]);
    const manual = await ctx.newPage();
    await manual.goto(bare + 'index.php');
    await manual.fill('[name=txtUsername]', 'demo_author');
    await manual.fill('[name=txtPassword]', 'offline-only');
    await manual.click('[value="Log in"]');
    await manual.waitForURL(board);
    await waitUntil(() => sw.evaluate(async () => Object.values(await chrome.storage.session.get(null))
      .some((v) => v.platform === 'inderscience')), () => '未暂存手动输入的用户名');
    assert.equal((await send('state')).creds.creds.inderscience.source, 'manual');
    confirmed = true;
    await manual.goto(board);
    await waitUntil(async () => (await send('state')).creds.creds.inderscience?.source === 'captured', () => '未通过页面确认手动登录');
    assert.equal((await send('state')).creds.creds.inderscience.username, 'demo_author');
    await manual.close();
    await waitUntil(() => sw.evaluate(() => chrome.alarms.get('soon:inderscience')), () => '未安排登录后重查');
    await sw.evaluate(() => chrome.alarms.clear('soon:inderscience'));
    await send('refresh', { id: 'inderscience' });
    await idle(12000);
    const result = await send('state');
    assert.equal(result.platforms.inderscience.status, 'ok', result.platforms.inderscience.message);
    assert.equal(result.platforms.inderscience.count, 1);
    assert.equal(result.items['inderscience:TEST-71'].status, 'Author Revising');
    assert.equal(result.items['inderscience:TEST-71'].url, list);
    assert.ok(!result.items['inderscience:TEST-72']);
    assert.deepEqual(attempts, [['Log in', false], ['Log in', true], ['Log in', true]]);
    assert.deepEqual(await sw.evaluate(() => indTabs), Array(3).fill(false));
    assert.ok(!ctx.pages().some((t) => t.url() === home || t.url().startsWith(bare)));
    assert.ok((await send('session', { id: 'inderscience', connect: false })).ok);
    await open('settings');
    console.log('✓ Inderscience 仅授权本站、无账号时关闭标签页、错密停试、手动登录确认身份、后台标签页续登、2 行只存 1 篇作者稿');
  }

  await editorialSystem({ ctx, sw, base, p, open, send, waitUntil, idle });
  await sciCloud({ sw, base, p, open, send, waitUntil, idle });
  await peerj({ ctx, sw, open, send, waitUntil, idle });
  await ame({ ctx, sw, send, idle, waitUntil });
  await dove({ ctx, sw, base, p, open, send, waitUntil, idle });
  await spie({ ctx, sw, p, open, send, idle });

  // Conferences Community：在 IES 直接保存账号，EDS 从弹窗借用已有会话。
  {
    const eds = 'https://confcomm.ieee-eds.org', ies = 'https://confcomm.ieee-ies.org';
    await sw.evaluate(({ eds, ies }) => {
      const contains = chrome.permissions.contains.bind(chrome.permissions);
      const original = globalThis.fetch;
      globalThis.confMock = { contains, original };
      chrome.permissions.contains = (p) => p.origins?.some((o) => [eds + '/*', ies + '/*'].includes(o)) ? Promise.resolve(true) : contains(p);
      globalThis.fetch = async (url, opts) => {
        if (url === eds + '/papers') return Response.json([]);
        if (url === ies + '/auth/login') {
          const { email, password } = JSON.parse(opts.body);
          if (password === 'offline-conf-password') confMock.email = email;
          return Response.redirect(ies + '/app');
        }
        if (url === ies + '/auth/me') return Response.json({ email: confMock.email });
        if (url === ies + '/papers') return confMock.email ? Response.json([
          { id: 1, title: 'Example', transaction: 'TEST-1', event: 'DEMO27', state: 'initial_approved' },
        ]) : Response.json({ statusCode: 403 }, { status: 403 });
        return original(url, opts);
      };
    }, { eds, ies });
    await open('accounts/confcomm');
    await p.evaluate(() => { chrome.permissions.request = async ({ origins }) => { globalThis.grant = origins; return true; }; });
    const slot = p.locator('[data-session=ies]');
    await slot.locator('[data-edit]').click();
    await slot.locator('[name=username]').fill('demo@example.invalid');
    await slot.locator('[name=password]').fill('offline-conf-password');
    await slot.locator('[type=submit]').click();
    await slot.locator('[data-delete=ies]').waitFor();
    await idle();
    assert.deepEqual(await p.evaluate(() => grant), [ies + '/*']);
    assert.equal((await send('state')).items['ies:1'].status, 'Initial approved');
    assert.doesNotMatch(await sw.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null))), /offline-conf-password/);
    await p.goto(base + 'popup.html');
    await p.evaluate(async (url) => {
      chrome.tabs.query = async () => [{ id: 1, url }];
      chrome.permissions.request = async ({ origins }) => { globalThis.grant = origins; return true; };
      await import('./popup.js?mock-eds');
    }, eds + '/app/submissions/current');
    await p.click('#hereSession');
    await p.waitForSelector('#here .slim');
    await idle();
    assert.deepEqual(await p.evaluate(() => grant), [eds + '/*']);
    const { platforms, creds } = await send('state');
    assert.equal(platforms.eds.status, 'ok');
    assert.equal(platforms.eds.count, 0);
    assert.ok(!creds.creds.eds && creds.creds.ies);
    for (const id of ['eds', 'ies']) assert.ok((await send('session', { id, connect: false })).ok);
    await sw.evaluate(() => { chrome.permissions.contains = confMock.contains; globalThis.fetch = confMock.original; delete globalThis.confMock; });
    await open('settings');
    console.log('✓ IEEE IES 保存账号后 403 续登查到 1 篇，EDS 弹窗连接查到 0 篇，分站授权、密码不进明文');
  }

  // JCI 仅在账号页填写用户名，后台用投稿站的表单续登。
  {
    const origin = 'https://www.the-jci.org';
    await sw.evaluate((site) => {
      const fetch = globalThis.fetch, contains = chrome.permissions.contains.bind(chrome.permissions);
      globalThis.jciTest = { fetch, contains, signedIn: false };
      chrome.permissions.contains = (q) => q.origins?.includes(site + '/*') ? Promise.resolve(true) : contains(q);
      globalThis.fetch = async (url, opts) => {
        if (!url.startsWith(site + '/')) return fetch(url, opts);
        if (url === site + '/controllers/SessionController.php?action=loginWithJms') {
          jciTest.signedIn = opts.body.get('username') === 'sample_author' && opts.body.get('password') === 'offline-only';
          return new Response(null, { status: 303 });
        }
        const row = '<div class="padded-section"><h4>Test</h4><div class="manuscript_iteration"><div class="rb"><span class="label">In external peer review</span></div><div class="r2">101-INS-RG-1</div></div></div>';
        return Object.defineProperty(new Response(jciTest.signedIn ? row : ''), 'url', {
          value: jciTest.signedIn ? url : site + '/controllers/UserAccountController.php?message=unauthenticated',
        });
      };
    }, origin);
    await open('accounts/jci');
    await p.evaluate(() => { chrome.permissions.request = async ({ origins }) => (globalThis.requested = origins, true); });
    await p.click('[data-session-on=jci]');
    await p.click('[data-session=jci] [data-edit]');
    assert.deepEqual(await p.evaluate(() => globalThis.requested), [origin + '/*']);
    const form = p.locator('form[data-id=jci]');
    assert.match(await form.innerText(), /填 JCI 用户名，不是邮箱|Enter your JCI username/);
    await form.locator('[name=username]').fill('sample_author');
    await form.locator('[name=password]').fill('offline-only');
    await form.locator('[type=submit]').click();
    await waitUntil(async () => (await send('state')).items['jci:101'], () => 'JCI 保存账号后未读到稿件');
    await idle();
    assert.equal((await send('state')).platforms.jci.count, 1);
    assert.ok((await send('session', { id: 'jci', connect: false })).ok);
    assert.ok(!(await send('state')).creds.creds.jci);
    await sw.evaluate(() => { globalThis.fetch = jciTest.fetch; chrome.permissions.contains = jciTest.contains; delete globalThis.jciTest; });
    await open('settings');
    console.log('✓ JCI 单站授权、填写用户名、保存后续登、双栏去重、断开后删除账号');
  }

  // Science 单页路由不刷新文档。登录表单用 XMLHttpRequest，浏览器实际写入 /scc Cookie。
  {
    const home = 'https://cts.sciencemag.org/scc/';
    const login = home + '#/login';
    const attempts = [];
    await sw.evaluate((home) => {
      const fetch = globalThis.fetch;
      const create = chrome.tabs.create.bind(chrome.tabs);
      globalThis.sci = { tabs: [], profiles: 0, tasks: [], valid: false };
      chrome.tabs.create = (opts) => {
        if (opts.url?.startsWith(home)) sci.tabs.push(opts.active);
        return create(opts);
      };
      globalThis.fetch = async (url, opts) => {
        if (!url.startsWith(home + 'api/')) return fetch(url, opts);
        const token = opts.headers.token;
        if (url.endsWith('/security/user/info')) {
          sci.profiles++;
          if (sci.valid && token === 'manual') return Response.json({ personInfo: { email: 'author@example.invalid' } });
          return new Response('', { status: 401 });
        }
        if (url !== home + 'api/article/tasks/external') return new Response('', { status: 404 });
        sci.tasks.push(token);
        if (token !== 'renewed') return new Response('', { status: 401 });
        return Response.json([
          { role: 'reviewer', manuscriptNumber: 'R-1' },
          { role: 'author', articleStatus: 'Not Submitted', submissionActive: true, manuscriptNumber: 'D-1' },
          { role: 'author', articleStatus: 'Under Review', revisionActive: true, manuscriptNumber: 'A-1',
            articleUUID: 'abc-123', articleTitle: 'Synthetic paper', publicationName: 'Science Robotics' },
        ]);
      };
    }, home);
    await ctx.route(home + '**', (route) => route.fulfill({ contentType: 'text/html', body: `<form>
      <input type="email" name="email"><input type="password" name="password">
      <button type="button">Create an account</button><button type="submit">Sign In</button></form>
      <script>
        document.querySelector('form').onsubmit = function (e) {
          e.preventDefault();
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', '/scc/api/security/login');
          xhr.onload = () => {
            if (xhr.status !== 200) return;
            document.cookie = 'TOKEN=' + xhr.responseText + '; Path=/scc; Secure; SameSite=Lax';
            location.hash = '/home';
          };
          xhr.send(this.elements.email.value === 'author@example.invalid' && this.elements.password.value === 'correct' ? 'ok' : 'bad');
        };
      </script>` }));
    await ctx.route(home + 'api/security/login', (route) => {
      const req = route.request();
      attempts.push([req.method(), req.postData()]);
      if (req.postData() !== 'ok') return route.fulfill({ status: 401, json: { errorCode: 0 } });
      return route.fulfill({ body: attempts.length === 2 ? 'manual' : 'renewed' });
    });
    await p.goto(base + 'popup.html');
    await p.evaluate(async (url) => {
      chrome.tabs.query = async () => [{ id: 1, url }];
      chrome.permissions.contains = async () => false;
      globalThis.requests = [];
      chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
      await import('./popup.js?mock-science');
    }, login);
    await p.click('#hereSession');
    await p.waitForSelector('#here .slim');
    await idle(12000);
    assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://cts.sciencemag.org/*']]);
    const expired = (await send('state')).platforms.science;
    assert.equal(expired.status, 'need-human', expired.message);
    assert.match(expired.message, /请登录一次 Science/);
    assert.ok(!expired.tabId && !ctx.pages().some((t) => t.url().startsWith(home)));
    assert.deepEqual(attempts, []);
    await open('accounts/science');
    await p.waitForSelector('[data-session=science] [data-edit]');
    assert.ok((await send('saveCred', { id: 'science', username: 'author@example.invalid', password: 'wrong' })).ok);
    await idle(12000);
    const rejected = (await send('state')).platforms.science;
    assert.equal(rejected.status, 'auth-rejected', rejected.message);
    await send('refresh', { id: 'science' });
    await idle();
    assert.deepEqual(attempts, [['PUT', 'bad']]);
    const manual = await ctx.newPage();
    await manual.goto(login);
    await manual.fill('[name=email]', 'author@example.invalid');
    await manual.fill('[name=password]', 'correct');
    await manual.click('button[type=submit]');
    await waitUntil(() => sw.evaluate(() => sci.profiles > 0), () => '未核对 Science 当前用户');
    assert.equal((await send('state')).creds.creds.science.source, 'manual');
    await sw.evaluate(() => { sci.valid = true; });
    await manual.evaluate(() => { location.hash = '/articles'; });
    await waitUntil(async () => (await send('state')).creds.creds.science?.source === 'captured', () => '未保存 Science 登录账号');
    await waitUntil(() => sw.evaluate(() => chrome.alarms.get('soon:science')), () => 'Science 登录后未安排重查');
    await manual.close();
    await sw.evaluate(() => chrome.alarms.clear('soon:science'));
    await send('refresh', { id: 'science' });
    await idle(12000);
    const result = await send('state');
    assert.equal(result.platforms.science.status, 'ok', result.platforms.science.message);
    assert.equal(result.platforms.science.count, 1);
    assert.equal(result.items['science:A-1'].status, 'Under Review');
    assert.equal(result.items['science:A-1'].section, 'To-do list');
    assert.deepEqual(attempts, [['PUT', 'bad'], ['PUT', 'ok'], ['PUT', 'ok']]);
    assert.deepEqual(await sw.evaluate(() => sci.tabs), Array(3).fill(false));
    assert.deepEqual(await sw.evaluate(() => sci.tasks), ['manual', 'renewed']);
    assert.ok(!ctx.pages().some((t) => t.url().startsWith(home)));
    // 删除保存的账号会立即重查。保留浏览器会话，确认只多一次列表请求，标签页数不变。
    assert.ok((await send('deleteCred', { id: 'science' })).ok);
    await idle();
    const borrowed = await send('state');
    assert.ok(!borrowed.creds.creds.science);
    assert.equal(borrowed.platforms.science.status, 'ok', borrowed.platforms.science.message);
    assert.equal(borrowed.platforms.science.count, 1);
    assert.deepEqual(await sw.evaluate(() => sci.tasks), ['manual', 'renewed', 'renewed']);
    assert.equal(await sw.evaluate(() => sci.tabs.length), 3);
    console.log('✓ Science 未保存账号、令牌有效，直接读取 1 篇，新增标签页 0 个');
    assert.ok((await send('session', { id: 'science', connect: false })).ok);
    await open('settings');
    console.log('✓ Science 一次授权、无账号时关闭标签页、登录 401 停试、用户接口确认后记账号、列表 401 后台标签页续登，3 条只收 1 篇作者稿');
  }

  {
    const portalPopup = async () => {
      await p.goto(base + 'popup.html');
      await p.evaluate(async () => {
        chrome.tabs.query = async () => [{ id: 1, url: 'https://publishingportal.ieee.org/app/dashboard' }];
        globalThis.scans = 0;
        chrome.scripting.executeScript = async () => { globalThis.scans++; return []; };
        await import('./popup.js?mock-ieee-portal');
      });
      await p.waitForSelector('#footer [data-report="auto"]');
      assert.equal(await p.evaluate(() => globalThis.scans), 0);
    };
    await portalPopup();
    await p.waitForSelector('#here .card [data-panel="#accounts/ieee"]');
    assert.match(await p.locator('#here .small').innerText(), /IEEE (账号|account)/);
    await p.evaluate(async () => {
      const { setCredential } = await import('../lib/vault.js');
      await setCredential('ieee', 'demo@example.invalid', 'offline-only');
    });
    await portalPopup();
    assert.equal(await p.locator('#here').innerHTML(), '');
    await p.evaluate(async () => (await import('../lib/vault.js')).removeCredential('ieee'));
    await open('settings');
    console.log('✓ IEEE Publishing Portal 未保存账号时引导到 IEEE 卡，已保存时不显示入口，两种情况都跳过通用识别');
  }

  {
    const kind = 'aps';
    const shapes = () => sw.evaluate(async () => (await chrome.storage.local.get('apsInputShapes')).apsInputShapes);
    const before = ['BX10234R1 Demo-Test'];
    assert.ok((await send('setIds', { kind, append: true, text: 'Demo-Test　bx10234r1' })).ok);
    await idle();
    assert.deepEqual((await send('getIds', { kind })).lines, before);
    await open('accounts/aps');
    await p.click('[data-blk="ids:aps"] [data-ids-edit]');
    await p.fill('form[data-ids=aps] textarea', 'ZZ12345');
    await p.click('form[data-ids=aps] [data-submit]');
    await waitUntil(async () => (await shapes())?.length, () => '未记录 APS 错行形状');
    assert.deepEqual(await shapes(), ['AA99999']);
    assert.deepEqual((await send('getIds', { kind })).lines, before);
    assert.ok((await send('setIds', { kind, before, text: '' })).ok);
    await idle();
    assert.deepEqual(await shapes(), []);
    console.log('✓ APS 修改稿与姓在前可保存，错误编辑只记形状，保留原列表，保存后清除诊断');
  }

  const ids = ['AA-10000', 'BB-20000', 'CC-30000'];
  const add = (text) => send('setIds', { kind: 'iop', text, append: true });
  const results = await Promise.all(ids.map(add));
  assert.ok(results.every((r) => r.ok && r.count === 1));
  assert.deepEqual((await send('getIds', { kind: 'iop' })).lines.sort(), ids);
  assert.equal((await add(ids[0])).count, 0);
  assert.equal((await send('setIds', { kind: 'iop', before: [ids[0]], text: '' })).code, 'stale');
  await idle();
  assert.ok(!(await send('state')).platforms.iop.lastOkAt);
  await open('settings');
  await p.waitForSelector('#view-settings');
  await p.waitForSelector('#freq option:checked', { state: 'attached' });
  assert.equal(await p.inputValue('#freq'), '240');
  // 查询频率、主题、语言是同一种自定义下拉：原生 select 隐藏着存值，按钮显示当前项
  const freq = p.locator('#freq + .sel .sel-btn');
  assert.match(await freq.innerText(), /^(每 4 小时|Every 4 hours)$/);
  assert.equal(await p.locator('.set select:visible').count(), 0);
  assert.equal(await p.locator('.set .sel-btn:visible').count(), 3);
  assert.ok(await p.locator('.setlist .set:visible').evaluateAll((rows) => rows.every((r) => r.offsetHeight === 44)));
  assert.ok(await p.locator('.set :is(button.sm, .sel-btn):visible').evaluateAll((controls) =>
    controls.every((el) => el.offsetHeight === 28 && getComputedStyle(el).fontSize === '13px')));
  await freq.focus();
  await p.keyboard.press('Enter');
  assert.equal(await freq.getAttribute('aria-expanded'), 'true');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.v), '240');
  await p.keyboard.press('Escape');
  assert.equal(await freq.getAttribute('aria-expanded'), 'false');
  assert.ok(await freq.evaluate((b) => document.activeElement === b));
  const originalSize = p.viewportSize();
  await p.setViewportSize({ width: 320, height: 760 });
  await freq.click();
  const choices = p.locator('#freq + .sel [role=menuitemradio]');
  const freqLabels = await p.locator('html').getAttribute('data-lang') === 'zh'
    ? ['每 10 分钟', '每 30 分钟', '每 1 小时', '每 4 小时', '每 12 小时']
    : ['Every 10 minutes', 'Every 30 minutes', 'Every hour', 'Every 4 hours', 'Every 12 hours'];
  assert.deepEqual(await choices.allInnerTexts(), freqLabels);
  assert.ok(await choices.evaluateAll((buttons) => buttons.every((b) =>
    b.getBoundingClientRect().left >= 0 && b.getBoundingClientRect().right <= innerWidth && b.scrollWidth <= b.clientWidth)));
  await p.locator('#freq + .sel [data-v="10"]').click();
  assert.equal(await p.inputValue('#freq'), '10');
  assert.equal(await freq.innerText(), freqLabels[0]);
  assert.ok(await freq.locator('.sel-val').evaluate((el) => el.scrollWidth <= el.clientWidth), '窄屏分钟档文字完整');
  await p.setViewportSize(originalSize);
  await p.waitForFunction(() => /^(已保存|Saved)$/.test(document.querySelector('#toast')?.innerText));
  await freq.click();
  await p.mouse.click(5, 5);
  assert.equal(await freq.getAttribute('aria-expanded'), 'false');
  await freq.press('ArrowDown');
  await p.keyboard.press('ArrowUp');
  await p.keyboard.press('Space');
  assert.equal(await p.inputValue('#freq'), '720'); // 从第一项上移绕到最后一项
  await freq.click();
  await p.locator('#freq + .sel [data-v="240"]').click();
  assert.equal(await p.inputValue('#freq'), '240');
  // 切回小时档后移除重建的闹钟，和测试开头一样，后续场景只做手动查询。
  await waitUntil(async () => (await sw.evaluate(() => chrome.alarms.get('tick')))?.periodInMinutes === 10, () => '未恢复小时档闹钟');
  await sw.evaluate(() => chrome.alarms.clear('tick'));
  await p.press('#sendReport', 'Enter');
  const platform = p.locator('dialog [name=platform]');
  await platform.waitFor();
  assert.ok(await p.evaluate(() => {
    const style = (selector) => getComputedStyle(document.querySelector(selector));
    const copy = style('#copyMd');
    const accent = style('dialog .report-links a').color;
    return ['#sendReport', '#receipts', 'dialog [data-send]', 'dialog [data-close]', '#clearAll'].every((selector) => {
      const s = style(selector);
      return s.border === copy.border && s.backgroundColor === copy.backgroundColor &&
        s.minHeight === copy.minHeight && s.minWidth === copy.minWidth;
    }) && style('#sendReport').color === accent && style('dialog [data-send]').color === accent;
  }), '反馈和清除按钮与复制按钮共用描边、底色及尺寸，提交反馈保留蓝字');
  const options = await platform.evaluate((el) => Array.from(el.options, (o) => o.value));
  assert.equal(options[0], '');
  assert.equal(new Set(options).size, options.length);
  assert.deepEqual(options.filter((value) => value && !value.includes(':')).sort(), (await send('state')).adapters.map((a) => a.id).sort());
  const groups = await platform.locator('optgroup').evaluateAll((els) => els.map((g) => ({
    label: g.label, values: Array.from(g.children, (option) => option.value),
  })));
  assert.deepEqual(groups.map((g) => g.label), await p.evaluate(() => document.documentElement.dataset.lang === 'zh')
    ? ['主要出版社', '会议', '更多平台'] : ['Major publishers', 'Conferences', 'More platforms']);
  assert.deepEqual(groups[0].values, ['rex', 'scholarone', 'elsevier', 'emsubmit', 'snapp', 'aip:springer-nature',
    'science', 'frontiers', 'ssph', 'wiley', 'mdpi', 'tandf', 'acs', 'aip:pnas', 'aip', 'aps']);
  assert.deepEqual(groups[1].values, ['openreview', 'ras', 'css', 'cmsworkshops', 'edas']);
  for (const id of ['siam', 'agu', 'asm', 'gsa', 'other-publishers']) assert.ok(groups[2].values.includes('aip:' + id));
  assert.match(await platform.locator('[value=rex]').innerText(), /^IEEE (期刊|journals)$/);
  const row = await p.locator('dialog label, dialog [data-preview], dialog .report-links a').evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().top));
  assert.equal(row.length, 4);
  assert.ok(Math.max(...row) - Math.min(...row) < 1, '诊断选项、预览与反馈链接应在同一行对齐');
  await p.click('dialog [data-preview]');
  assert.match(await p.locator('dialog pre').innerText(), /"schema": 2/);
  assert.doesNotMatch(await p.locator('dialog pre').innerText(), /AA-10000|BB-20000|CC-30000/);
  await p.keyboard.press('Escape');
  await send('saveSettings', { patch: { captureLogins: false } });
  await p.waitForFunction(() => !document.querySelector('#capture').checked);
  const text = '12345678-aaaa-bbbb-cccc-123456789012';
  assert.ok((await send('setElsevier', { text, append: true })).ok);
  await idle();
  const { items } = await send('state');
  assert.ok(items['elsevier:DEMO-123'].trackRef);
  assert.ok(!JSON.stringify(items).includes(text));
  const password = 'test-only';
  const backup = await send('exportBackup', { password });
  assert.ok(backup.ok);
  await sw.evaluate(async () => {
    const { vault } = await chrome.storage.local.get('vault');
    vault.ct = (vault.ct.startsWith('a') ? 'b' : 'a') + vault.ct.slice(1);
    await chrome.storage.local.set({ vault });
  });
  assert.ok((await send('state')).vaultError);
  assert.equal((await send('exportBackup', { password })).code, 'vault-unreadable');
  assert.equal((await add('DD-12345')).code, 'vault-unreadable');
  assert.ok((await send('importBackup', { password, text: backup.text, replace: true })).ok);
  await idle();
  assert.equal((await send('state')).creds.elsevierCount, 1);
  assert.equal((await send('state')).settings.captureLogins, false);
  assert.equal((await send('importBackup', { password, text: backup.text })).items, 0);
  await idle();
  await open('accounts/elsevier');
  await p.click('.fam[data-family=elsevier] [data-ids-edit]');
  const links = p.locator('form[data-ids=elsevier] textarea');
  await links.waitFor(); // 管理表单在 ui:getIds 回填链接后才显示。
  assert.ok((await links.inputValue()).includes(text));
  // 清空时所有打开的扩展页都应重载，旧表单也不能保留链接。
  const reload = p.waitForEvent('load');
  await p.evaluate((m) => {
    chrome.runtime.sendMessage(m).catch(() => {});
    setTimeout(() => chrome.runtime.sendMessage({ type: 'ui:clearAll' }), 20);
  }, { type: 'ui:importBackup', text: backup.text, password });
  await reload;
  await p.waitForSelector('#tabs button.on');
  await idle();
  assert.equal((await send('state')).creds.elsevierCount, 0);
  assert.equal(await links.inputValue(), '');
  // 密钥被清理：丢掉解不开的密文，不再卡在「账号库无法读取」，之后能重新保存
  assert.ok((await add('EE-12345')).ok);
  await idle();
  await sw.evaluate(() => new Promise((resolve) => {
    indexedDB.open('submission-tracker-vault').onsuccess = (e) => {
      const tx = e.target.result.transaction('keys', 'readwrite');
      tx.objectStore('keys').delete('device');
      tx.oncomplete = resolve;
    };
  }));
  // 模拟重启以清掉内存中的密钥。查询结束后面板还会请求 ui:state，先离开面板，避免停后台时切断消息。
  await p.goto('about:blank');
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await open('settings');
  assert.ok(!(await send('state')).vaultError);
  assert.ok((await add('FF-12345')).ok);
  assert.equal((await send('state')).creds.trackCounts.iop, 1);
  // 追加稿件号会触发 IOP 查询，即使结果为空也会写回 items。等它结束再直接写入弹窗样本。
  await idle();
  console.log('✓ 并发追加、快照冲突、损坏库、密钥丢失、恢复和清空');
  await sw.evaluate(async () => {
    // 清空和后台重启会重新创建定时检查，避免它与后面的手动连接同时查询。
    await chrome.alarms.clear('tick');
    const row = (id, status) => ({ key: 'web:demo:' + id, platform: 'web', venue: 'Demo Journal', manuscriptId: id, status, lastChangedAt: Date.now() });
    const old = row('OLD-1', 'Major Revision');
    const result = row('NEW-2', 'Accepted');
    await chrome.storage.local.set({ items: { [old.key]: old, [result.key]: { ...result, unseen: true } } });
  });
  await p.goto(base + 'popup.html');
  await p.waitForSelector('a.ms.done.unseen');
  assert.equal(await p.innerText('#footer ' + projectLink), 'GitHub');
  assert.ok(await p.isVisible('#ask'));
  assert.equal(await p.locator('a.ms').count(), 2);
  assert.equal(await p.locator('[data-end]').count(), 0);
  await p.waitForSelector('a.ms.done', { state: 'detached' });
  assert.equal((await send('state')).items['web:demo:NEW-2'].unseen, undefined);
  assert.equal(await p.locator('a.ms').count(), 1);
  await open('all');
  await p.waitForSelector('.ms.done');
  assert.equal(await p.locator('.ms').count(), 2);
  await p.click('.ms[data-key="web:demo:OLD-1"]');
  await p.click('[data-end=show]');
  assert.deepEqual(await p.locator('[data-end=show] + span button').evaluateAll((buttons) => buttons.map((b) => b.dataset.end)),
    ['accepted', 'rejected', 'transferred', 'resubmitted', 'expired']);
  await p.click('[data-end=resubmitted]');
  await p.waitForSelector('[data-end=undo]');
  assert.equal((await send('state')).items['web:demo:OLD-1'].manualEnd.stage, 'resubmitted');
  assert.equal(await p.locator('.ms.done').count(), 2);
  assert.equal(await p.locator('[data-filter]').count(), 4);
  assert.ok(await p.isHidden('#endedFilters'));
  await p.click('[data-filter=ended]');
  assert.ok(await p.isVisible('[data-ended=all][aria-pressed=true]'));
  assert.equal(await p.locator('.ms').count(), 2);
  await p.click('[data-ended=accepted]');
  assert.equal(await p.locator('.ms').count(), 1);
  assert.equal(await p.getAttribute('.ms', 'data-key'), 'web:demo:NEW-2');
  await p.click('[data-ended=rejected]');
  assert.ok(await p.isVisible('#journals .empty'));
  await p.click('[data-ended=all]');
  assert.equal(await p.locator('.ms').count(), 2);
  await p.click('[data-filter=all]');
  assert.ok(await p.isHidden('#endedFilters'));
  await p.click('[data-end=undo]');
  await p.waitForSelector('.ms:not(.done)');
  assert.equal((await send('state')).items['web:demo:OLD-1'].manualEnd, undefined);
  console.log('✓ 弹窗已读后 2 → 1，面板保留 2 篇，手动已重投及撤销后进行中 1 → 0 → 1');
  const oldRow = p.locator('.ms[data-key="web:demo:OLD-1"]');
  for (const stage of ['accepted', 'rejected']) {
    await p.click('[data-end=show]');
    const choice = p.locator(`[data-end=${stage}]`);
    const label = await choice.innerText();
    await choice.click();
    await p.waitForSelector('[data-end=undo]');
    assert.equal((await send('state')).items['web:demo:OLD-1'].manualEnd.stage, stage);
    await p.click('[data-filter=ended]');
    await p.click(`[data-ended=${stage}]`);
    assert.equal(await oldRow.locator('.stage').innerText(), label);
    assert.equal(await p.locator('.ms.done').count(), stage === 'accepted' ? 2 : 1);
    await p.goto(base + 'popup.html');
    assert.equal(await p.innerText('#summary b'), '0');
    assert.equal(await p.locator('a.ms').count(), 0);
    await open('all');
    await oldRow.click();
    await p.click('[data-end=undo]');
    await p.waitForSelector('.ms:not(.done)');
    assert.equal(await p.innerText('[data-filter=active] b'), '1');
  }
  console.log('✓ 手动接收、拒稿分别筛出 2、1 篇，弹窗进行中均为 0，撤销后面板进行中恢复为 1');
  await open('settings');
  {
    await send('saveSettings', { patch: { push: { on: true, key: 'SCTdemo' } } });
    await p.waitForSelector('#testLinked');
    assert.ok(await p.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const rows = [...document.querySelectorAll('#pushList .set')];
      return rows.length === 4 && rows.every((r) => r.offsetHeight === rows[0].offsetHeight &&
        r.querySelector('.switch input').getBoundingClientRect().right === rect('#notify').right)
        && rect('#unlinkPush').right < rect('#pushOn').left && rect('#testLinked').top < rect('#pushOn').bottom;
    }), '推送四行等高，微信操作与开关同行，所有开关对齐');
    await p.evaluate(() => {
      globalThis.pushOrigins = [];
      globalThis.pushCalls = [];
      globalThis.pushGestures = [];
      // 真机上只有在点击的调用栈里同步申请才会弹窗，中途先 await 别的东西会被拒绝。
      chrome.permissions.request = async ({ origins }) => { pushGestures.push(navigator.userActivation.isActive); pushOrigins.push(origins); return pushOrigins.length > 1; };
      chrome.permissions.contains = async () => true;
      globalThis.fetch = async (url, init) => {
        pushCalls.push([url, init.method]);
        return new Response(null, { status: pushCalls.length === 1 ? 400 : 200 });
      };
    });
    const paste = (text) => p.locator('.push-guide input:visible').evaluate((input, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData }));
    }, text);
    await p.click('label:has(#barkOn)');
    await p.waitForSelector('#barkStatus .push-result:not(:empty)');
    assert.ok(!await p.isChecked('#barkOn'));
    await p.click('label:has(#barkOn)');
    await p.waitForSelector('.push-guide svg');
    await paste('https://example.org/demo');
    assert.match(await p.innerText('#barkHint'), /没有找到|No Bark/);
    await paste('invalidDeviceKey123456');
    await p.waitForSelector('#barkStatus .push-result:not(:empty), .push-row:has(#barkOn:not(:checked)) #barkHint');
    assert.ok(!await p.isChecked('#barkOn'), '首次测试 400 后开关应关闭');
    assert.ok(await p.isVisible('.push-guide input'));
    assert.match(await p.innerText('#barkHint'), /^(Bark 地址无效，请重新复制 App 首页的推送地址|Invalid Bark address\. Copy the push address from the app's home screen again)$/);
    assert.deepEqual((await send('state')).settings.phones.bark, { on: false, key: '' });
    const key = 'testDeviceKey123456789';
    await paste('https://api.day.app/' + key + '/标题/正文');
    await p.waitForSelector('#barkStatus .push-result:not(:empty)');
    assert.match(await p.innerText('#barkStatus .push-result'), /已设置，测试消息已发送|Set up\. Test sent/);
    assert.ok(await p.isChecked('#barkOn'));
    assert.ok(await p.isHidden('.push-guide svg'));
    assert.deepEqual(await p.evaluate(() => pushCalls), Array(2).fill(['https://api.day.app/push', 'POST']));
    assert.deepEqual((await send('state')).settings.phones.bark, { on: true, key });
    console.log('✓ Bark 首次测试 400 关闭开关、清空 key 并提示重新粘贴，重试 200 设置成功');
    await p.click('label:has(#barkOn)');
    await waitUntil(async () => !(await send('state')).settings.phones.bark.on, () => '未暂停');
    assert.equal((await send('state')).settings.phones.bark.key, key);
    await p.click('label:has(#barkOn)');
    await p.waitForSelector('#barkStatus .unlink');
    await p.click('label:has(#ntfyOn)');
    await p.click('#ntfyStatus .cancel');
    assert.ok(!await p.isChecked('#ntfyOn'));
    await p.click('label:has(#ntfyOn)');
    const topic = await p.innerText('.push-guide code');
    // ntfy App 没有扫码入口，二维码只放订阅名，手机扫出文字后复制到 App。
    assert.match(topic, /^mituan-[a-z2-9]{12}$/);
    assert.equal(await p.locator('.push-guide:visible svg').count(), 1);
    await p.click('.push-guide .done');
    await p.waitForSelector('#ntfyStatus .push-result:not(:empty)');
    assert.deepEqual(await p.evaluate(() => pushOrigins.map((o) => o.join())), [
      'https://api.day.app/*', 'https://api.day.app/*', 'https://ntfy.sh/*', 'https://ntfy.sh/*',
    ]);
    assert.deepEqual(await p.evaluate(() => pushGestures), [true, true, true, true]);
    const { push, phones } = (await send('state')).settings;
    assert.deepEqual(phones, { bark: { on: true, key }, ntfy: { on: true, key: topic } });
    assert.equal(await p.evaluate(() => pushCalls.length), 3);
    const backup = await send('exportBackup', { password: 'sample-123' });
    const { settings } = await openBackup(backup.text, 'sample-123');
    assert.ok(!('push' in settings) && !('phones' in settings));
    assert.deepEqual(cleanSettings({ push, phones }), {});
    console.log('✓ 微信、苹果手机、安卓手机通知均未写入备份，恢复忽略三路设置');
    for (const kind of Object.keys(phones)) {
      await p.click('#' + kind + 'Status .unlink');
      await waitUntil(async () => !(await send('state')).settings.phones[kind].key, () => '解绑后仍有密钥');
    }
    assert.ok(await p.isVisible('#testLinked'));
    await p.click('#unlinkPush');
    await p.waitForSelector('#testLinked', { state: 'hidden' });
    console.log('✓ 推送四行对齐，按源授权且在点击中同步申请，苹果手机粘贴自动保存并测试，暂停保留，恢复不重发，两路独立解绑');
  }
  {
    // 只替换文件、没重新加载扩展时，后台仍是旧代码，返回的设置没有 phones；开关不能因此停在禁用状态。
    const stale = await ctx.newPage();
    await stale.addInitScript(() => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = async (m, ...rest) => {
        const r = await send(m, ...rest);
        if (m?.type === 'ui:state' && r?.settings) delete r.settings.phones;
        return r;
      };
    });
    const errors = [];
    stale.on('pageerror', (e) => errors.push(e.message));
    await stale.goto(base + 'options.html#settings');
    await stale.waitForSelector('#pushOn:enabled');
    assert.deepEqual(await stale.evaluate(() => ['bark', 'ntfy'].map((k) => document.getElementById(k + 'On').disabled)), [false, false]);
    assert.deepEqual(errors, []);
    await stale.close();
    console.log('✓ 后台返回的设置缺少新字段时，推送开关仍可用');
  }
  await sw.evaluate(async () => {
    const items = {};
    for (let i = 1; i <= 8; i++) {
      const key = 'web:demo:' + i;
      items[key] = { key, platform: 'web', venue: 'Demo Journal', manuscriptId: 'JOURNAL-D-26-0000' + i, title: 'Synthetic manuscript title ' + i,
        status: i === 1 ? 'Accepted' : 'Under Review', unseen: true, lastChangedAt: Date.now(), history: [] };
    }
    await chrome.storage.local.set({ items });
  });
  await p.reload();
  await p.waitForSelector('#view-settings');
  const checkEdges = async (selector) => assert.ok(await p.evaluate((selector) => {
    const rect = (s) => document.querySelector(s).getBoundingClientRect();
    const { left, right } = rect(selector);
    return left === rect('#home').left && right === rect('#refreshAll').right;
  }, selector), selector + ' 与顶栏左右对齐');
  for (const width of [320, 390, 480, 768, 1280]) {
    await p.setViewportSize({ width, height: 760 });
    await p.evaluate(() => document.fonts.ready.then(() => true));
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'settings ' + width);
    await checkEdges('.setlist');
    if (width === 390) {
      await p.hover('[aria-describedby=wechatTip]');
      assert.ok(await p.evaluate(() => {
        const rect = (s) => document.querySelector(s).getBoundingClientRect();
        const mid = (s) => rect(s).y + rect(s).height / 2;
        return Math.abs(mid('#pushOn') - mid('.push-title')) < 1 && rect('#wechatTip').right <= rect('#notify').right
          && [...document.querySelectorAll('.set .dd.sel')].every((el) => el.getBoundingClientRect().right === rect('#notify').right);
      }), '窄屏微信开关对齐标题，推送说明不越界，所有下拉靠右对齐');
    }
  }
  await p.waitForTimeout(3200);
  assert.equal(Object.values((await send('state')).items).filter((i) => i.unseen).length, 8);
  // 诊断报告：稿件状态可用于排查，标题和稿件号不出现；提交后直接查进度
  await p.evaluate(() => {
    const replies = [
      { id: '20261212-abcdef', key: 'fake' },
      { id: '20261221-abcdef', key: 'fake', issue: 84 },
      { id: '20261221-aaaaaa', key: 'fake' },
      { id: '20261221-bbbbbb', key: 'fake' },
    ];
    globalThis.progress = { '20261212-abcdef': { state: 'received' }, '20261221-abcdef': { state: 'closed', issue: null } };
    globalThis.fetch = async (url, o) => {
      if (url.endsWith('/status')) return Response.json(globalThis.progress);
      globalThis.sent = JSON.parse(o.body);
      return Response.json(replies.shift());
    };
  });
  await p.click('#sendReport');
  await p.fill('dialog textarea', 'e2e note');
  await p.setInputFiles('dialog [type=file]', join(root, 'icons/128.png'));
  const canvas = p.locator('dialog canvas');
  await canvas.waitFor();
  const box = await canvas.boundingBox();
  const pixels = () => canvas.evaluate((el) => el.toDataURL());
  const original = await pixels();
  await p.mouse.move(box.x+5, box.y+5);
  await p.mouse.down();
  await p.mouse.move(box.x+50, box.y+50);
  await p.mouse.up();
  assert.notEqual(await pixels(), original);
  await p.click('dialog [data-undo]');
  assert.equal(await pixels(), original);
  await p.click('dialog [data-send]');
  await p.waitForSelector('dialog [data-status]');
  assert.equal(await p.innerText('dialog code'), '20261212-abcdef');
  assert.equal(await p.locator('dialog button').count(), 2);
  assert.equal(await p.locator('dialog a').count(), 0);
  const sent = await p.evaluate(() => globalThis.sent);
  assert.equal(sent.from, 'settings');
  assert.ok(!sent.focus && !sent.siteUrl);
  assert.equal(sent.note, 'e2e note');
  assert.match(sent.image, /^data:image\/jpeg;base64,/);
  assert.equal(sent.manuscripts.length, 8);
  assert.ok(sent.manuscripts.every((m) => m.idShape === 'AAAAAAA-A-99-99999' && m.status));
  assert.doesNotMatch(JSON.stringify(sent), /Synthetic manuscript|JOURNAL-D-26/);
  await p.click('dialog [data-status]');
  const rows = p.locator('dialog [data-list] p');
  assert.equal(await rows.locator('.small').innerText(), '20261212-abcdef');
  assert.match(await rows.innerText(), / · (反馈|Feedback) · (已收到|Received)/);
  assert.equal(await rows.locator('a').count(), 0);
  await p.click('dialog [data-close]');
  await p.click('#sendReport');
  await platform.selectOption('scholarone');
  await p.selectOption('dialog [name=category]', 'missing');
  await p.uncheck('dialog [type=checkbox]');
  await p.fill('dialog textarea', 'manual');
  await p.click('dialog [data-send]');
  const issueUrl = 'https://github.com/mituan-ai/manuscript-tracker/issues/84';
  const link = p.getByRole('link', { name: 'GitHub #84', exact: true });
  assert.equal(await link.innerText(), 'GitHub #84');
  assert.equal(await link.getAttribute('href'), issueUrl);
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.match(await p.innerText('dialog #reportTitle'), /^(已收到反馈|Feedback received)$/);
  assert.doesNotMatch(await p.innerText('dialog'), /20261221-abcdef/);
  assert.match(await p.locator('dialog button').innerText(), /^(完成|Done)$/);
  const limited = await p.evaluate(() => globalThis.sent);
  assert.ok(limited.version && limited.browser && limited.os && limited.uiLang);
  assert.equal(limited.platform, 'scholarone');
  assert.deepEqual(limited.platforms, {});
  assert.ok(!limited.logs && !limited.manuscripts && !limited.connections && !limited.image);
  await p.click('dialog [data-close]');
  await p.waitForSelector('dialog.report', { state: 'detached' });
  await p.click('#receipts');
  assert.equal(await rows.first().locator('.small a').innerText(), '#84');
  assert.equal(await rows.first().locator('a').getAttribute('href'), issueUrl);
  assert.match(await rows.first().innerText(), / · (查不到稿件|Missing manuscript) · (已处理|Resolved)/);
  assert.equal(await rows.nth(1).locator('.small').innerText(), '20261212-abcdef');
  await p.click('dialog [data-close]');
  await p.waitForSelector('dialog.report', { state: 'detached' });
  await p.evaluate(() => { globalThis.progress['20261221-abcdef'].issue = 85; });
  await p.click('#receipts');
  assert.equal(await rows.first().locator('.small a').innerText(), '#85');
  await p.click('dialog [data-close]');
  await p.waitForSelector('dialog.report', { state: 'detached' });
  await p.evaluate(async () => {
    const state = await chrome.runtime.sendMessage({ type: 'ui:state' });
    state.platforms = { wiley: { status: 'error' }, mdpi: { status: 'ok' } };
    state.items['emsubmit:internal'] = { platform: 'emsubmit', manuscriptId: 'internal', title: 'Article A', venue: 'Demo Journal', status: 'Submitted' };
    state.items['rex:id:private'] = { platform: 'rex', manuscriptId: 'private', title: 'Article B', venue: 'Demo Journal', status: 'Submitted' };
    await (await import('./feedback.js')).openReport({ state });
  });
  assert.equal(await platform.inputValue(), ''); // 不能仅因唯一失败就选 Wiley
  const focus = p.locator('dialog [name=focus]');
  const labels = await focus.locator('option').allTextContents();
  assert.ok(labels.includes('Article A · Demo Journal · Submitted') && labels.includes('Article B · Demo Journal · Submitted'));
  assert.doesNotMatch(labels.join(' '), /internal|private/);
  assert.equal(new Set(labels).size, labels.length);
  await focus.selectOption('0');
  assert.equal(await focus.getAttribute('title'), labels[1]);
  assert.equal(await platform.inputValue(), 'web');
  await p.selectOption('dialog [name=category]', 'support');
  assert.ok(await focus.isHidden());
  const siteUrl = 'https://demo.example.org/JOURNAL-D-26-00001?user=author@example.org#login';
  const note = 'JOURNAL-D-26-00001\nauthor@example.org';
  await p.fill('dialog [name=siteUrl]', siteUrl);
  await p.fill('dialog textarea', note);
  await p.uncheck('dialog [type=checkbox]');
  await p.click('dialog [data-send]');
  await p.waitForSelector('dialog [data-status]');
  const request = await p.evaluate(() => globalThis.sent);
  assert.equal(request.siteUrl, siteUrl);
  assert.equal(request.note, note);
  assert.equal(request.from, 'dashboard');
  assert.ok(!('focus' in request) && !('manuscripts' in request));
  await p.click('dialog [data-close]');
  await p.waitForSelector('dialog.report', { state: 'detached' });
  // 从指定稿件直接打开申请表，完整诊断同样不能带上指定稿件及其候选信息。
  await p.evaluate(async () => {
    const state = await chrome.runtime.sendMessage({ type: 'ui:state' });
    await (await import('./feedback.js')).openReport({ state, category: 'support', context: { focus: 'web:demo:1' } });
  });
  assert.ok(await focus.isHidden());
  await p.fill('dialog [name=siteUrl]', 'https://demo.example.org/app');
  await p.click('dialog [data-send]');
  await p.waitForSelector('dialog [data-status]');
  const fullRequest = await p.evaluate(() => globalThis.sent);
  assert.ok(!('focus' in fullRequest));
  assert.ok(fullRequest.manuscripts.every((m) => !('candidates' in m)));
  await p.click('dialog [data-close]');
  // 页面里没接住的异常记进日志，带调用栈
  await p.evaluate(() => setTimeout(() => Promise.reject(new Error('e2e-crash'))));
  await waitUntil(() => p.evaluate(async () => ((await chrome.storage.local.get('logs')).logs || []).some((l) => l.msg.includes('e2e-crash') && l.stack)), () => '未记录异常和调用栈');
  await open('manuscripts');
  await p.waitForSelector('.ms');
  await checkEdges('.journal');
  await waitUntil(async () => Object.values((await send('state')).items).some((i) => !i.unseen), () => '可见稿件仍全部未读');
  assert.ok((await send('state')).items['web:demo:1'].unseen);
  await p.click('[data-filter=ended]');
  await p.click('[data-ended=rejected]');
  await p.fill('#search', 'Under Review');
  assert.ok(await p.isHidden('#endedFilters'));
  assert.equal(await p.locator('.ms').count(), 7);
  await p.fill('#search', '');
  assert.ok(await p.isVisible('[data-ended=rejected][aria-pressed=true]'));
  await p.fill('#search', 'not-in-results');
  await open('ms=web%3Ademo%3A1');
  await p.waitForSelector('.ms[aria-expanded=true]');
  assert.equal(await p.inputValue('#search'), '');
  await p.fill('#search', 'not-in-results');
  await send('openPanel', { hash: '#ms=web%3Ademo%3A1' });
  await p.waitForSelector('.ms[aria-expanded=true]');
  assert.equal(await p.inputValue('#search'), '');
  await p.click('[data-report-item]');
  assert.equal(await focus.locator('option:checked').innerText(), 'JOURNAL-D-26-00001 · Demo Journal · Accepted');
  assert.match(await focus.locator('option').nth(1).innerText(), /Under Review/);
  await p.click('dialog [data-preview]');
  const preview = JSON.parse(await p.locator('dialog pre').innerText());
  assert.equal(preview.from, 'item');
  assert.equal(preview.focus, sent.manuscripts.find((m) => m.status === 'Accepted').id);
  await p.selectOption('dialog [name=category]', 'support');
  assert.ok(await focus.isHidden() && await p.isHidden('dialog pre'));
  await p.click('dialog [data-preview]');
  assert.ok(!('focus' in JSON.parse(await p.locator('dialog pre').innerText())));
  await p.selectOption('dialog [name=category]', 'stale');
  assert.ok(await focus.isVisible() && await p.isHidden('dialog [name=siteUrl]'));
  assert.match(await focus.locator('option:checked').innerText(), /Demo Journal · Accepted/);
  await p.click('dialog [data-preview]');
  assert.equal(JSON.parse(await p.locator('dialog pre').innerText()).focus, preview.focus);
  await p.evaluate(() => {
    globalThis.fetch = async (_, o) => { globalThis.sent = JSON.parse(o.body); return Response.json({ id: 'test' }); };
  });
  await p.uncheck('dialog [type=checkbox]');
  await p.fill('dialog textarea', 'manual');
  await p.click('dialog [data-send]');
  await p.waitForSelector('dialog code');
  const itemReport = await p.evaluate(() => globalThis.sent);
  assert.equal(itemReport.focus, preview.focus);
  assert.deepEqual(itemReport.manuscripts, [{ id: preview.focus, platform: 'web', venue: 'Demo Journal', status: 'Accepted' }]);
  assert.ok(!itemReport.logs && !itemReport.connections && !itemReport.pages);
  await p.click('dialog [data-close]');
  await p.goto(base + 'popup.html');
  await p.evaluate(async (text) => {
    await chrome.storage.local.set({ platforms: { wiley: { status: 'parse-error' } } });
    chrome.tabs.query = async () => [{ url: 'https://track.authorhub.elsevier.com/?uuid=' + text }];
    await import('./popup.js?mock-tab');
  }, text);
  await p.waitForSelector('#hereAdd');
  await p.waitForSelector('a.ms');
  assert.equal(await p.locator('.ms').first().evaluate((el) => el.tabIndex), 0);
  await p.click('#footer [data-report]');
  assert.equal(await platform.inputValue(), 'elsevier');
  const urlField = p.locator('dialog [name=siteUrl]');
  assert.ok(await urlField.isHidden());
  await p.selectOption('dialog [name=category]', 'support');
  await urlField.waitFor();
  assert.equal(await urlField.inputValue(), 'https://track.authorhub.elsevier.com/');
  await p.click('dialog [data-preview]');
  const popup = JSON.parse(await p.locator('dialog pre').innerText());
  assert.equal(popup.from, 'popup');
  assert.equal(popup.here, 'track.authorhub.elsevier.com');
  assert.equal(popup.shown.reviewing, 7);
  await p.keyboard.press('Escape');
  // Nature 总页由真实的标签页加载事件触发，只有分刊请求用合成的 eJP 响应。
  await open('settings');
  const spd = 'https://mts-spd.nature.com/apps/spd.plex?example=1';
  const journal = 'mts-demo.nature.com';
  const journalUrl = 'https://' + journal + '/cgi-bin/main.plex';
  const spdTab = await ctx.newPage();
  const spdBody = naturePage([journalUrl + '?el=private1', journalUrl + '?el=private2']);
  await spdTab.route(spd, (route) => route.fulfill({ contentType: 'text/html', body: spdBody }));
  await sw.evaluate(() => {
    globalThis.natureCalls = [];
    globalThis.fetch = async (url) => {
      globalThis.natureCalls.push(url);
      const body = url.endsWith('form_type=home')
        ? '<title>Demo Journal</title><div id="author-contents"><a href="?form_type=view_ms&ms_id=5">Details</a></div>'
        : '<table><tr><th>Manuscript #</th><td>DEMO-005</td></tr><tr><th>Current Stage</th><td>Under Review</td></tr></table>';
      return Object.defineProperty(new Response(body), 'url', { value: url });
    };
  });
  await spdTab.goto(spd);
  await waitUntil(async () => (await send('state')).sessions.aip?.sites.length, () => '打开 Nature 总页没有自动加入期刊');
  await idle();
  const nature = await send('state');
  assert.deepEqual(nature.sessions.aip.sites, [[journal, 'Demo Journal']]);
  assert.equal(nature.items['aip:' + journal + ':DEMO-005'].status, 'Under Review');
  assert.doesNotMatch(JSON.stringify(nature.items), /SPD-001|el=private/);
  const spdId = await sw.evaluate(async (url) => (await chrome.tabs.query({})).find((tab) => tab.url === url).id, spd);
  await send('natureSpd', { tabId: spdId });
  await idle();
  assert.deepEqual(await sw.evaluate(() => globalThis.natureCalls), [journalUrl + '?form_type=home', journalUrl + '?form_type=view_ms&ms_id=5']);
  assert.ok((await send('session', { id: 'aip', family: 'springer-nature', connect: false })).ok);
  await spdTab.reload();
  assert.ok((await send('natureSpd', { tabId: spdId })).off);
  assert.equal((await send('state')).sessions.aip, null);
  // 模拟浏览器只允许总页，直到用户点一次授权；仍用真实标签页和注入脚本。
  await sw.evaluate((origin) => {
    const contains = chrome.permissions.contains.bind(chrome.permissions);
    chrome.permissions.contains = async (opts) => opts.origins?.includes(origin)
      ? !!(await chrome.storage.session.get('natureAllowed')).natureAllowed : contains(opts);
  }, 'https://' + journal + '/*');
  await p.goto(base + 'popup.html');
  await p.evaluate(async (tab) => {
    chrome.tabs.query = async () => [tab];
    chrome.permissions.request = async ({ origins }) => {
      globalThis.natureGrant = origins;
      await chrome.storage.session.set({ natureAllowed: true });
      return true;
    };
    await import('./popup.js?mock-nature');
  }, { id: spdId, url: spd });
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.natureGrant), ['https://' + journal + '/*']);
  assert.deepEqual((await send('state')).sessions.aip.sites, [[journal, 'Demo Journal']]);
  await spdTab.close();
  await send('session', { id: 'aip', family: 'springer-nature', connect: false });
  await sw.evaluate(() => chrome.storage.local.remove('state:aip'));
  console.log('✓ Nature 跨刊页自动发现分刊、去重查询、断开后不自动重连、弹窗按刊授权');
  // 从稿件详情页连接时，即使首次查询失败，也不能把标签页标题当成刊名。
  const peerSite = 'example.peerx-press.org';
  await sw.evaluate(() => {
    globalThis.fetch = async (url) => Object.defineProperty(new Response('<main>Unavailable</main>'), 'url', { value: url });
  });
  assert.ok((await send('session', { id: 'aip', connect: true, journal: 'EX-12345 --WORKON--',
    url: 'https://' + peerSite + '/cgi-bin/main.plex?form_type=ms_details_expanded' })).ok);
  await idle();
  assert.deepEqual((await send('state')).sessions.aip.sites, [[peerSite, peerSite]]);
  await send('session', { id: 'aip', family: 'aip', connect: false });
  await sw.evaluate(() => chrome.storage.local.remove('state:aip'));
  console.log('✓ eJP 从详情页连接且首次查询失败时用主机名');
  // 旧版 web 数据走恢复和升级共用的迁移。模拟期刊权限和响应，实际运行弹窗、存储、后台与 offscreen。
  await open('settings');
  const site = 'advances-submit.agu.org';
  const aguHome = 'https://' + site + '/cgi-bin/main.plex?form_type=home';
  const oldKey = 'web:' + site + ':2026AV000001';
  const aguKey = 'aip:' + site + ':2026AV000001';
  await sw.evaluate(async ({ site, aguHome, oldKey }) => {
    globalThis.fetch = async () => new Response('{"stage":0}', { headers: { 'Content-Type': 'application/json' } });
    const url = aguHome + '&temporary=1';
    const page = { site, url, journal: 'AGU Advances', more: [url], lastOkAt: 10 };
    const old = { key: oldKey, platform: 'web', site, url, venue: page.journal, manuscriptId: '2026AV000001', title: 'Synthetic title', submittedAt: 5,
      status: 'Submitted', history: [{ status: 'Submitted', at: 10, initial: true }], unseen: true, unlinked: ['EX-2'] };
    const pages = { [site]: page }, items = { [oldKey]: old };
    for (const [host, addedAt] of [['www', 20], ['submit', 10]]) {
      const site = (host === 'www' ? '' : 'submit.') + 'editorialmanager.com/demo';
      const url = 'https://' + host + '.editorialmanager.com/Demo/list';
      pages[site] = { site, url, journal: 'Demo', addedAt };
      const key = 'web:' + site + ':EM-1';
      items[key] = { ...old, key, site, url, manuscriptId: 'EM-1', unseen: host === 'www' };
    }
    await chrome.storage.local.set({ items, 'state:web': { pages } });
  }, { site, aguHome, oldKey });
  const legacy = await send('exportBackup', { password });
  assert.ok(legacy.ok);
  // 本机已经移除了新版站点。导入旧备份时也不能重新登记。
  await sw.evaluate(async () => {
    const state = await chrome.storage.local.get('state:web');
    delete state['state:web'].pages['submit.editorialmanager.com/demo'];
    await chrome.storage.local.set(state);
  });
  const imported = await send('importBackup', { password, text: legacy.text });
  assert.ok(imported.ok);
  assert.equal(imported.pages, 0);
  await idle();
  const migrated = await send('state');
  assert.ok(!migrated.web.some((w) => w.site === site));
  assert.ok(!migrated.items[oldKey]);
  assert.equal(migrated.items[aguKey].url, aguHome);
  assert.deepEqual(migrated.items[aguKey].unlinked, ['EX-2']);
  assert.equal(migrated.items[aguKey].unseen, true);
  assert.deepEqual(migrated.sessions.aip.sites, [[site, 'AGU Advances']]);
  assert.doesNotMatch(JSON.stringify(migrated.sessions.aip), /temporary/);
  const em = 'editorialmanager.com/demo';
  for (const path of ['submissions', 'list']) {
    const blocked = await send('webAdd', { url: emSite + '/DEMO/' + path, rows: [{ id: 'EM-2', status: 'Submitted' }] });
    assert.equal(blocked.ok, false);
  }
  assert.ok(!(await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts()))
    .some((s) => s.js.includes('content/capture.js') && s.matches.includes(emSite + '/*')));
  const repeat = await send('webAdd', { url: 'https://www.editorialmanager.com/DEMO/list',
    folders: ['https://www.editorialmanager.com/DEMO/other'], rows: [{ id: 'EM-1', status: 'Submitted' }] });
  assert.equal(repeat.first, false);
  const refreshed = await send('state');
  assert.deepEqual(refreshed.web.map((w) => [w.site, w.host, w.count, w.more || []]), [[em, 'www.editorialmanager.com', 1, [
    'https://www.editorialmanager.com/DEMO/list', 'https://www.editorialmanager.com/DEMO/other',
  ]]]);
  const emRows = Object.values(refreshed.items).filter((it) => it.platform === 'web');
  assert.deepEqual(emRows.map((it) => [it.key, it.history.length, !!it.unseen]), [['web:' + em + ':EM-1', 1, false]]);
  assert.ok((await send('webRemove', { site: em })).ok);
  assert.ok(!Object.values((await send('state')).items).some((it) => it.platform === 'web'));
  console.log('✓ EM 备份恢复移除新版网页入口、拒绝重新添加、旧版保留已读与同源授权');
  await p.goto(base + 'popup.html');
  const agu = {
    home: '<div id="author-contents"><a href="?form_type=view_ms&ms_id=123">Check Status</a></div>',
    view_ms: '<table><tr><th>Manuscript #</th><td>2026AV000001</td></tr><tr><th>Current Stage</th><td>Under Review</td></tr></table>',
  };
  const icon = await p.evaluate(async () => [...new Uint8Array(await (await fetch(chrome.runtime.getURL('icons/128.png'))).arrayBuffer())]);
  await sw.evaluate(({ agu, icon }) => {
    chrome.permissions.contains = async () => true;
    globalThis.aguCalls = [];
    globalThis.fetch = async (url) => {
      // 迁移后的第一次状态变化也会通知。Chrome 读取本地通知图标时不走期刊接口。
      if (url === 'icons/128.png') return new Response(new Uint8Array(icon), { headers: { 'Content-Type': 'image/png' } });
      globalThis.aguCalls.push(url);
      const body = agu[new URL(url).searchParams.get('form_type')];
      return Object.defineProperty(new Response(globalThis.accept ? body.replace('Under Review', 'Accepted') : body), 'url', { value: url });
    };
  }, { agu, icon });
  await p.evaluate(async (aguHome) => {
    chrome.tabs.query = async () => [{ id: 1, url: aguHome + '&temporary=1', title: 'AGU Advances' }];
    chrome.permissions.contains = async () => false;
    chrome.permissions.request = async ({ origins }) => { globalThis.requested = origins; return true; };
    chrome.scripting.executeScript = async () => [];
    await import('./popup.js?mock-agu');
  }, aguHome);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requested), ['https://' + site + '/*']);
  const added = await send('state');
  assert.equal(added.items[aguKey].status, 'Under Review');
  assert.equal(added.items[aguKey].venue, 'AGU Advances');
  assert.equal(added.items[aguKey].title, 'Synthetic title');
  assert.equal(added.items[aguKey].submittedAt, 5);
  assert.equal(added.items[aguKey].url, aguHome);
  assert.equal(added.items[aguKey].history[0].status, 'Submitted');
  assert.deepEqual(await sw.evaluate(() => globalThis.aguCalls), [aguHome, aguHome.replace('home', 'view_ms&ms_id=123')]);
  await sw.evaluate(() => { globalThis.accept = true; });
  await send('refresh', { id: 'aip' });
  await idle();
  const after = await send('state');
  assert.equal(after.platforms.aip.status, 'ok');
  assert.deepEqual(Object.keys(after.items).filter((k) => k.includes(site)), [aguKey]);
  const changed = after.items[aguKey];
  assert.equal(changed.status, 'Accepted');
  assert.equal(changed.url, aguHome);
  assert.ok(changed.history.some((e) => e.from === 'Under Review' && e.status === 'Accepted'));
  console.log('✓ AGU Advances 旧记录迁移、按期刊允许、固定首页、后台状态变化和历史');
  // Spectrum 未登录时仍是同源 200。只有点右侧 Login 才去 CONNECT，左侧是独立的本地密码框。
  {
    const siam = 'simax.siam.org', asm = 'spectrum.msubmit.net';
    const home = 'https://' + asm + '/cgi-bin/main.plex?form_type=home';
    const siamHome = home.replace(asm, siam);
    const sso = home.replace('=home', '=sso_site_redirect&site_nm=connect');
    const authorize = 'https://asmj.scienceconnect.io/api/oauth/authorize';
    const author = home.replace('=home', '=display_home_dt');
    const login = `<INPUT ID="login"><INPUT TYPE="password" id="password"><input type="submit" id="submit_login">
      <div class="sso-login-container"><input type="button" id="sso-login-btn" value="Login" onclick="location.href='${sso}'">
      <a href="${sso}">New users: Register here.</a></div>`;
    const body = '<div id="author-contents"></div>';
    const original = await sw.evaluate(async ({ siam, asm, siamHome, home, login, body }) => {
      const state = await chrome.storage.local.get('state:aip');
      await chrome.storage.local.set({ 'state:aip': { connected: true, expired: [asm], sites: {
        [siam]: { journal: 'SIAM', okAt: 1, count: 0 }, [asm]: { journal: 'Microbiology Spectrum', okAt: 1, count: 0 },
      } } });
      const { fetch } = globalThis;
      const create = chrome.tabs.create;
      const contains = chrome.permissions.contains;
      globalThis.spectrum = { tabs: [], fetch, create, contains, signed: false, granted: false };
      chrome.permissions.contains = async ({ origins }) => !origins.includes('https://*.scienceconnect.io/*') || spectrum.granted;
      chrome.tabs.create = (opts) => {
        spectrum.tabs.push([opts.url, opts.active]);
        return create(opts);
      };
      globalThis.fetch = async (url) => {
        if (url === siamHome) return new Response('Just a moment', { status: 403 });
        if (url !== home) return fetch(url);
        return Object.defineProperty(new Response(spectrum.signed ? body : login), 'url', { value: home });
      };
      return state;
    }, { siam, asm, siamHome, home, login, body });
    const page = (route, body) => route.fulfill({ contentType: 'text/html', body });
    await ctx.route(siamHome, (route) => page(route, body));
    await ctx.route(home, (route) => page(route, login));
    await ctx.route(sso, (route) => route.fulfill({ status: 302, headers: { location: authorize } }));
    await ctx.route(authorize, (route) => page(route, `<script>location.replace('${author}')</script>`));
    await ctx.route(author, async (route) => {
      await sw.evaluate(() => { spectrum.signed = true; });
      await page(route, body);
    });
    await open('accounts/asm');
    await p.waitForSelector('[data-login-grant=aip]');
    const hint = await p.locator('[data-family=asm] [data-session=aip] [data-who] .bad').innerText();
    assert.match(hint, /CONNECT/);
    assert.doesNotMatch(hint, /%2A|\*/i);
    assert.ok(!(await send('state')).creds.creds['aip:' + asm]);
    await sw.evaluate(() => { spectrum.granted = true; });
    assert.ok(await p.evaluate(() => chrome.permissions.contains({ origins: ['https://*.msubmit.net/*', 'https://*.scienceconnect.io/*'] })));
    assert.ok((await send('refresh', { id: 'aip' })).ok);
    await idle(16000);
    const result = await send('state');
    assert.deepEqual(await sw.evaluate(() => spectrum.tabs), [[siamHome, false], [sso, false]]);
    assert.equal(result.platforms.aip.status, 'ok', result.platforms.aip.message);
    assert.deepEqual(result.sessions.aip.expired, []);
    for (const url of [siamHome, home, sso, authorize, author]) await ctx.unroute(url);
    await sw.evaluate(async (state) => {
      globalThis.fetch = spectrum.fetch;
      chrome.tabs.create = spectrum.create;
      chrome.permissions.contains = spectrum.contains;
      delete globalThis.spectrum;
      await chrome.storage.local.set(state);
    }, original);
    console.log('✓ SIAM 先经标签页读取，Spectrum 无本刊账号时通过同刊 CONNECT 入口借会话续登');
  }
  // 同时追踪一本正常的 AGU 和上次查到 0 篇的 ASM。真实标签页跳到 CONNECT，后台请求只在回刊后恢复。
  {
    const asm = 'spectrum.msubmit.net';
    const home = 'https://' + asm + '/cgi-bin/main.plex?form_type=home';
    const author = home.replace('=home', '=display_home_dt');
    const login = 'https://asmj.scienceconnect.io/login';
    const grant = 'https://asmj.scienceconnect.io/*';
    const body = '<title>Microbiology Spectrum</title><div id="author-contents"></div>';
    let mode = 'session', visits = 0;
    const submissions = [];
    await open('settings');
    await p.evaluate(async () => {
      const { setCredential } = await import('../lib/vault.js');
      await setCredential('wiley', 'wiley@example.test', 'wiley-only');
      await setCredential('aip', 'shared@example.test', 'aip-only');
    });
    await sw.evaluate(async ({ asm, home, login, body, grant }) => {
      const { 'state:aip': state } = await chrome.storage.local.get('state:aip');
      state.sites[asm] = { journal: 'Microbiology Spectrum', okAt: 1, count: 0 };
      await chrome.storage.local.set({ 'state:aip': state });
      const fetch = globalThis.fetch;
      globalThis.fetch = async (url) => url !== home ? fetch(url) :
        Object.defineProperty(new Response(globalThis.asmOk ? body : ''), 'url', { value: globalThis.asmOk ? home : login + '?private=1' });
      const create = chrome.tabs.create.bind(chrome.tabs);
      chrome.tabs.create = async (opts) => {
        if (opts.url === home) globalThis.asmActive = opts.active;
        return create(opts);
      };
      chrome.permissions.contains = async ({ origins }) => !origins.includes(grant) || !!(await chrome.storage.session.get('asmGrant')).asmGrant;
    }, { asm, home, login, body, grant });
    const page = (route, body) => route.fulfill({ contentType: 'text/html', body });
    await ctx.route(home, (route) => page(route, `<script>location.replace('${login}${mode === 'join' ? '/join' : ''}')</script>`));
    await ctx.route(author, async (route) => {
      await sw.evaluate(() => { globalThis.asmOk = true; });
      await page(route, body);
    });
    await ctx.route(login, (route) => {
      visits++;
      return page(route, mode === 'session' ? `<script>setTimeout(() => location.replace('${author}'), 300)</script>` :
        `<form><input id="email-input"><button type="submit" id="sign-in-btn">Continue</button></form>
        <script>
          const form = document.querySelector('form');
          form.onsubmit = e => {
            e.preventDefault();
            const input = form.querySelector('input');
            if (input.type !== 'password') {
              if (input.value === 'asm@example.test') form.innerHTML = '<input type="password"><button type="submit">Sign in</button>';
              else location.replace('/wrong-account');
            } else location.replace(input.value === 'asm-only' ? '/success' : '/wrong-account');
          };
        </script>`);
    });
    await ctx.route('https://asmj.scienceconnect.io/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/login/join') return page(route, '<h1>Authorization Required</h1><form><input name="email"><button type="submit" onclick="window.clicked=true;return false">Confirm</button></form>');
      if (!['/success', '/wrong-account'].includes(path)) return route.fallback();
      submissions.push(path);
      return page(route, `<script>location.replace('${author}')</script>`);
    });
    const renew = async (next, save = false) => {
      mode = next;
      await sw.evaluate(() => { globalThis.asmOk = false; });
      const result = save ? await send('saveCred', { id: 'aip:' + asm, username: 'asm@example.test', password: 'asm-only' }) : await send('refresh', { id: 'aip' });
      assert.ok(result.ok);
      await idle(16000);
      return send('state');
    };
    const renewed = await renew('session');
    assert.equal(await sw.evaluate(() => globalThis.asmActive), false);
    assert.equal(visits, 1);
    assert.equal(renewed.platforms.aip.status, 'ok', renewed.platforms.aip.message);
    assert.deepEqual(renewed.sessions.aip.expired, []);
    assert.doesNotMatch(JSON.stringify(renewed.sessions.aip), /private/);
    const missing = await renew('form');
    assert.equal(missing.platforms.aip.status, 'partial');
    assert.deepEqual(missing.sessions.aip.expired, ['Microbiology Spectrum']);
    assert.deepEqual(submissions, []);
    await open('all');
    await p.locator('#alerts').getByText(/Microbiology Spectrum/).waitFor();
    await open('accounts/asm');
    await p.evaluate(() => {
      chrome.permissions.contains = async () => false;
      chrome.permissions.request = async ({ origins }) => {
        globalThis.asmOrigins = origins;
        await chrome.storage.session.set({ asmGrant: true });
        return true;
      };
    });
    mode = 'session';
    await p.click('[data-login-grant=aip]');
    await waitUntil(() => visits === 3, () => '允许 CONNECT 后没有尝试续登');
    await idle(12000);
    assert.deepEqual(await p.evaluate(() => globalThis.asmOrigins), [grant]);
    assert.deepEqual((await send('state')).sessions.aip.expired, []);
    const signed = await renew('form', true);
    assert.equal(signed.platforms.aip.status, 'ok', signed.platforms.aip.message);
    assert.deepEqual(submissions, ['/success']);
    assert.deepEqual(signed.sessions.aip.expired, []);
    assert.ok(!ctx.pages().some((t) => t.url() === author));
    const consent = await renew('join');
    assert.ok(consent.platforms.aip.tabId);
    assert.deepEqual(consent.sessions.aip.expired, ['Microbiology Spectrum']);
    const join = ctx.pages().find((t) => t.url() === login + '/join');
    assert.ok(join);
    assert.equal(await join.locator('input').inputValue(), '');
    assert.ok(!await join.evaluate(() => window.clicked));
    await join.close();
    for (const family of ['asm', 'agu', 'aip']) await send('session', { id: 'aip', family, connect: false });
    await sw.evaluate(() => { chrome.permissions.contains = async () => true; });
    console.log('✓ ASM 通过 CONNECT 续登、无账号提示过期、按域授权、用本刊账号两步登录、授权页交给本人');
  }
  // T&F：模拟两个站点的可选权限和看板响应。实际创建工作标签页，借 Playwright 把读取函数送入模拟页。
  const dashboard = 'https://rp.tandfonline.com/dashboard/';
  await ctx.route(dashboard, (route) => route.fulfill({ contentType: 'text/html', body: '<app-submission-list></app-submission-list>' }));
  await p.goto(base + 'popup.html');
  await p.exposeFunction('readMockDashboard', async () => {
    const tab = ctx.pages().find((t) => t.url() === dashboard);
    await tab.evaluate(() => {
      setTimeout(() => {
        document.querySelector('app-submission-list').innerHTML = `<app-submission>
          <label>SUBMISSION</label><span>DEMO-27</span><label>TITLE</label><div>Example paper</div>
          <label>JOURNAL</label><span>Demo Journal</span><label>STATUS</label><span>With Journal Administrator</span>
        </app-submission>`;
      }, 200);
    });
    return tab.evaluate(readDashboard);
  });
  await sw.evaluate((dashboard) => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    const get = chrome.tabs.get.bind(chrome.tabs);
    const execute = chrome.scripting.executeScript.bind(chrome.scripting);
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === dashboard) {
        globalThis.dashboardTab = tab.id;
        globalThis.dashboardActive = opts.active;
      }
      return tab;
    };
    chrome.tabs.get = async (id) => {
      const tab = await get(id);
      return id === globalThis.dashboardTab ? { ...tab, url: dashboard } : tab;
    };
    chrome.scripting.executeScript = async (opts) => {
      if (opts.target.tabId !== globalThis.dashboardTab) return execute(opts);
      return [{ result: await chrome.runtime.sendMessage({ type: 'mock:' + opts.func.name }) }];
    };
  }, dashboard);
  await p.evaluate(async (url) => {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg.type !== 'mock:readDashboard') return false;
      globalThis.readMockDashboard().then(reply);
      return true;
    });
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-tandf');
  }, dashboard);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://rp.tandfonline.com/*', 'https://accounts.taylorfrancis.com/*']]);
  const scripts = await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  assert.ok(scripts.some((s) => s.js.includes('content/login.js') && s.matches.includes('https://accounts.taylorfrancis.com/*')));
  assert.equal(await sw.evaluate(() => globalThis.dashboardActive), false);
  const tf = await send('state');
  assert.equal(tf.platforms.tandf.status, 'ok', tf.platforms.tandf.message);
  const paper = tf.items['tandf:DEMO-27'];
  assert.equal(paper.venue, 'Demo Journal');
  assert.equal(paper.title, 'Example paper');
  assert.equal(paper.status, 'With Journal Administrator');
  assert.equal(paper.url, dashboard);
  assert.ok(!ctx.pages().some((tab) => tab.url() === dashboard));
  console.log('✓ T&F 弹窗连接、同时申请两站权限、后台标签页等卡片渲染、保存稿件并关闭标签页');
  // 用浏览器实际布局区分隐藏的风险检测和提交后才显示的验证框。只模拟后台消息。
  const acsLogin = 'https://login.acs.org/u/login?state=offline';
  await ctx.route(acsLogin, (route) => route.fulfill({ contentType: 'text/html', body: `<form>
    <input id="username"><input type="password" id="password">
    <div data-captcha-provider="auth0_v2"><input type="hidden" name="captcha" value="passed"><input name="captcha-code" style="display:none">
      <div id="ulp-auth0-v2-captcha"><iframe style="opacity:0"></iframe></div>
    </div>
    <button name="action" type="submit" value="default" aria-hidden="true" tabindex="-1" id="decoy">Hidden</button>
    <button name="action" type="submit" value="default" id="signin">Sign in</button>
  </form>` }));
  const loginPage = await ctx.newPage();
  await loginPage.goto(acsLogin);
  await loginPage.evaluate(() => {
    globalThis.events = [];
    globalThis.mockChrome = { runtime: { id: 'demo', onMessage: { addListener() {} }, async sendMessage(msg) {
      if (msg.type === 'tracker:hello') return { role: 'worker', platform: 'acs', username: 'demo', password: 'test-only' };
      if (msg.page) events.push(msg.page.kind);
      return { ok: true };
    } } };
    document.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      // 提交消耗了验证结果，只有透明的 iframe 时仍不应交接。
      document.querySelector('[name=captcha]').value = '';
      events.push(e.submitter.id);
    };
  });
  const loginSource = readFileSync(join(root, 'content/login.js'), 'utf8');
  await loginPage.addScriptTag({ content: `((chrome) => {\n${loginSource}\n})(globalThis.mockChrome)` });
  await loginPage.waitForFunction(() => events.includes('signin'), null, { timeout: 6000 });
  assert.deepEqual(await loginPage.evaluate(() => events), ['login', 'signin']);
  await loginPage.evaluate(() => { document.querySelector('[name=captcha-code]').style.display = 'block'; });
  await loginPage.waitForFunction(() => events.includes('verification'), null, { timeout: 6000 });
  assert.deepEqual(await loginPage.evaluate(() => events), ['login', 'signin', 'verification']);
  await loginPage.close();
  console.log('✓ ACS 跳过诱饵按钮，带隐藏风险标记提交 1 次，验证框显示后交给用户');
  // ACS：模拟弹窗授权，作者看板在离线浏览器中发出两次请求，检查会话号和令牌没有混用。
  const acsDashboard = 'https://publish.acs.org/app/dashboard';
  const acsCalls = [];
  await ctx.route(acsDashboard, (route) => route.fulfill({ contentType: 'text/html', body: `<script>
    document.cookie = 'e-shop=CHRONOSPRODUCTION=test-sid; path=/';
    document.cookie = 'platform_token=expired; path=/';
    document.cookie = 'token_expires_at=1; path=/';
    localStorage.id_token = 'wrong-token';
    setTimeout(() => {
      document.cookie = 'platform_token=fresh-token; path=/';
      document.cookie = 'token_expires_at=' + (Date.now() + 60000) + '; path=/';
    }, 1700);
  </script>` }));
  await ctx.route('https://publish.acs.org/handlers/api/platform/users/me*', async (route) => {
    acsCalls.push([route.request().url(), route.request().headers().authorization]);
    if (route.request().url().endsWith('=pending')) {
      // 首次确认登录时会话还未生效。之后只更新 cookie，不再导航。
      await route.request().frame().evaluate(() => { document.cookie = 'e-shop=CHRONOSPRODUCTION=test-sid; path=/'; });
      return route.fulfill({ status: 401 });
    }
    return route.fulfill({ json: { value: 'demo-user' } });
  });
  const acsApi = 'https://api-platform-prod.chronoshub.io/Core/Author/AuthorDashboard/dashboard/acs/demo-user';
  await ctx.route(acsApi, (route) => {
    const headers = { 'Access-Control-Allow-Origin': 'https://publish.acs.org', 'Access-Control-Allow-Headers': 'authorization' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    acsCalls.push([route.request().url(), route.request().headers().authorization]);
    const card = { manuscriptId: 'ACS-27', title: 'Example paper', journalName: 'Demo Journal', status: 'Under Review' };
    return route.fulfill({ headers, json: { cardCount: 1, swimlanes: [{ key: 'inProcess', count: 1, cards: [card] }] } });
  });
  await p.goto(base + 'popup.html');
  await sw.evaluate((url) => {
    const create = chrome.tabs.create;
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === url) globalThis.acsActive = opts.active;
      return tab;
    };
  }, acsDashboard);
  await p.evaluate(async (url) => {
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-acs');
  }, acsDashboard);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://publish.acs.org/*', 'https://login.acs.org/*']]);
  assert.equal(await sw.evaluate(() => globalThis.acsActive), false);
  const acsScripts = await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  assert.ok(acsScripts.some((s) => s.js.includes('content/login.js') && s.matches.includes('https://login.acs.org/*')));
  const acs = await send('state');
  assert.equal(acs.platforms.acs.status, 'ok', acs.platforms.acs.message);
  assert.deepEqual(acsCalls, [['https://publish.acs.org/handlers/api/platform/users/me?sessionid=test-sid', undefined], [acsApi, 'Bearer fresh-token']]);
  assert.equal(acs.items['acs:ACS-27'].status, 'Under Review');
  assert.equal(acs.items['acs:ACS-27'].venue, 'Demo Journal');
  assert.doesNotMatch(JSON.stringify(acs), /fresh-token|test-sid|demo-user/);
  assert.ok(!ctx.pages().some((tab) => tab.url() === acsDashboard));
  console.log('✓ ACS 弹窗一次申请两站权限、后台标签页等页面刷新令牌、查用户和看板、保存 1 篇并关闭标签页');
  // 延迟渲染、自动放行和超时兜底都走真实登录脚本、工作标签页、标签页事件和查询队列。
  const callback = 'https://publish.acs.org/app/callback';
  await ctx.route(callback, (route) => route.fulfill({ contentType: 'text/html', body: `<script>
    document.cookie = 'e-shop=CHRONOSPRODUCTION=pending; path=/';
    document.cookie = 'platform_token=fresh-token; path=/';
    document.cookie = 'token_expires_at=' + (Date.now() + 60000) + '; path=/';
    setTimeout(() => history.replaceState({}, '', '/app/dashboard'), 300);
    setTimeout(() => history.replaceState({}, '', '/app/dashboard?ready'), 600);
  </script>` }));
  const loginWithChallenge = (id, mode) => `<form>
    <input id="username"><input type="password" id="password">
    <div data-captcha-provider="auth0_v2">
      ${mode === 'timeout' ? '' : '<input type="hidden" name="captcha">'}
      <div id="${id}" hidden><div><div id="host"></div></div></div>
    </div>
    <button name="action" type="submit">Log In</button>
  </form><script>
    const box = document.querySelector('#${id}');
    const captcha = document.querySelector('[name=captcha]');
    const frame = document.createElement('iframe');
    window.submissions = 0;
    document.querySelector('#password').addEventListener('input', () => setTimeout(() => {
      frame.srcdoc = '<label><input type="checkbox">Verify you are human</label>';
      frame.style.cssText = 'width:387px;height:63px;border:0';
      document.querySelector('#host').attachShadow({ mode: 'closed' }).append(frame);
      box.hidden = false;
      // 自动放行后控件仍显示，登录表单只认 captcha 字段。
      if ('${mode}' === 'auto') setTimeout(() => { captcha.value = 'passed'; }, 1000);
    }, 1500), { once: true });
    document.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      window.submissions++;
      if (captcha?.value && window.submissions === 1) location.href = '${acsDashboard}';
      else if (frame.contentDocument?.querySelector('input')?.checked) location.href = '${callback}';
    };
  </script>`;
  for (const mode of ['auto', 'manual', 'timeout']) {
    acsCalls.length = 0;
    await ctx.clearCookies();
    const timeout = mode === 'timeout';
    const id = timeout ? 'unknown-widget' : 'ulp-auth0-v2-captcha';
    await ctx.route(acsLogin, (route) => route.fulfill({ contentType: 'text/html', body: loginWithChallenge(id, mode) }), { times: 1 });
    await ctx.route(acsDashboard, (route) => route.fulfill({ contentType: 'text/html', body: `<script>location.replace('${acsLogin}')</script>` }), { times: 1 });
    assert.ok((await send('saveCred', { id: 'acs', username: 'demo', password: 'test-only' })).ok);
    await waitUntil(() => ctx.pages().some((t) => t.url() === acsLogin), () => '未打开 ACS 登录页');
    const tab = ctx.pages().find((t) => t.url() === acsLogin);
    tab.setDefaultTimeout(6000);
    await tab.locator('#' + id).waitFor();
    assert.equal(await tab.locator('#username').inputValue(), 'demo');
    assert.equal(await tab.locator('#password').inputValue(), 'test-only');
    assert.equal(await tab.evaluate(() => window.submissions), timeout ? 1 : 0, '有 captcha 字段时不应提前提交');
    if (mode === 'auto') {
      await idle();
      const result = (await send('state')).platforms.acs;
      assert.equal(result.status, 'ok', result.message);
      assert.equal(result.count, 1);
      assert.equal(acsCalls.filter(([url]) => url === acsApi).length, 1);
      assert.ok(tab.isClosed());
      console.log('✓ ACS 验证框延迟显示，自动放行后提交一次并读出 1 篇');
      continue;
    }
    if (timeout) {
      // 只加速后台的 120 秒截止时间。
      await sw.evaluate(() => { globalThis.now = Date.now; Date.now = () => now() + 121000; });
    }
    await idle(13000);
    if (timeout) await sw.evaluate(() => { Date.now = now; });
    const handed = (await send('state')).platforms.acs;
    assert.equal(handed.status, 'need-human');
    if (timeout) assert.ok(handed.ms >= 120000);
    else {
      assert.ok(handed.ms >= 10000 && handed.ms < 14000, `ACS 验证交接耗时 ${handed.ms} ms`);
      assert.equal(await tab.evaluate(() => window.submissions), 0);
      console.log(`✓ ACS 验证框延迟显示且未放行，${handed.ms} ms 后交接，无提前提交`);
    }
    assert.ok(handed.tabId);
    await send('refresh', { id: 'acs' });
    await idle();
    assert.equal((await send('state')).platforms.acs.tabId, handed.tabId, '手动重查不能替换仍在等验证的 ACS 标签页');
    const active = () => sw.evaluate(async (id) => (await chrome.tabs.get(id)).active, handed.tabId);
    assert.equal(await active(), false);
    await send('focusTab', { tabId: handed.tabId });
    assert.equal(await active(), true);
    await tab.frames()[1].getByRole('checkbox').check();
    await tab.getByText('Log In').click();
    await tab.waitForURL(acsDashboard + '?ready');
    await waitUntil(async () => (await send('state')).platforms.acs.status === 'ok', () => 'ACS 人工登录后未自动恢复');
    await idle();
    assert.equal((await send('state')).platforms.acs.tabId, null);
    assert.equal(await sw.evaluate(() => chrome.alarms.get('soon:acs')), undefined);
    assert.deepEqual(acsCalls.filter(([url]) => url !== acsApi).map(([url]) => new URL(url).searchParams.get('sessionid')),
      ['pending', 'test-sid', 'test-sid']);
    assert.equal(acsCalls.filter(([url]) => url === acsApi).length, 1);
    assert.ok(!tab.isClosed());
    await tab.close();
  }
  console.log('✓ ACS 超时和可见 Turnstile 均保留标签页，人工登录后等待会话生效、自动查一次并保留已打开的标签页');
  // OpenReview：与上面一样模拟权限和脚本注入。由工作标签页带会话发请求，接口完全在本地响应。
  const orHome = 'https://openreview.net/';
  const orProfile = '~Demo_Author1';
  const orQueries = [];
  await ctx.route(orHome, (route) => route.fulfill({ contentType: 'text/html', body: '<main>OpenReview</main>' }));
  await ctx.route(/^https:\/\/api2\.openreview\.net\/notes\?/, async (route) => {
    orQueries.push(new URL(route.request().url()).searchParams.get('content.authorids'));
    await route.fulfill({
      headers: { 'Access-Control-Allow-Origin': 'https://openreview.net', 'Access-Control-Allow-Credentials': 'true' },
      json: { notes: [{
        id: 'demo-note', number: 42, invitations: ['Demo.cc/2026/Conference/-/Submission'],
        content: { title: { value: 'Demo submission' }, venue: { value: 'Demo 2026 Poster' } },
        cdate: 1735000000000, tmdate: 1765000000000,
      }] },
    });
  });
  await p.goto(base + 'popup.html');
  await p.exposeFunction('readMockNotes', (args) => ctx.pages().find((tab) => tab.url() === orHome).evaluate(readNotes, args));
  await sw.evaluate(({ orHome, orProfile }) => {
    const create = chrome.tabs.create.bind(chrome.tabs);
    const get = chrome.tabs.get.bind(chrome.tabs);
    const execute = chrome.scripting.executeScript.bind(chrome.scripting);
    const cookie = chrome.cookies.get.bind(chrome.cookies);
    chrome.cookies.get = (opts) => opts.name === 'openreview.user' && opts.url === orHome
      ? Promise.resolve({ value: encodeURIComponent(JSON.stringify({ profile: { id: orProfile } })) }) : cookie(opts);
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === orHome) {
        globalThis.orTab = tab.id;
        globalThis.orActive = opts.active;
      }
      return tab;
    };
    chrome.tabs.get = async (id) => {
      const tab = await get(id);
      return id === globalThis.orTab ? { ...tab, url: orHome } : tab;
    };
    chrome.scripting.executeScript = async (opts) => {
      if (opts.target.tabId !== globalThis.orTab) return execute(opts);
      return [{ result: await chrome.runtime.sendMessage({ type: 'mock:' + opts.func.name, args: opts.args[0] }) }];
    };
  }, { orHome, orProfile });
  await p.evaluate(async (url) => {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg.type !== 'mock:readNotes') return false;
      globalThis.readMockNotes(msg.args).then(reply);
      return true;
    });
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    chrome.scripting.executeScript = async () => [];
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    await import('./popup.js?mock-openreview');
  }, orHome);
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [['https://api2.openreview.net/*', 'https://openreview.net/*']]);
  assert.equal(await sw.evaluate(() => globalThis.orActive), false);
  const orState = await send('state');
  assert.equal(orState.platforms.openreview.status, 'ok', orState.platforms.openreview.message);
  assert.deepEqual(orQueries, [orProfile]);
  assert.equal(orState.items['openreview:demo-note'].manuscriptId, 'Demo 2026 #42');
  assert.equal(orState.items['openreview:demo-note'].status, 'Demo 2026 Poster');
  assert.ok(!ctx.pages().some((tab) => tab.url() === orHome));
  console.log('✓ OpenReview 弹窗一次授权两站、后台标签页按作者查询、保存 1 篇投稿并关闭标签页');
  // Prism 复用上面模拟的可选授权。用保存的账号续登，重读两张表，按稿号入库。
  {
    const id = 'optica';
    await sw.evaluate(() => {
      const origin = 'https://prism.optica.org';
      const login = origin + '/Account/Login';
      const table = (n, row) => `<div id="tabs-${n}"><table class="queue"><thead><tr><th>Start Date</th>
        <th>Manuscript ID</th><th>Title</th><th>Journal</th><th>Process</th></tr></thead><tbody>${row}</tbody></table></div>`;
      const rows = table(1, '') + table(2, '<tr><td>5 3月 2026</td><td>82</td><td>Example</td><td>Demo</td><td>Peer Review</td></tr>');
      const form = '<div id="tabs-1"><form><input name="__RequestVerificationToken" value="mock"><input name="Password" type="password"></form></div>';
      const fetch = globalThis.fetch;
      globalThis.opticaTest = { fetch, methods: [] };
      globalThis.fetch = async (url, opts) => {
        if (!url.startsWith(origin)) return fetch(url, opts);
        opticaTest.methods.push(opts.method);
        if (url === login) {
          opticaTest.ok = opts.body.get('Password') === 'offline' && opts.body.get('__RequestVerificationToken') === 'mock';
          return new Response();
        }
        return Object.defineProperty(new Response(opticaTest.ok ? rows : form), 'url', { value: opticaTest.ok ? url : login });
      };
    });
    assert.ok((await send('saveCred', { id, username: 'author@example.invalid', password: 'offline' })).ok);
    await idle();
    const result = await send('state');
    assert.equal(result.platforms.optica.status, 'ok', result.platforms.optica.message);
    assert.equal(result.items['optica:82'].status, 'Peer Review');
    assert.deepEqual(await sw.evaluate(() => opticaTest.methods), ['GET', 'POST', 'GET']);
    assert.ok((await send('session', { id, connect: false })).ok);
    await sw.evaluate(() => { globalThis.fetch = opticaTest.fetch; delete globalThis.opticaTest; });
    console.log('✓ Optica Prism 保存账号后自动续登一次，重读列表并保存 1 篇合著稿件');
  }
  // NESTOR：后台没有会话而标签页已有登录。模拟可选权限和脚本消息，真实走弹窗、标签页、解析和入库。
  const nestor = 'https://nestor.aanda.org';
  const board = nestor + '/demo/dashboard';
  const cards = ['To-do list', 'In progress', 'Finished'].map((name, i) =>
    '<div class="card"><div class="card-header"><h4>' + name + '</h4></div><ul class="list-group"><li>' +
    (i === 1 ? '<a href="/demo/article/51">Example</a><span class="status">Under review</span>' : '<i>No article</i>') + '</li></ul></div>');
  cards[0] = cards[0].replace('<i>No article</i>', '<div class="article-reference"><span>Reference pending</span> — <span>Article in preparation</span></div>');
  await ctx.route(board, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: cards.join('') }));
  await sw.evaluate(({ board, nestor }) => {
    const create = chrome.tabs.create;
    const get = chrome.tabs.get;
    const send = chrome.tabs.sendMessage.bind(chrome.tabs);
    const fetch = globalThis.fetch;
    globalThis.nestorRequests = [];
    globalThis.fetch = async (url) => {
      if (!url.startsWith(nestor)) return fetch(url);
      globalThis.nestorRequests.push(url);
      return Object.defineProperty(new Response('<form></form>'), 'url', { value: nestor + '/login/demo' });
    };
    chrome.tabs.create = async (opts) => {
      const tab = await create(opts);
      if (opts.url === board) {
        globalThis.nestorTab = tab.id;
        globalThis.nestorActive = opts.active;
      }
      return tab;
    };
    chrome.tabs.get = async (id) => {
      const tab = await get(id);
      return id === globalThis.nestorTab ? { ...tab, url: board } : tab;
    };
    chrome.tabs.sendMessage = (id, msg) => id === globalThis.nestorTab && msg.type === 'tracker:html'
      ? chrome.runtime.sendMessage({ type: 'mock:nestor' }) : send(id, msg);
  }, { board, nestor });
  await p.goto(base + 'popup.html');
  await p.exposeFunction('nestorPage', async () => {
    const tab = ctx.pages().find((t) => t.url() === board);
    return { html: await tab.content(), url: tab.url() };
  });
  await p.evaluate(async (url) => {
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg.type !== 'mock:nestor') return false;
      globalThis.nestorPage().then(reply);
      return true;
    });
    chrome.tabs.query = async () => [{ id: 1, url }];
    chrome.permissions.contains = async () => false;
    globalThis.requests = [];
    chrome.permissions.request = async ({ origins }) => { globalThis.requests.push(origins); return true; };
    chrome.scripting.executeScript = async () => [];
    await import('./popup.js?mock-nestor');
  }, nestor + '/login/demo');
  await p.click('#hereSession');
  await p.waitForSelector('#here .slim');
  await idle();
  assert.deepEqual(await p.evaluate(() => globalThis.requests), [[nestor + '/*']]);
  assert.deepEqual(await sw.evaluate(() => globalThis.nestorRequests), [board]);
  assert.equal(await sw.evaluate(() => globalThis.nestorActive), false);
  const state = await send('state');
  assert.equal(state.platforms.nestor.status, 'ok', state.platforms.nestor.message);
  assert.equal(state.platforms.nestor.count, 1);
  assert.equal(state.items['nestor:demo:51'].status, 'Under review');
  assert.equal(state.items['nestor:demo:51'].url, board);
  assert.ok(!ctx.pages().some((tab) => tab.url() === board));
  assert.ok((await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())).some((s) => s.js.includes('content/login.js') && s.matches.includes(nestor + '/*')));
  console.log('✓ NESTOR 弹窗一次授权、后台遇登录页、后台标签页读三栏、保存稿件并关闭标签页');
  cards[1] = cards[2].replace('Finished', 'In progress');
  await send('refresh', { id: 'nestor' });
  await idle();
  const draftOnly = (await send('state')).platforms.nestor;
  assert.equal(draftOnly.status, 'ok', draftOnly.message);
  assert.equal(draftOnly.count, 0);
  console.log('✓ NESTOR 草稿和正式稿并存时读出 1 篇，只有草稿时 0 篇，状态均为 ok');
  {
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
  {
    const peer = 'jap.peerx-press.org', pnas = 'www.pnascentral.org';
    const pnasUrl = 'https://' + pnas + '/cgi-bin/main.plex?form_type=home';
    const pnasKey = 'aip:' + pnas + ':P1';
    await open('settings');
    await sw.evaluate(async ({ peer, pnas, pnasKey }) => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({
        settings: { notify: false },
        'state:scholarone': { families: { demo: 'other-publishers' } },
        'state:aip': { connected: true, sites: {
          [peer]: { journal: 'Peer', okAt: 1 }, [pnas]: { journal: 'PNAS', okAt: 1 },
        } },
        items: {
          'aip:A1': { platform: 'aip', key: 'aip:A1', site: peer, status: 'Submitted' },
          [pnasKey]: { platform: 'aip', key: pnasKey, site: pnas, status: 'Under Review' },
        },
      });
      chrome.permissions.contains = async () => true;
      globalThis.fetch = async (url) => Object.defineProperty(new Response('<div id="author-contents"></div>'), 'url', { value: url });
    }, { peer, pnas, pnasKey });
    await p.evaluate(async ({ peer, pnas }) => {
      const { setCredential, getCredential } = await import('../lib/vault.js');
      await setCredential('aip', 'shared@example.test', 'test');
      if ((await getCredential('aip:' + peer))?.id !== 'aip') throw Error('AIP 未回退到通用账号');
      for (const site of [pnas, 'simax.siam.org', 'spectrum.msubmit.net', 'mts-demo.nature.com', 'demo-submit.agu.org'])
        if (await getCredential('aip:' + site)) throw Error('通用账号泄漏到 ' + site);
      await setCredential('aip:' + pnas, 'pnas@example.test', 'test');
    }, { peer, pnas });
    const both = await send('exportBackup', { password });
    assert.ok(both.ok);
    await open('accounts/pnas');
    const row = p.locator('[data-family=pnas]');
    await row.locator('[data-session-off=aip]').waitFor();
    assert.match(await row.innerText(), /pnas@example\.test/);
    assert.doesNotMatch(await row.innerText(), /shared@example\.test/);
    p.once('dialog', (d) => d.accept());
    await row.locator('[data-session-off=aip]').click();
    await waitUntil(async () => (await send('state')).ejpOff.includes('pnas'), () => '断开 PNAS 未生效');
    const onlyPeer = async () => {
      assert.equal(await journalPopup(ctx, sw, pnasUrl), 1);
      const s = await send('state');
      assert.deepEqual(s.ejpOff, ['pnas']);
      assert.deepEqual(s.sessions.aip.sites.map(([host]) => host), [peer]);
      assert.deepEqual(Object.keys(s.creds.creds), ['aip']);
      assert.deepEqual(Object.keys(s.items), ['aip:A1']);
      assert.equal(s.discovered.s1Families.demo, 'other-publishers');
    };
    await onlyPeer();
    const partial = await send('exportBackup', { password });
    assert.ok(partial.ok);
    await open('settings');
    await sw.evaluate(() => chrome.storage.local.clear());
    for (const backup of [partial, both]) {
      assert.ok((await send('importBackup', { password, text: backup.text })).ok);
      await idle();
      await onlyPeer();
    }
    await open('accounts/pnas');
    await p.evaluate(() => {
      chrome.permissions.contains = async () => false;
      chrome.permissions.request = async ({ origins }) => { globalThis.pnasGrant = origins; return true; };
    });
    await row.locator('[data-session-on=aip]').click();
    await waitUntil(async () => !(await send('state')).ejpOff.includes('pnas'), () => 'PNAS 没有重新连接');
    await idle();
    assert.deepEqual(await p.evaluate(() => globalThis.pnasGrant), ['https://' + pnas + '/*']);
    assert.deepEqual((await send('state')).sessions.aip.sites.map(([host]) => host), [peer, pnas]);
    await sw.evaluate(() => {
      globalThis.journalQueries = [];
      const fetch = globalThis.fetch;
      globalThis.fetch = (url) => {
        globalThis.journalQueries.push(url);
        return fetch(url);
      };
    });
    await row.locator('[data-run]').click();
    await idle();
    assert.deepEqual(await sw.evaluate(() => globalThis.journalQueries), [pnasUrl]);
    console.log('✓ PNAS 单独断开、备份往返、旧备份不重连、按域名授权，保留 AIP 账号、旧键稿件和手选归属');
  }
  {
    await open('settings');
    await sw.evaluate(async () => {
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ settings: { notify: false } });
    });
    await open('welcome');
    await p.waitForSelector('#installed');
    assert.equal(await p.innerText('#footer ' + projectLink), 'GitHub');
    assert.ok(await p.isHidden('#ask'), '还没有稿件时不出现');
    const logos = await p.locator('#picks button').evaluateAll((els) => els.map((el) => ({
      name: el.querySelector('use').getAttribute('href'), height: el.offsetHeight,
    })));
    const publishers = ['ieee', 'elsevier', 'springer-nature', 'science', 'frontiers', 'wiley', 'mdpi',
      'tandf', 'acs', 'pnas', 'aip', 'aps'];
    assert.deepEqual(logos.map((l) => l.name), publishers.map((id) =>
      'publishers/' + (id === 'tandf' ? 'taylor-francis' : id) + '.svg#logo'));
    assert.equal(new Set(logos.map((l) => l.height)).size, 1);
    for (const { name } of logos) {
      const path = name.split('#')[0];
      assert.deepEqual(readFileSync(join(extension, 'ui', path)), readFileSync(join(root, 'site/img', path)));
    }
    const conferenceLabel = await p.evaluate(() => document.documentElement.dataset.lang === 'zh' ? '会议' : 'Conferences');
    const conferenceLink = p.locator('#onboard [data-goto="#accounts/conferences"]');
    assert.equal(await conferenceLink.innerText(), conferenceLabel);
    await conferenceLink.click();
    await p.waitForSelector('#conferences [data-expand]:focus');
    assert.equal(await p.locator('#moreBox h2:visible').count(), 1);
    assert.equal(await p.locator('#conferences .shortcut').innerText(), 'ICRA · IROS · CDC · ACC');
    await open('welcome');
    // 「更多平台」：出版社组里 12 家主要出版社之后的第一格
    await p.click('#onboard [data-goto="#accounts/more"]');
    await p.waitForSelector('#publishers [data-family=sage] [data-expand]:focus');
    await open('accounts');
    await p.waitForSelector('#mineBox', { state: 'hidden' });
    await p.waitForSelector('#publishers [data-family=ieee] [data-expand]');
    const row = (id) => p.locator('[data-family="' + id + '"]');
    const toggle = (id) => row(id).locator('[data-expand]');
    const settle = () => p.locator('#view-accounts').evaluate((root) => Promise.allSettled(
      root.getAnimations({ subtree: true }).filter((a) => a.transitionProperty).map((a) => a.finished)
    ));
    const expandedRow = async (id) => {
      await row(id).locator('[data-expand][aria-expanded=true]').waitFor();
      await settle();
      assert.equal(await p.locator('.fam.open').count(), 1);
      assert.equal(await p.locator('.fam .body:visible').count(), 1);
      assert.equal(await row(id).locator('.body').isVisible(), true);
      assert.ok(await row(id).evaluate((card) => {
        const panel = card.querySelector('.disclosure');
        const owner = card.closest('#mine') ? card : panel;
        const style = getComputedStyle(owner);
        const probe = document.body.appendChild(Object.assign(document.createElement('span'), { style: 'color: var(--accent-text)' }));
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return !panel.inert && style.backgroundColor !== 'rgba(0, 0, 0, 0)' &&
          style.boxShadow.includes(accent + ' 2px 0px 0px 0px inset');
      }), '展开区域有主题色竖条和底色');
    };
    assert.equal(await p.locator('#mineBox').isVisible(), false);
    // 添加平台直接分三组显示，没有「更多」展开；「其他出版社」「其他投稿网站」不作为格子出现
    assert.deepEqual(await p.locator('#publishers .fam').evaluateAll((rows) => rows.map((r) => r.dataset.family)), [...publishers,
      'sage', 'oxford', 'cambridge', 'plos', 'cell-press', 'iop', 'optica', 'spie', 'oae', 'wolters-kluwer', 'the-bmj', 'siam', 'agu', 'ams', 'asm',
      'gsa', 'nestor', 'peerj', 'jci', 'ijs', 'ame', 'dove', 'inderscience', 'ieice', 'editorialsystem', 'scholastica']);
    assert.deepEqual(await p.locator('#conferences .platform-row:visible').allInnerTexts(),
      ['OpenReview', 'ICRA · IROS · CDC · ACC', 'IEEE EDS · IEEE IES', 'EasyChair', 'IFAC PaperPlaza', 'CCC · CCDC', 'cmsworkshops', 'EDAS']);
    assert.equal(await toggle('cmsworkshops').getAttribute('title'), conferenceLabel === '会议' ? 'cmsworkshops · 测试中' : 'cmsworkshops · in testing');
    assert.equal(await toggle('edas').getAttribute('title'), conferenceLabel === '会议' ? 'EDAS · 测试中' : 'EDAS · in testing');
    assert.equal(await p.locator('#details-edas input[type=password]').count(), 0);
    assert.equal(await toggle('scholastica').getAttribute('title'), conferenceLabel === '会议' ? 'Scholastica · 测试中' : 'Scholastica · in testing');
    assert.deepEqual(await p.locator('#chinese .fam').evaluateAll((rows) => rows.map((r) => r.dataset.family)), ['scicloud', 'cnki', 'journalx', 'yiigle', 'qinyun']);
    assert.equal(await toggle('qinyun').getAttribute('title'), conferenceLabel === '会议' ? '勤云 · 测试中' : 'Qinyun · in testing');
    assert.equal(await toggle('qinyun').innerText(), conferenceLabel === '会议' ? '勤云' : 'Qinyun');
    assert.equal(await p.locator('#moreBox [data-family^="other-"]').count(), 0);
    assert.equal(await p.locator('#moreBox h3.sub:visible').count(), 3);
    assert.match(await p.locator('#accountFoot').innerText(), /mituan/);
    assert.equal(await p.locator('#accountFoot [data-support]').count(), 1);
    const checkGrid = async () => {
      assert.ok(await p.locator('.fam.open').evaluate((card) => {
        const grid = card.closest('.tiles');
        const rect = grid.getBoundingClientRect();
        const detail = card.querySelector('.body').getBoundingClientRect();
        const tiles = [...grid.querySelectorAll('.platform-row')].filter((el) => el.offsetHeight);
        return detail.width === rect.width && detail.left === rect.left &&
          tiles.every((el) => el.getBoundingClientRect().bottom < detail.top);
      }), '添加平台的详情应在本组所有可见格子下方占满整行');
    };
    // 只说怎么添加的格子：点开一句话，不重复标题
    await row('cnki').locator('[data-expand]').click();
    await expandedRow('cnki');
    await checkGrid();
    assert.match((await row('cnki').locator('.body').innerText()).trim(), /^[^\n]+$/);
    await row('cnki').locator('[data-expand]').click();
    await p.setViewportSize({ width: 390, height: 700 });
    await toggle('ieee').click();
    await expandedRow('ieee');
    await checkGrid();
    assert.ok(await row('ieee').locator('.body').evaluate((el) => {
      const top = el.getBoundingClientRect().top;
      return top >= document.querySelector('.bar').getBoundingClientRect().bottom && top < innerHeight - 100;
    }), '窄屏上点首格后能看到网格下方的详情');
    await toggle('ieee').click();
    await p.setViewportSize({ width: 1280, height: 760 });
    await toggle('ieee').focus();
    await p.keyboard.press('Tab');
    assert.ok(await toggle('elsevier').evaluate((b) => document.activeElement === b));
    await p.keyboard.press('Enter');
    await expandedRow('elsevier');
    await checkGrid();
    await p.keyboard.press('Space');
    assert.equal(await toggle('elsevier').getAttribute('aria-expanded'), 'false');
    await settle();
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await toggle('wiley').click();
    await expandedRow('wiley');
    assert.ok(await p.locator('#view-accounts').evaluate((root) =>
      [...root.querySelectorAll('.fam, .disclosure, .chevron, .platform-row')].every((el) => getComputedStyle(el).transitionDuration === '0s') &&
      !root.getAnimations({ subtree: true }).some((a) => a.transitionProperty)));
    await toggle('wiley').click();
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    await toggle('wiley').click();
    await expandedRow('wiley');
    await checkGrid();
    await toggle('ieee').click();
    await expandedRow('ieee');
    await checkGrid();
    const user = row('ieee').locator('form[data-id=scholarone] [name=username]');
    await user.fill('typed@example.test');
    await user.evaluate((input) => input.setSelectionRange(2, 5));
    await sw.evaluate(() => chrome.storage.local.set({
      'state:wiley': { connected: true },
      'state:aip': { connected: true, sites: { 'www.pnascentral.org': { journal: 'PNAS', okAt: 1 } } },
      'state:science': { connected: true },
      'state:scholarone': { families: { demo: 'other-publishers' } },
      settings: { notify: false, scholaroneSites: ['demo'] },
      platforms: { science: { status: 'auth-rejected' }, wiley: { status: 'ok', lastRunAt: Date.now() } },
      items: {
        'rex:DEMO': { key: 'rex:DEMO', platform: 'rex', status: 'Under Review' },
        'wiley:TEST': { key: 'wiley:TEST', platform: 'wiley', status: 'Under Review' },
      },
    }));
    await p.waitForSelector('#mine [data-family=ieee] [data-expand]');
    const checkDraft = async () => {
      await expandedRow('ieee');
      assert.deepEqual(await user.evaluate((input) => [input.value, document.activeElement === input, input.selectionStart, input.selectionEnd]),
        ['typed@example.test', true, 2, 5]);
    };
    await checkDraft();
    await sw.evaluate(() => chrome.storage.local.set({ platforms: { wiley: { status: 'auth-rejected' } } }));
    await p.waitForSelector('#mine .fam:first-child[data-family=wiley] [data-expand]');
    await checkDraft();
    await p.evaluate(async () => {
      const { setCredential } = await import('../lib/vault.js');
      await setCredential('wiley', 'author@example.test', 'test-only');
    });
    await p.waitForFunction(() => document.querySelector('[data-family=wiley] [data-user]').innerText === 'author@example.test');
    await checkDraft();
    await toggle('ieee').click();
    assert.equal(await p.locator('.tips[open]').count(), 0);
    const normal = row('science').locator('.summary');
    assert.equal(await normal.locator('[data-reason]').textContent(), '');
    assert.equal(await normal.locator('[data-count]').textContent(), '');
    assert.doesNotMatch(await normal.innerText(), /已连接|暂无稿件|Connected|No (manuscripts|papers)|0 (篇|papers)/);
    assert.match(await row('ieee').locator('[data-count]').innerText(), /^1 (篇|paper)$/);
    for (const width of [1440, 1100, 1024, 768, 390]) {
      await p.setViewportSize({ width, height: 850 });
      await settle();
      const email = row('wiley').locator('[data-user]');
      await email.hover();
      assert.equal(await email.getAttribute('title'), 'author@example.test');
      assert.ok(await email.evaluate((el) => el.scrollWidth === el.clientWidth && el.scrollHeight === el.clientHeight), '邮箱被截断 ' + width);
      await checkEdges('#mine');
      await checkEdges('#publishers');
      const layout = await p.evaluate(async () => {
        await document.fonts.ready;
        const mine = document.querySelector('#mine');
        const rows = [...mine.querySelectorAll('.summary')];
        const tiles = [...document.querySelectorAll('#moreBox .platform-row')].filter((el) => el.offsetHeight);
        const heights = (els) => [...new Set(els.map((el) => el.offsetHeight))];
        const reasons = [...mine.querySelectorAll('[data-fix] button')].map((b) => {
          const rect = b.getBoundingClientRect();
          const label = b.closest('.summary').querySelector('[data-reason]').getBoundingClientRect();
          return label.width > 0 && rect.left > label.right;
        });
        const aligned = rows.every((row) => {
          const box = row.getBoundingClientRect();
          const icon = row.querySelector('svg.chevron');
          if (!icon || icon.getAttribute('stroke') !== 'currentColor' || icon.getAttribute('stroke-width') !== '1.5') return false;
          const arrow = icon.getBoundingClientRect();
          const mid = (rect) => rect.top + rect.height / 2;
          const text = [...row.querySelectorAll('.platform-name,[data-user],[data-count]')].filter((el) => el.offsetWidth);
          const fields = [...row.querySelectorAll('.platform-name,[data-user],[data-count],[data-reason],[data-fix],.chevron')]
            .map((el) => el.getBoundingClientRect()).filter((rect) => rect.width);
          return arrow.width === 16 && arrow.height === 16 && Math.abs(mid(arrow) - mid(row.querySelector('button').getBoundingClientRect())) <= 1 &&
            text.every((el) => Math.abs(mid(el.getBoundingClientRect()) - mid(arrow)) <= 1) &&
            fields.every((a, i) => a.left >= box.left && a.right <= box.right && fields.slice(i + 1).every((b) =>
              a.right < b.left || b.right < a.left || a.bottom <= b.top || b.bottom <= a.top));
        });
        return { heights: heights(rows), reasons, aligned, tiles: heights(tiles),
          arrows: new Set(rows.map((row) => row.querySelector('.chevron').getBoundingClientRect().right)).size,
          columns: new Set(rows.map((row) => row.offsetLeft)).size,
          across: new Set(tiles.map((tile) => tile.getBoundingClientRect().left)).size,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
      assert.deepEqual(layout.heights, width === 390 ? [74, 40] : [40], '平台行高 ' + width);
      assert.deepEqual(layout.tiles, [40], '添加平台格高 ' + width);
      assert.equal(layout.columns, 1);
      assert.equal(layout.arrows, 1);
      assert.ok((width === 390 ? [2] : width === 768 ? [3, 4] : [4]).includes(layout.across), '添加平台列数 ' + width);
      assert.deepEqual(layout.reasons, [true], '处理按钮遮住原因 ' + width);
      assert.ok(layout.aligned, '账号、状态、稿件数、操作和箭头应各自对齐且互不遮挡 ' + width);
      assert.ok(layout.overflow <= 0, '账号页横向溢出 ' + width);
      if (width >= 1100) {
        const positions = () => p.locator('#mine .summary').evaluateAll((rows) =>
          rows.map((el) => [el.parentElement.dataset.family, el.offsetLeft, el.getBoundingClientRect().top + scrollY, el.offsetWidth, el.offsetHeight]));
        const before = await positions();
        for (const [index, [id]] of before.entries()) {
          await toggle(id).click();
          await expandedRow(id);
          const detail = await row(id).locator('.body').boundingBox();
          const grid = await p.locator('#mine').boundingBox();
          assert.equal(detail.x, grid.x);
          assert.equal(detail.width, grid.width);
          assert.equal(detail.y + await p.evaluate(() => scrollY), before[index][2] + before[index][4], '详情紧跟原行');
          assert.deepEqual(await positions(), before.map(([family, x, y, w, h], i) =>
            [family, x, y + (i > index ? detail.height : 0), w, h]),
            '当前行位置不变，后续行整体下移并保留顺序');
          await toggle(id).click();
          await settle();
          assert.deepEqual(await positions(), before, '收起后恢复原位');
        }
      }
    }
    assert.deepEqual(await row('wiley').evaluate((card) => {
      card.querySelector('[data-expand]').click();
      return [card.querySelector('.chevron'), card.querySelector('.disclosure')].flatMap((el) =>
        el.getAnimations().map((a) => [a.transitionProperty, a.effect.getTiming().duration]));
    }), [['transform', 200], ['grid-template-rows', 200], ['opacity', 200]]);
    await expandedRow('wiley');
    const arrow = await row('wiley').locator('svg.chevron').boundingBox();
    await p.mouse.click(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
    await settle();
    assert.equal(await toggle('wiley').getAttribute('aria-expanded'), 'false');
    await row('wiley').locator('[data-resolve]').click();
    await expandedRow('wiley');
    assert.ok(await row('wiley').locator('input[name=username]').evaluate((i) => document.activeElement === i));
    await p.setViewportSize({ width: 1024, height: 850 });
    await toggle('openreview').click();
    await expandedRow('openreview');
    await checkGrid();
    assert.equal(await p.locator('form[data-id=openreview]').count(), 1);
    for (const [old, id] of Object.entries({ springer: 'springer-nature', snapp: 'springer-nature', aip: 'aip', iop: 'iop',
      aps: 'aps', ifac: 'paperplaza', societies: 'paperplaza', tcct: 'tcct', 'other-publishers': 'other-publishers' })) {
      await open('accounts/' + old);
      await expandedRow(id);
    }
    // 还没有网站的「其他投稿网站」不显示：旧链接指到页底的添加方法
    await open('accounts/other');
    await p.waitForSelector('#accountFoot.flash');
    assert.equal(await p.locator('.fam.open[data-family=other-sites]').count(), 0);
    await row('other-publishers').locator('select[data-set-family=s1]').selectOption('tandf');
    await p.waitForSelector('[data-family=tandf] [data-s1site=demo]', { state: 'attached' });
    assert.equal((await send('state')).discovered.s1Families.demo, 'tandf');
    await toggle('ieee').click();
    await expandedRow('ieee');
    assert.ok(await row('ieee').locator('[data-papercept]').isVisible());
    assert.equal(await p.locator('#papercept-forms').isVisible(), false);
    assert.match(await row('ieee').locator('.adv summary').innerText(), /^(高级|Advanced)$/);
    assert.equal(await p.locator('#view-accounts .hint, #view-accounts .opt').count(), 0);
    for (const [width, alreadyOpen] of [[1440, true], [390, false], [1024, true]]) {
      await p.setViewportSize({ width, height: 850 });
      if (!alreadyOpen) await toggle('ieee').click();
      assert.equal(await toggle('ieee').getAttribute('aria-expanded'), String(alreadyOpen));
      await p.locator('#conferences .shortcut').click();
      await expandedRow('ieee');
      for (const id of ['css', 'ras']) {
        const form = p.locator('form[data-id=' + id + ']');
        assert.equal(await form.count(), 1);
        assert.ok(await form.isVisible());
      }
      const css = await p.locator('form[data-id=css]').boundingBox();
      const ras = await p.locator('form[data-id=ras]').boundingBox();
      assert.ok(css.y + css.height < ras.y && css.x === ras.x && css.width === ras.width);
      assert.equal((await row('ieee').locator('.body').boundingBox()).width, (await p.locator('#mine').boundingBox()).width);
      assert.doesNotMatch(await row('ieee').innerText(), /css\.paperplaza|ras\.papercept|未填写|Not added|可选|Optional/);
      assert.ok(await p.locator('form[data-id=css] input[name=username]').evaluate((i) =>
        document.activeElement === i && i.getBoundingClientRect().top >= document.querySelector('.bar').getBoundingClientRect().bottom &&
        i.getBoundingClientRect().bottom <= innerHeight));
    }
    const pin = p.locator('form[data-id=css] input[name=username]');
    await pin.fill('12345');
    await pin.evaluate((input) => input.setSelectionRange(1, 4));
    await sw.evaluate(() => chrome.storage.local.set({ platforms: {} }));
    await p.waitForSelector('#mine .fam:first-child[data-family=ieee] [data-expand]');
    await expandedRow('ieee');
    assert.deepEqual(await pin.evaluate((input) => [input.value, document.activeElement === input, input.selectionStart, input.selectionEnd]),
      ['12345', true, 1, 4]);
    await p.setViewportSize({ width: 390, height: 600 });
    await toggle('pnas').click();
    await expandedRow('pnas');
    assert.ok(await toggle('pnas').evaluate((button) =>
      button.getBoundingClientRect().top >= document.querySelector('.bar').getBoundingClientRect().bottom),
      '上方长表单收起后，刚展开的平台仍在顶栏下方');
    await p.locator('#conferences .shortcut').click();
    await expandedRow('ieee');
    assert.deepEqual(await pin.evaluate((input) => [input.value, document.activeElement === input]), ['12345', true]);
    await p.setViewportSize({ width: 1024, height: 850 });
    for (const id of ['css', 'ras']) {
      await p.evaluate(async (id) => {
        const { setCredential, removeCredential } = await import('../lib/vault.js');
        await removeCredential(id === 'css' ? 'ras' : 'css');
        await setCredential(id, '10001', 'test-only');
      }, id);
      await p.waitForSelector('[data-cred=' + id + '][data-saved="1"]');
      assert.equal(await p.locator('#conferences .shortcut').isVisible(), false);
    }
    console.log('✓ 账号页单列布局、SVG 箭头、展开动画和减弱动态效果、添加平台三组网格和添加步骤格、键盘、跨组刷新保留焦点和选区、旧链接、ScholarOne 改归属、PaperCept 共用表单');
    await open('settings');
    await p.evaluate(async () => {
      globalThis.fetch = async (_url, o) => {
        globalThis.sent = JSON.parse(o.body);
        return Response.json({ id: '20261221-cccaaa', issue: 91 });
      };
      const state = await chrome.runtime.sendMessage({ type: 'ui:state' });
      await (await import('./feedback.js')).openReport({ state, context: { url: 'https://www.pnascentral.org/cgi-bin/main.plex' } });
    });
    assert.equal(await platform.inputValue(), 'aip:pnas');
    await platform.selectOption('aip:siam');
    await p.fill('dialog textarea', 'demo');
    await p.click('dialog [data-send]');
    await p.getByRole('link', { name: 'GitHub #91', exact: true }).waitFor();
    const feedback = await p.evaluate(() => globalThis.sent);
    assert.equal(feedback.platform, 'aip');
    assert.equal(feedback.note, 'demo\n[SIAM]');
    console.log('✓ 首次引导 12 个等高 Logo、会议和更多入口、反馈三组与按域名选刊、沿用 aip 和公开 Issue 链接');
  }
  assert.deepEqual(errors.filter((e) => e !== 'e2e-crash'), []); // 上面故意触发的异常
  console.log('✓ 设置页、可见版本已读、稿件定位和弹窗键盘访问');

  // 按官网构建时的路径提供本地资源，不查询商店，也不依赖 dist 里的旧构建。
  const home = await ctx.newPage();
  await home.route('https://site.test/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(1);
    const shared = { 'base.css': 'ui/style.css', 'theme.js': 'ui/theme.js', 'logo.svg': 'ui/logo.svg', 'icon-128.png': 'icons/128.png' };
    return route.fulfill({ path: join(root, shared[path] || (path.startsWith('fonts/') ? 'ui/' : 'site/') + path) });
  });
  await home.goto('https://site.test/index.html');
  await home.evaluate(() => document.fonts.ready);
  const band = home.locator('.logos');
  const star = home.locator('.nav .links ' + projectLink);
  assert.equal(await star.innerText(), 'Star');
  assert.equal(await star.locator('svg[aria-hidden=true]').count(), 1);
  // 19 张出版社卡加 1 张「中文期刊」卡，4 列、2 列都正好排满；知网和 SciCloud 标测试中，玛格泰克不标
  assert.equal(await home.locator('.pubs .pub:not(.pub--zh)').count(), 19);
  const zh = home.locator('.pubs .pub--zh');
  assert.equal(await zh.count(), 1);
  for (const [lang, label] of [['zh', '测试中'], ['en', 'In testing']]) {
    await home.evaluate((lang) => { document.documentElement.dataset.lang = lang; }, lang);
    assert.equal(await home.locator('footer ' + projectLink).innerText(), lang === 'zh' ? '在 GitHub 点 Star' : 'Star on GitHub');
    const platforms = await zh.locator('dt').evaluateAll((dts) => dts.map((dt) => dt.innerText));
    assert.equal(platforms.length, 3);
    assert.deepEqual(platforms.map((t) => t.includes(label)), [false, true, true]);
    assert.equal(await zh.locator('dd').count(), 3);
    const note = await home.locator('.support-note').innerText();
    assert.match(note, lang === 'zh'
      ? /测试中：中华系列杂志、勤云（中国软科学）、IEICE、SPIE、OAE Publishing、SSPH\+、AME、Scholastica、OJS 2\.x（Journal of Environmental Informatics 等）、Tech Science Press IJS（CMC 等）、cmsworkshops（ICASSP 等）、HotCRP、EDAS（IEEE ISIT 等）/
      : /In testing: Chinese Medical Association journals, Qinyun \(China Soft Science\), IEICE, SPIE, OAE Publishing, SSPH\+, AME, Scholastica, OJS 2\.x \(including Journal of Environmental Informatics\), Tech Science Press IJS \(including CMC\), cmsworkshops \(including ICASSP\), HotCRP and EDAS \(including IEEE ISIT\)/);
    assert.doesNotMatch(note, /适配中|In progress/);
    assert.match(note, /mituan@eonmaze\.com/);
    assert.doesNotMatch(note, /知网|CNKI|玛格泰克|Magtech/);
  }
  assert.equal(await home.locator('#support a.btn, #support a[href="#feedback"]').count(), 0);
  assert.equal(await home.locator('.pub-marks > li').count(), 21);
  const sources = await home.locator('#support img, #support use').evaluateAll((els) =>
    els.map((el) => el.getAttribute('src') || el.getAttribute('href').split('#')[0]).sort());
  assert.equal(sources.length, 36);
  assert.equal(await band.locator('.logo-set').count(), 2);
  assert.equal(await band.locator('.logo-set').last().getAttribute('aria-hidden'), 'true');
  for (const group of await band.locator('.logo-set').all()) {
    assert.deepEqual(await group.locator('img').evaluateAll((imgs) =>
      imgs.filter((img) => img.naturalWidth).map((img) => img.getAttribute('src')).sort()), sources);
  }
  for (const width of [1440, 1161, 1024, 768, 641, 390, 320]) {
    await home.setViewportSize({ width, height: 900 });
    const lists = await home.locator('#support .jlist').evaluateAll((uls) => uls.map((ul) => {
      const range = document.createRange();
      const counts = [...ul.children].map((li) => {
        range.selectNodeContents(li);
        return range.getClientRects().length;
      });
      return { lines: counts.reduce((a, b) => a + b, 0), max: 4, titles: ul.innerText };
    }));
    // 卡片网格和标识格都排满，末行没有空位
    const grid = await home.evaluate(() => [...document.querySelectorAll('.pubs, .pub-marks')].map((g) => {
      const tops = [...g.children].map((c) => c.offsetTop);
      const perRow = tops.filter((t) => t === tops[0]).length;
      return { cls: g.className, n: g.children.length, perRow };
    }));
    for (const { cls, n, perRow } of grid) assert.equal(n % perRow, 0, `${width}px 下 ${cls} 每行 ${perRow} 个，共 ${n} 个`);
    assert.equal(lists.length, 19);
    for (const { lines, max, titles } of lists) assert.ok(lines > 0 && lines <= max, `${width}px 下共 ${lines} 行：\n${titles}`);
    assert.ok(await home.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    assert.ok(await home.evaluate(() =>
      document.querySelector('.notice').getBoundingClientRect().top >= document.querySelector('.mock .journal:last-child').getBoundingClientRect().bottom),
      `${width}px 下官网通知不能遮挡末篇稿件`);
    assert.ok(await band.evaluate((el) => [...el.querySelectorAll('img')].every((img) => img.offsetHeight <= el.offsetHeight &&
      Math.abs(img.getBoundingClientRect().top + img.height / 2 - el.getBoundingClientRect().top - el.offsetHeight / 2) < 1)));
  }
  assert.equal(await band.evaluate((el) => el.getAnimations().length), 1);
  await home.locator('.logoband').hover();
  assert.equal(await band.evaluate((el) => getComputedStyle(el).animationPlayState), 'paused');
  await home.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await band.evaluate((el) => el.getAnimations().length), 0);
  await home.close();
  console.log('✓ 官网标识带单行滚动、悬停暂停和减少动效，19 张卡刊名不超过四行，卡片和标识各断点排满，中文期刊卡双语标注测试中，申请新网站不再是按钮');
} finally {
  await ctx?.close();
  rmSync(extension, { recursive: true, force: true });
}
