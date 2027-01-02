import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export async function welcome({ sw, p, open, send, root, extension, projectLink, checkEdges, platform }) {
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
    'gsa', 'nestor', 'peerj', 'jci', 'ijs', 'ame', 'dove', 'inderscience', 'ieice', 'editorialsystem', 'scholastica', 'manuscriptmanager', 'imrpress', 'researchsquare']);
  assert.deepEqual(await p.locator('#conferences .platform-row:visible').allInnerTexts(),
    ['OpenReview', 'ICRA · IROS · CDC · ACC', 'IEEE EDS · IEEE IES', 'EasyChair', 'IFAC PaperPlaza', 'CCC · CCDC', 'cmsworkshops', 'EDAS', 'INSTICC Primoris']);
  assert.equal(await toggle('cmsworkshops').getAttribute('title'), conferenceLabel === '会议' ? 'cmsworkshops · 测试中' : 'cmsworkshops · in testing');
  assert.equal(await toggle('edas').getAttribute('title'), conferenceLabel === '会议' ? 'EDAS · 测试中' : 'EDAS · in testing');
  assert.equal(await p.locator('#details-edas input[type=password]').count(), 0);
  assert.equal(await toggle('insticc').getAttribute('title'), conferenceLabel === '会议' ? 'INSTICC Primoris · 测试中' : 'INSTICC Primoris · in testing');
  assert.equal(await p.locator('#details-insticc input[type=password]').count(), 1);
  assert.equal(await toggle('scholastica').getAttribute('title'), conferenceLabel === '会议' ? 'Scholastica · 测试中' : 'Scholastica · in testing');
  assert.equal(await toggle('researchsquare').getAttribute('title'), conferenceLabel === '会议' ? 'Research Square · 测试中' : 'Research Square · in testing');
  assert.equal(await p.locator('#details-researchsquare input[type=password]').count(), 1);
  assert.equal(await toggle('imrpress').getAttribute('title'), conferenceLabel === '会议' ? 'IMR Press · 测试中' : 'IMR Press · in testing');
  assert.equal(await p.locator('#details-imrpress input[type=password]').count(), 1);
  assert.equal(await p.locator('#details-imrpress select[name=site]').count(), 0);
  assert.equal(await toggle('manuscriptmanager').getAttribute('title'), conferenceLabel === '会议' ? 'ManuscriptManager · 测试中' : 'ManuscriptManager · in testing');
  assert.equal(await p.locator('#details-manuscriptmanager select[name=site]').count(), 1);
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
