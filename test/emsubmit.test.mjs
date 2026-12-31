import test from 'node:test';
import assert from 'node:assert/strict';
import { mockWorkerTab } from './helpers/fake.mjs';
import emsubmit, { emSignedIn, parseSubmissions } from '../adapters/emsubmit.js';
import { emJournal, sessionSiteOf, platformOrigins, connectionOrigins, SESSION_SITES } from '../lib/hosts.js';
import { getWorker, signInTab } from '../lib/worker.js';
import { credentialOriginOk } from '../lib/http.js';
import { cleanVault, newItems } from '../lib/backup.js';
import { resolveItems, sameVersion } from '../lib/normalize.js';
import { familyOf, familyOfItem } from '../lib/view.js';
import { pagePlatform } from '../lib/report.js';

const site = 'https://submit.editorialmanager.com';
const home = site + '/DEMO';
const board = site + '/DEMO/submissions';
const core = 'https://core.submit.editorialmanager.com';
const identity = 'https://id.editorialmanager.com';
const login = identity + '/?provider=ELSEVIER&journalAcronym=DEMO&redirectUrl=' + site + '/DEMO/login-callback';
const paper = {
  id: 'fake-id', journal: 'DEMO', journalTitle: 'Demo Journal', status: 'SUBMITTED', emStatus: 'With Editor',
  submittedTime: '2026-04-02T12:34:56Z', updatedTime: '2026-04-03T00:00:00Z', emUpdatedTime: '2026-04-04T00:00:00Z',
  metadata: { manuscriptTitle: 'Example paper' }, emManuscriptNumber: 'DEMO-D-26-00012',
};
const response = (status, data) => ({ ok: status === 200, status, text: JSON.stringify(data) });

test('新版 EM 跨刊列表从 7 篇缩到 1 篇，复查仍缺的在投稿件提示部分读取', async () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({
    ...paper, id: 'abcdef00-1111-2222-3333-44444444444' + i, journal: 'J' + i, journalTitle: 'Journal ' + i,
    emManuscriptNumber: null, metadata: {}, emStatus: 'Under Review',
  }));
  let list = rows, known = [];
  const calls = [], logs = [];
  const ctx = {
    known: async () => known, log: (msg) => logs.push(msg),
    request: async (url) => {
      calls.push(url);
      return response(200, url.endsWith('/submissions') ? list : { userId: 'private-user' });
    },
  };
  const first = await emsubmit.run(ctx);
  known = first.items;
  assert.equal(known.length, 7);
  assert.ok(!first.warnings?.length);
  list = [rows[6]];
  const next = await emsubmit.run(ctx);
  assert.deepEqual(next.items, [known[6]]);
  assert.match(next.warnings?.join(' ') || '', /6 篇/);
  const api = core + '/core/v1/user/';
  assert.deepEqual(calls, ['submissions', 'submissions', 'session/J0', 'submissions'].map((s) => api + s));
  assert.doesNotMatch(JSON.stringify([logs, next.warnings]), /abcdef00|private-user|Journal 0/);
  list = rows;
  assert.ok(!(await emsubmit.run(ctx)).warnings?.length);
});

test('新版 EM 按键发现同数量漏稿，核验会话后能补回，补读失败保留已读结果', async () => {
  const other = { ...paper, id: 'different', journal: 'OTHER', emManuscriptNumber: null };
  const known = parseSubmissions([paper], assert.fail);
  for (const retry of [response(200, [paper, other]), response(401, {}), null]) {
    let calls = 0;
    const result = await emsubmit.run({
      known: async () => known, log() {},
      request: async () => {
        if (++calls === 1) return response(200, [other]);
        if (calls === 2) return response(200, { userId: 42 });
        if (!retry) throw new Error('offline');
        return retry;
      },
    });
    assert.equal(calls, 3);
    const recovered = retry?.ok === true;
    assert.deepEqual(result.items.map((it) => it.key).sort(), recovered ? ['emsubmit:different', 'emsubmit:fake-id'] : ['emsubmit:different']);
    assert.equal(!!result.warnings?.length, !recovered);
  }
});

