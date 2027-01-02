// 依据脱敏骨架手写。标题、刊名、稿号和入口参数均为虚构。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parseHTML } from 'linkedom';
import './helpers/fake.mjs';
import snapp from '../adapters/snapp.js';
import { snappPage } from '../lib/extract.js';
import { sessionSiteOf } from '../lib/hosts.js';
import { resolveItems, stageOf, parseDate } from '../lib/normalize.js';
import { siteOf } from '../lib/scan.js';
import { snLinkPairs } from '../lib/snlink.js';
import { applyResults, snapshot } from '../lib/store.js';

const dashboard = 'https://link.springernature.com/home/submissions';
const origin = 'https://submission.springernature.com';
const list = origin + '/your-submissions';
const id = '12345678-1234-1234-1234-123456789012';
const detail = origin + '/submission-details/' + id;
const login = 'https://idp-personal-authenticator.springernature.com/gateway';
const page = (html) => '<html><body>' + html + '</body></html>';
const empty = page('<main><div class="rp-c-research-content-empty-state rp-c-research-content-empty-state--submissions"><strong data-test="empty-state-message-heading">No active submissions are available for you to view</strong><a>guidance for missing submissions</a></div></main>');
const snappEmpty = page('<div class="c-submissions-list">No records found</div>');
const snappList = page(`<div class="c-submissions-list"><a href="${detail}">Open</a></div>`);
const snappDetail = page('<h2>Current status</h2><h3>With editor</h3><h2>Your submission</h2><dl><dt>Title</dt><dd>Ice in blue lanterns</dd><dt>Journal</dt><dd>Blue Journal</dd></dl>');
const mts = `<li><article class="rp-c-research-content-card"><div><div>
  <div><h2><a href="https://mts-demo.nature.com/?el=secret">Flight of <i>violet</i> leaves</a></h2>
    <span>Journal of Violet Forests</span><div>Peer review</div></div>
  <div><div>Updated <time datetime="2026-10-04">2 days ago</time></div></div>
</div></div></article></li>`;
const direct = `<li><article class="rp-c-research-content-card"><div>
  <div><h2><a href="${detail}">Ice in Blue Lanterns</a></h2>
    <span>Blue Journal</span><div>Submission rejected</div></div>
  <div><div>Updated <time>15 Sep 2026</time></div></div>
</div></article></li>`;
const board = (cards = [mts, direct], count = cards.length) => page(`
  <nav>Peer review</nav><h1>Your submissions</h1><main><div>
    <span class="u-display-block u-text-right u-text-xs">${count} submission${count === 1 ? '' : 's'}</span>
    <ul class="c-research-content-card-list" role="list">${cards.join('')}</ul>
  </div></main>`);

function run(routes, overrides = {}) {
  return snapp.run({
    request: async (url) => {
      const html = routes[url];
      if (!html) throw new Error('Missing route');
      return { url: html === login ? login : url, text: html === login ? page('<input type="email">') : html, status: 200, ok: true };
    },
    extract: async (name, html, url) => snappPage(parseHTML(html).document, url),
    alive: () => true, log: () => {}, known: async () => [], getCred: async () => null, getState: async () => ({}),
    signIn: async () => null, ...overrides,
  });
}
const shown = (...rows) => resolveItems(Object.fromEntries(snapshot(rows).items.map((r) => [r.key, r])));

test('统一后台：从卡片读出刊名、完整标题、状态和日期，换顺序、状态、入口参数不换键', async () => {
  const { items, warnings } = await run({ [list]: snappEmpty, [dashboard]: board() });
  assert.deepEqual(warnings, []);
  assert.equal(items.length, 2);
  const [a, b] = items;
  assert.equal(a.platform, 'snapp');
  assert.equal(a.venue, 'Journal of Violet Forests');
  assert.equal(a.title, 'Flight of violet leaves');
  assert.equal(a.manuscriptId, '');
  assert.equal(a.status, 'Peer review');
  assert.equal(stageOf(a.status), 'reviewing');
  assert.equal(a.updatedAt, parseDate('2026-10-04'));
  assert.equal(b.updatedAt, parseDate('2026-09-15'));
  assert.equal(stageOf(b.status), 'rejected');
  assert.equal(a.url, dashboard);
  assert.doesNotMatch(JSON.stringify(items), /secret|\?el/);
  const again = await run({ [list]: snappEmpty, [dashboard]: board([direct, mts.replace('secret', 'other').replace('Peer review', 'At the dock')]) });
  assert.deepEqual(again.items.map((it) => it.key), [b.key, a.key]);
  assert.equal(stageOf(again.items[1].status), 'unknown');
});

test('统一后台：空列表是成功，登录页和改版不能当空列表，一边失败仍返回另一边结果', async () => {
  assert.deepEqual(await run({ [list]: snappEmpty, [dashboard]: empty }), { items: [], warnings: [] });
  const changed = page('<main><h1>Your submissions</h1><a>guidance for missing submissions</a></main>');
  for (const bad of [changed, login]) {
    const primary = await run({ [list]: snappList, [detail]: snappDetail, [dashboard]: bad });
    assert.deepEqual(primary.items.map((it) => it.key), ['snapp:' + id]);
    assert.ok(primary.warnings.length);
    const secondary = await run({ [list]: bad, [dashboard]: board() });
    assert.equal(secondary.items.length, 2);
    assert.ok(secondary.warnings.length);
    await assert.rejects(run({ [list]: bad, [dashboard]: bad }, { getCred: async () => ({ username: 'demo' }) }),
      { code: bad === login ? 'need-human' : 'parse-error' });
  }
});

test('统一后台：两个入口共用一次续登，仅在投稿列表自动连接', async () => {
  assert.equal(sessionSiteOf(dashboard + '?tab=all'), 'snapp');
  assert.equal(sessionSiteOf(dashboard + '-other'), null);
  assert.equal(sessionSiteOf('https://link.springernature.com/article/example'), null);
  for (const entry of [list, dashboard]) {
    let calls = 0;
    const routes = { [list]: entry === list ? login : snappEmpty, [dashboard]: login };
    const result = await run(routes, { signIn: async (opts) => {
      calls++;
      assert.equal(opts.url, entry);
      assert.equal(opts.credId, 'snapp');
      assert.ok(opts.ready(null, { url: entry }));
      assert.ok(!opts.ready(null, { url: login }));
      routes[list] = snappEmpty;
      routes[dashboard] = board();
      return opts.check();
    } });
    assert.equal(calls, 1);
    assert.equal(result.items.length, 2);
    assert.deepEqual(result.warnings, []);
  }
});

test('统一后台：数量不符时日志只记录预期数和读取数，部分卡片坏了仍保留其余结果', async () => {
  const logs = [];
  let failure;
  const result = await run({ [list]: snappEmpty, [dashboard]: board([mts, direct.replace('Submission rejected', '')], 11) },
    { setState: (s) => { failure = s.dashboardFailure; }, log: (msg, level) => { if (level === 'warn') logs.push(msg); } });
  assert.equal(result.items.length, 1);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /11 篇.*1 篇/);
  assert.doesNotMatch(logs[0], /secret|Violet|Blue|nature\.com|Flight|Journal/i);
  assert.deepEqual([failure.count, failure.parsed, failure.missed, failure.samples.length], [11, 1, 1, 1]);
  assert.match(failure.outline, /ul/); // 列出的数量连页面上的卡片数也对不上
  const [{ outline, ...fields }] = failure.samples;
  assert.deepEqual(fields, { article: true, title: true, journal: true, status: false, href: true, validUrl: true, time: true });
  assert.match(outline, /article[\s\S]*h2[\s\S]*time/);
  const { at, ...diagnostic } = failure;
  assert.doesNotMatch(JSON.stringify(diagnostic), /secret|Violet|Blue|nature\.com|Flight|Lanterns|12345678/i);
});