test('新版 EM 空列表只提示未查到的进行中稿件，已结束和手动结束不触发补读', async () => {
  const [item] = parseSubmissions([paper], assert.fail);
  const known = [{ ...item, status: 'Transfer Pending' },
    { ...item, key: 'emsubmit:ended', manualEnd: { status: item.status, stage: 'expired' } }];
  let calls = 0;
  const ctx = { known: async () => known, log() {}, request: async () => { calls++; return response(200, []); } };
  assert.ok(!(await emsubmit.run(ctx)).warnings?.length);
  assert.equal(calls, 1);
  known.push({ ...item, key: 'emsubmit:active' });
  const result = await emsubmit.run(ctx);
  assert.deepEqual(result.items, []);
  assert.match(result.warnings?.join(' ') || '', /1 篇/);
  assert.equal(calls, 3);
});

test('新版 EM 跨刊列表跳过 INIT 和缺投稿时间的草稿，按稿件所属期刊打开', async () => {
  const logs = [];
  const rows = [
    { id: 'draft', status: 'INIT', submittedTime: null, metadata: null },
    { ...paper, status: 'INIT' }, { ...paper, submittedTime: null }, { ...paper, submittedTime: ' ' },
    paper, { ...paper, id: 'other', journal: 'B', journalTitle: 'Journal B', emStatus: null, emUpdatedTime: null,
      emManuscriptNumber: undefined, metadata: { title: { text: 'Second' }, unknownField: 'B-D-26-00001' } },
  ];
  const { items } = await emsubmit.run({ request: async (url) => {
    assert.equal(url, core + '/core/v1/user/submissions');
    return response(200, rows);
  }, log: (msg, level) => { assert.equal(level, undefined); logs.push(msg); } });
  assert.deepEqual(logs, ['Submit your manuscript total=6 drafts=4 skipped=0 parsed=2 init=2 emptySubmittedTime=2']);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], { platform: 'emsubmit', key: 'emsubmit:fake-id', venue: 'Demo Journal', status: 'With Editor',
    title: 'Example paper', manuscriptId: 'DEMO-D-26-00012', submittedAt: Date.parse(paper.submittedTime), updatedAt: Date.parse(paper.emUpdatedTime), url: board });
  assert.equal(items[1].status, 'SUBMITTED');
  assert.equal(items[1].title, 'Second');
  assert.equal(items[1].updatedAt, Date.parse(paper.updatedTime));
  assert.equal(items[1].manuscriptId, 'B-D-26-00001');
  assert.equal(items[1].url, site + '/B/submissions');
  assert.deepEqual(parseSubmissions([], assert.fail), []);
});

test('新版 EM 查到 0 篇时区分空列表、草稿、缺字段和非列表响应，只记类别与条数', async () => {
  const stats = async (data) => {
    const lines = [];
    const { items } = await emsubmit.run({ request: async () => response(200, data),
      log: (msg, level) => { if (level !== 'warn') lines.push(msg); } });
    assert.deepEqual(items, []);
    assert.equal(lines.length, 1);
    return lines[0];
  };
  assert.equal(await stats([]), 'Submit your manuscript total=0 drafts=0 skipped=0 parsed=0');
  assert.equal(await stats({ secret: 'test' }), 'Submit your manuscript total=? drafts=0 skipped=? parsed=0 invalidList=1');
  const rows = [{ status: 'INIT' }, { submittedTime: null }, null, {}, { submittedTime: paper.submittedTime },
    { ...paper, journal: '' }, { ...paper, status: '', emStatus: '' }, { ...paper, submittedTime: 'invalid' }];
  assert.equal(await stats(rows), 'Submit your manuscript total=8 drafts=2 skipped=6 parsed=0 init=1 emptySubmittedTime=1 missingSubmittedTime=2 missingId=1 invalidJournal=1 missingStatus=1 invalidSubmittedTime=1');
});

test('新版 EM 正式稿只缺稿号不警告，缺标题、刊名、更新时间或跳过异常行仍警告', () => {
  const { emManuscriptNumber, ...row } = { ...paper, metadata: { abstract: 'Demo', keywords: [], title: 'Example paper' } };
  const [item] = parseSubmissions([row], (message) => assert.fail(message));
  assert.equal(item.manuscriptId, '');
  assert.equal(item.key, 'emsubmit:' + row.id);
  for (const missing of [{ metadata: {} }, { journalTitle: '' }, { emUpdatedTime: null, updatedTime: null }, { id: '' }]) {
    const warnings = [];
    const items = parseSubmissions([{ ...row, ...missing }], (_, level) => warnings.push(level));
    assert.deepEqual(warnings, ['warn']);
    assert.equal(items.length, missing.id === '' ? 0 : 1);
  }
});

test('新版 EM 未知字段只警告字段名，标题和稿号留空，保留稳定键', () => {
  const logs = [];
  const log = (s, level) => { assert.equal(level, 'warn'); logs.push(s); };
  const unknown = { ...paper, emManuscriptNumber: null, metadata: { title: { secret: 'private-title' },
    unknown: 'private-value', 'private@example.invalid': 'private-email' }, emStatus: { unexpected: 'private-status' } };
  const items = parseSubmissions([null, {}, unknown, { ...paper, journal: '../invalid' },
    { ...paper, submittedTime: { toString: 42 } }], log);
  assert.equal(items.length, 1);
  assert.equal(items[0].manuscriptId, '');
  assert.equal(items[0].status, 'SUBMITTED');
  assert.equal(items[0].title, '');
  assert.equal(items[0].key, parseSubmissions([paper], assert.fail)[0].key);
  assert.deepEqual(parseSubmissions({ changed: 'private-value' }, log), []);
  assert.match(logs.join(' '), /metadata=\[title,unknown\]/);
  assert.match(logs.join(' '), /changed/);
  assert.doesNotMatch(JSON.stringify([logs, items]), /private/);
  assert.doesNotMatch(logs.join(' '), /fake-id|DEMO|2026-|Example paper/);
});

test('新版 EM 限定新版列表和对应期刊回跳，不接管旧版 EM，不向其他入口发账号', async () => {
  const origins = [site + '/*', core + '/*', identity + '/*'];
  assert.deepEqual(platformOrigins('emsubmit'), origins);
  assert.deepEqual(connectionOrigins('emsubmit'), origins);
  assert.equal(emJournal(board + '/?ready'), 'DEMO');
  assert.equal(pagePlatform(board), 'emsubmit');
  assert.equal(sessionSiteOf(login), 'emsubmit');
  assert.ok(credentialOriginOk('emsubmit', login));
  assert.ok(credentialOriginOk('emsubmit', new URL(login).href));
  for (const url of [board, site + '/DEMO/default.aspx', identity, login.replace('ELSEVIER', 'OTHER'), login.replace('DEMO/', 'OTHER/'),
    login.replace(site, 'https://example.invalid'), login + '&redirectUrl=https://example.invalid', login.replace('https:', 'http:')])
    assert.equal(credentialOriginOk('emsubmit', url), false, url);
  assert.equal(sessionSiteOf(site + '/DEMO/default.aspx'), 'emsubmit');
  for (const url of [board.replace('https:', 'http:'), board.replace('submit.', 'www.')])
    assert.equal(sessionSiteOf(url), null);
  assert.equal(emsubmit.openUrlFor({ journal: 'DEMO' }), board);
  assert.equal(familyOf('emsubmit').id, 'elsevier');
  assert.equal(familyOfItem({ platform: 'emsubmit' }).id, 'elsevier');
  const item = parseSubmissions([paper], assert.fail)[0];
  const restored = newItems({}, { [item.key]: item }, new Set(['emsubmit']));
  assert.equal(restored[item.key].url, board);
  assert.equal(cleanVault({ creds: { emsubmit: { username: 'demo', password: 'offline' } } }).creds.emsubmit.username, 'demo');
  const contains = chrome.permissions.contains;
  try {
    chrome.permissions.contains = async () => false;
    await assert.rejects(emsubmit.run({}), { code: 'need-credential' });
  } finally {
    chrome.permissions.contains = contains;
  }
});