test('统一后台：21 张完整卡片含 7 种非标准或缺失链接，旧 HTTPS 键不变', async () => {
  const https = Array.from({ length: 14 }, (_, i) => direct.replace('Blue Lanterns', 'Blue Lanterns ' + i));
  const first = https[0];
  const cards = [...https, first.replace(detail, '/relative?private=1'), first.replace('https:', 'http:'),
    first.replace('.com/', '.com:8443/'), first.replace(detail, 'javascript:private()'),
    first.replace(detail, 'bad link'), first.replace(` href="${detail}"`, ''), first.replace(/<\/?a\b[^>]*>/g, '')];
  const { items, warnings } = await run({ [list]: snappEmpty, [dashboard]: board(cards) });
  assert.equal(items.length, 21);
  assert.deepEqual(warnings, []);
  assert.equal(snapshot(items).items.length, 21);
  const legacy = 'submission.springernature.com:["blue journal","ice in blue lanterns 0"]';
  assert.equal(items[0].key, 'snapp:link:' + createHash('sha256').update(legacy).digest('hex'));
  for (const i of [14, 17, 18, 19, 20]) assert.notEqual(items[i].site, 'submission.springernature.com');
  assert.ok(items.every((it) => it.url === dashboard));
  for (const { updatedAt, ...item } of items) {
    assert.equal(updatedAt, parseDate('2026-09-15'));
    assert.doesNotMatch(JSON.stringify(item), /private|bad link|12345678|relative/);
  }
});

test('统一后台：相同链接或都没链接的同题稿各自保留，换状态不换键', async () => {
  const bare = direct.replace(` href="${detail}"`, '');
  const read = async (cards) => (await run({ [list]: snappEmpty, [dashboard]: board(cards) })).items;
  const cards = [mts, mts, bare, bare];
  const items = await read(cards);
  assert.equal(shown(...items).length, 4);
  const again = await read(cards.map((card) => card.replace('Peer review', 'Accepted').replace('Submission rejected', 'With Editor')));
  assert.deepEqual(again.map((it) => it.key), items.map((it) => it.key));
  const legacy = 'mts-demo.nature.com:["journal of violet forests","flight of violet leaves"]:https://mts-demo.nature.com/?el=secret';
  assert.equal(items[0].key, 'snapp:link:' + createHash('sha256').update(legacy).digest('hex'));
});

test('统一后台：缺字段或外层改版时先存限长骨架，即使全部漏读也不带内容', async () => {
  const invalid = mts.replace('https:', 'http:').replace('Journal of Violet Forests', '').replace('Peer review', '<button id="Jane">Jane jane@example.org</button>');
  const changed = direct.replace('rp-c-research-content-card', 'new-card');
  const untitled = mts.replace('https:', 'http:').replace('Flight of <i>violet</i> leaves', '');
  let failure;
  await assert.rejects(run({ [list]: login, [dashboard]: board([changed, untitled, ...Array(5).fill(invalid)]) },
    { setState: (s) => { failure = s.dashboardFailure; } }), { code: 'need-credential' });
  assert.deepEqual([failure.parsed, failure.missed, failure.samples.length], [0, 7, 5]);
  const outer = snappPage(parseHTML(board([changed])).document, dashboard).failure;
  assert.equal(outer.missed, 1);
  assert.equal(outer.samples[0].article, false);
  assert.ok(failure.samples.some((s) => !s.title));
  assert.ok(failure.samples.some((s) => !s.journal));
  assert.ok(failure.samples.every((s) => !s.validUrl && s.outline.length <= 1200));
  assert.doesNotMatch(JSON.stringify(failure), /secret|Jane|example|Violet|Blue|nature\.com/i);
});