test('新版 EM 401 和匿名页面不能自动连接，续登返回看板后重新检查', async () => {
  for (const [status, body, expected] of [[401, { userId: 'anonymous' }, false], [200, {}, false], [200, { userId: 42 }, true]]) {
    assert.equal(await emSignedIn(async (url) => {
      assert.equal(url, core + '/core/v1/user/session/DEMO');
      return response(status, body);
    }, 'DEMO'), expected);
  }
  const expired = { getState: async () => ({ journal: 'DEMO' }), request: async () => response(401, {}), log() {} };
  await assert.rejects(emsubmit.run({ ...expired, signIn: async () => null }), { code: 'need-human' });
  let calls = 0;
  const result = await emsubmit.run({ ...expired, request: async () => calls++ ? response(200, [paper]) : response(401, {}),
    signIn: async (opts) => {
      assert.equal(opts.credId, 'emsubmit');
      assert.equal(opts.url, board);
      assert.equal(opts.ready({}, { url: login }), false);
      assert.equal(opts.ready({}, { url: board }), true);
      return opts.check({});
    } });
  assert.equal(result.items.length, 1);
  assert.equal(calls, 2);
});

for (const mode of ['借会话', '保存账号', '仍未登录']) {
  test('新版 EM 续登落到本刊首页：' + mode, async (t) => {
    const saved = mode === '保存账号';
    const landing = saved ? home + '/' : home;
    let elapsed = 0, opened = 0, redirects = 0, closed, url = null;
    const reads = [], pages = [landing];
    t.mock.method(Date, 'now', () => elapsed);
    t.mock.method(globalThis, 'setTimeout', (fn, ms) => { elapsed += ms; fn(); });
    mockWorkerTab(t, 7, {
      onCreate: (opts) => {
        assert.equal(opts.url, board);
        opened++;
      },
      remove: async (id) => { closed = id; },
      get: async () => {
        url = pages.shift() || url;
        return { status: 'complete', url };
      },
      update: async (id, opts) => {
        assert.equal(id, 7);
        assert.equal(getWorker(id).credId, saved ? 'emsubmit' : null);
        assert.equal(decodeURIComponent(opts.url), login);
        redirects++;
        if (saved) pages.push(opts.url);
        pages.push(home + '/login-callback', mode === '仍未登录' ? home : board);
      },
    });
    const ctx = {
      log() {}, getState: async () => ({ journal: 'DEMO' }), getCred: async () => saved ? { username: 'demo' } : null,
      request: async () => {
        reads.push(url);
        return url === board ? response(200, [paper]) : response(401, {});
      },
      signIn: (opts) => signInTab(ctx, opts),
    };
    if (mode === '仍未登录') await assert.rejects(emsubmit.run(ctx), { code: 'need-human' });
    else assert.equal((await emsubmit.run(ctx)).items.length, 1);
    assert.deepEqual([opened, redirects, closed], [1, 1, 7]);
    assert.deepEqual(reads, [null, landing, mode === '仍未登录' ? home : board]);
    assert.ok(elapsed <= 6000, '不应等到超时：' + elapsed);
  });
}

test('新版 EM 续登只认本刊首页，首页不触发自动连接或填入凭据', async () => {
  const ctx = {
    log() {}, getState: async () => ({ journal: 'DEMO' }), request: async () => response(401, {}),
    signIn: async ({ ready }) => {
      for (const url of [home, home + '/', home + '?lang=en#start']) {
        assert.equal(ready({}, { url }), true, url);
        assert.equal(SESSION_SITES.emsubmit.pages.test(url), false);
        assert.equal(emJournal(url), null);
        assert.equal(credentialOriginOk('emsubmit', url), false);
      }
      for (const url of [site + '/OTHER', home + '2/', home + '/login-callback', home + '/default.aspx',
        site + '.invalid/DEMO', site + ':8443/DEMO', home.replace('https:', 'http:'), home.replace('//', '//user@'), login])
        assert.equal(ready({}, { url }), false, url);
      return { items: [] };
    },
  };
  await emsubmit.run(ctx);
});