test('统一后台：按入口分别匹配 Snapp 和 AIP，同刊完整标题双向唯一才合并', async () => {
  const { items: [card, directCard] } = await run({ [list]: snappEmpty, [dashboard]: board() });
  const { items } = await run({ [list]: snappList, [detail]: snappDetail, [dashboard]: board() });
  assert.deepEqual(items.map((it) => it.key), ['snapp:' + id, card.key]);
  assert.equal(items[0].status, 'With editor');
  assert.equal(shown(directCard, items[0])[0].key, items[0].key);
  const aip = { platform: 'aip', site: card.site, key: 'aip:demo:1', venue: card.venue, title: 'Flight   of Violet Leaves',
    manuscriptId: 'DEMO-1', status: 'With editor' };
  assert.deepEqual(shown(card, aip).map((it) => it.key), [aip.key]);
  assert.equal(shown(aip, card, { ...aip, key: 'aip:demo:2' }).length, 3);
  const other = mts.replace('secret', 'second');
  const sameTitle = async (cards) => (await run({ [list]: snappEmpty, [dashboard]: board(cards) })).items;
  const ambiguous = await sameTitle([mts, other]);
  assert.equal(shown(aip, ...ambiguous).length, 3);
  assert.doesNotMatch(JSON.stringify(ambiguous), /secret|second|\?el/);
  assert.deepEqual(await sameTitle([other, mts]), ambiguous.reverse());
  for (const change of [{ title: '' }, { title: card.title + ' II' }, { venue: 'Red Journal' }, { platform: 'snapp' }])
    assert.equal(shown(card, { ...aip, ...change }).length, 2);
  assert.equal(shown(directCard, { ...aip, venue: directCard.venue, title: directCard.title }).length, 2);
});

test('统一后台：同主机同刊同题的经典 EM 只显示有稿号的文件夹记录', async () => {
  const host = 'www2.cloud.editorialmanager.com';
  const sites = ['editorialmanager.com', 'www.editorialmanager.com', host];
  const { items } = await run({ [list]: snappEmpty, [dashboard]: board(sites.map(site => mts.replace('mts-demo.nature.com', site))) });
  assert.deepEqual(items.map(it => it.site), sites);
  const [bare, www, card] = items;
  const em = { platform: 'web', site: siteOf('https://' + host + '/BMSE/'), key: 'web:bmse:1', venue: 'Journal of Violet Forests',
    title: 'Flight   of Violet Leaves', manuscriptId: 'BMSE-D-25-01234', status: 'Editor Assigned' };
  for (const row of items) {
    const web = { ...em, site: siteOf('https://' + row.site + '/BMSE/') };
    assert.equal(row.manuscriptId, '');
    assert.deepEqual(shown(row, web).map(it => [it.key, it.manuscriptId, it.status]), [[em.key, em.manuscriptId, em.status]], row.site);
    assert.equal(snLinkPairs([row, { ...web, site: web.site.toUpperCase() }]).size, 1);
  }

  const separate = (...rows) => {
    assert.equal(snLinkPairs(rows).size, 0);
    assert.equal(shown(...rows).length, rows.length);
  };
  for (const change of [{ site: 'www.editorialmanager.com/bmse' }, { title: em.title + ' II' }, { title: undefined },
    { venue: 'Blue Journal' }, { platform: 'emsubmit' }]) separate(card, { ...em, ...change });
  separate(card, em, { ...em, key: 'web:bmse:2', manuscriptId: 'BMSE-D-25-01235' });
  separate(card, em, { ...card, key: 'snapp:link:second' });
  separate(bare, www, { ...em, site: 'editorialmanager.com/bmse' });
  for (const title of ['Flight of violet…', 'Flight of violet...']) separate({ ...card, title }, { ...em, title });
  for (const site of ['noteditorialmanager.com', 'submit.editorialmanager.com'])
    separate({ ...card, site }, { ...em, site: site + '/bmse' });
});

test('统一后台：后来连接的 AIP 读到同稿，不重复通知新稿件，未读标志转到 AIP', async () => {
  const { items: [card] } = await run({ [list]: snappEmpty, [dashboard]: board([mts]) });
  const mem = { items: { [card.key]: { ...card, unseen: true } } };
  chrome.storage = { local: { get: async () => structuredClone(mem), set: async (v) => Object.assign(mem, v) } };
  const aip = { platform: 'aip', site: card.site, key: 'aip:demo:1', venue: card.venue, title: card.title,
    manuscriptId: 'DEMO-1', status: 'With editor', submittedAt: Date.now() };
  assert.deepEqual(await applyResults([aip], { firstRun: false }), []);
  assert.equal(mem.items[aip.key].unseen, true);
  assert.equal(mem.items[card.key].unseen, undefined);
});