for (const saved of [false, true]) {
  test(`新版 EM 续登跳转时标签消失，提示登录且不交接无效标签（${saved ? '已存账号' : '无账号'}）`, async t => {
    t.mock.method(globalThis, 'setTimeout', fn => fn());
    let reads = 0, redirects = 0;
    mockWorkerTab(t, 8, {
      get: async id => {
        if (redirects) throw new Error('No tab with id: ' + id + '.');
        return { status: 'complete', url: board };
      },
      update: async (id, opts) => {
        assert.equal(decodeURIComponent(opts.url), login);
        redirects++;
        throw new Error('No tab with id: ' + id + '.');
      },
    });
    const ctx = {
      platform: 'emsubmit', log() {}, getState: async () => ({ journal: 'DEMO' }), getCred: async () => saved ? {} : null,
      request: async () => { reads++; return response(401, {}); },
      signIn: opts => signInTab(ctx, opts),
    };
    await assert.rejects(emsubmit.run(ctx), e => {
      assert.equal(e.code, 'need-human', e.message);
      assert.match(e.message, /请.*登录.*Sign in/i);
      assert.doesNotMatch(e.message, /No tab with id/);
      assert.equal(e.tabId, undefined);
      return true;
    });
    assert.deepEqual([reads, redirects, getWorker(8)], [2, 1, undefined]);
  });
}

test('新版 EM 续登跳转的其他错误仍按原错误报告', async t => {
  t.mock.method(globalThis, 'setTimeout', fn => fn());
  const failure = new Error('Navigation denied');
  mockWorkerTab(t, 8, {
    get: async () => ({ status: 'complete', url: board }),
    update: async () => { throw failure; },
  });
  const ctx = {
    platform: 'emsubmit', log() {}, getState: async () => ({ journal: 'DEMO' }), getCred: async () => null,
    request: async () => response(401, {}), signIn: opts => signInTab(ctx, opts),
  };
  await assert.rejects(emsubmit.run(ctx), e => e === failure);
  assert.equal(getWorker(8), undefined);
});

test('新版 EM 跳转一次后仍未登录，立即关闭标签页并结束等待', async (t) => {
  t.mock.method(globalThis, 'setTimeout', (fn) => fn());
  let closed, redirects = 0, reads = 0;
  mockWorkerTab(t, 7, {
    get: async () => ({ status: 'complete', url: board }), update: async () => { redirects++; }, remove: async (id) => { closed = id; },
  });
  const ctx = {
    log() {}, getState: async () => ({ journal: 'DEMO' }), getCred: async () => ({}),
    request: async () => { assert.ok(++reads <= 3); return response(401, {}); },
    signIn: (opts) => signInTab(ctx, opts),
  };
  await assert.rejects(emsubmit.run(ctx), { code: 'need-human', message: /请登录 Elsevier/ });
  assert.deepEqual([reads, redirects, closed], [3, 1, 7]);
});

test('新版 EM、邮件链接和旧版网页的同一篇只显示一次，保留审稿统计和其他期刊', () => {
  const item = parseSubmissions([paper], assert.fail)[0];
  const summary = { ReviewsCompleted: 2 };
  const track = { platform: 'elsevier', manuscriptId: item.manuscriptId, venue: 'DEMO', extra: { reviewSummary: summary } };
  const web = { platform: 'web', manuscriptId: item.manuscriptId, venue: item.venue };
  assert.ok(sameVersion(item, track));
  assert.ok(sameVersion(item, web));
  const shown = resolveItems({ web, track, [item.key]: item, other: { ...web, venue: 'Different Journal' } });
  assert.deepEqual(shown.map((x) => x.platform), ['emsubmit', 'web']);
  assert.deepEqual(shown[0].extra.reviewSummary, summary);
});
