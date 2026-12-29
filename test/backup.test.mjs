// 备份文件：加密往返、密码错误、文件不对或被改过，以及恢复时的清洗和合并规则。
import test from 'node:test';
import assert from 'node:assert/strict';
import { sealBackup, openBackup, cleanVault, cleanSettings, mergeVault, newItems } from '../lib/backup.js';
import { resolveItems } from '../lib/normalize.js';

const data = { vault: { creds: { ieee: { username: 'a@x.org', password: 'p', savedAt: 1 } } }, items: { 'mdpi:x-1': { platform: 'mdpi' } } };

test('备份：用密码加密，换个密码解不开，不是备份文件也认得出来', async () => {
  const text = await sealBackup(data, 'correct horse');
  assert.ok(!text.includes('a@x.org') && !text.includes('"p"')); // 文件里看不到账号和密码
  assert.deepEqual(await openBackup(text, 'correct horse'), data);
  await assert.rejects(openBackup(text, 'wrong password'), (e) => e.code === 'bad-password');
  await assert.rejects(openBackup('{"hello":1}', 'correct horse'), (e) => e.code === 'bad-file');
  await assert.rejects(openBackup('not json', 'correct horse'), (e) => e.code === 'bad-file');
  await assert.rejects(sealBackup(data, 'short'), (e) => e.code === 'weak-password');
});

test('备份：被改过的文件头（迭代次数、哈希、编码、长度）都当成坏文件，不去解', async () => {
  const f = JSON.parse(await sealBackup(data, 'correct horse'));
  const tamper = (patch) => openBackup(JSON.stringify({ ...f, ...patch, kdf: { ...f.kdf, ...patch.kdf } }), 'correct horse');
  for (const patch of [{ kdf: { iterations: 999999999 } }, { kdf: { iterations: '600000' } }, { kdf: { iterations: 1000 } }, { kdf: { hash: 'SHA-1' } }, { iv: '###' }, { iv: btoa('short') }, { kdf: { salt: 5 } }, { ct: '' }])
    await assert.rejects(tamper(patch), (e) => e.code === 'bad-file', JSON.stringify(patch));
});

test('备份：稿件很多（几百 KB）也能导出', async () => {
  const items = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`mdpi:x-${i}`, { platform: 'mdpi', status: 'Under review', title: 'T'.repeat(300), history: Array.from({ length: 20 }, (_, j) => ({ at: j, status: 'S' })) }]));
  const text = await sealBackup({ items }, 'correct horse');
  assert.ok(text.length > 300000); // 远超一次展开参数会栈溢出的大小（约 12 万）
  assert.equal(Object.keys((await openBackup(text, 'correct horse')).items).length, 400);
});

test('恢复：凭证库只认已知账号和合法格式，原型属性之类的键进不来', () => {
  const v = cleanVault(JSON.parse('{"creds":{"ieee":{"username":" a@x.org ","password":"p","savedAt":2},"__proto__":{"username":"x","password":"y"},"evil":{"username":"x","password":"y"},"tcct":{"username":"","password":"y"},"ras":{"username":"u","password":"p","savedAt":"bad"}},"elsevier":["https://track.authorhub.elsevier.com/?uuid=1c9e6a4e-2c7a-4a52-9d36-3f3a0e9f1b2d","not a link"],"track":{"iop":["JPCM-123456","bad id"],"aps":["no-bar"],"toString":["x"]}}'));
  assert.deepEqual(Object.keys(v.creds).sort(), ['ieee', 'ras']);
  assert.equal(v.creds.ieee.username, 'a@x.org');
  assert.equal(v.creds.ras.savedAt, 0);
  assert.equal(Object.getPrototypeOf(v.creds), Object.prototype);
  assert.deepEqual(v.elsevier, ['1c9e6a4e-2c7a-4a52-9d36-3f3a0e9f1b2d']);
  assert.deepEqual(v.track, { iop: ['JPCM-123456'] });
  assert.deepEqual(cleanVault(null), { creds: {}, elsevier: [], track: {} });
});

test('恢复：账号保留保存时间更晚的（一样新时保留本机的），链接和稿件号取并集', () => {
  const local = { creds: { ieee: { username: 'new@x.org', password: 'n', savedAt: 5, source: 'captured' }, tcct: { username: 't', password: 't', savedAt: 1 }, css: { username: 'c', password: 'c', savedAt: 3, source: 'captured' } }, elsevier: ['a'], track: { iop: ['IOP-1'] } };
  const backup = cleanVault({ creds: { ieee: { username: 'old@x.org', password: 'o', savedAt: 2 }, tcct: { username: 't2', password: 't2', savedAt: 3 }, css: { username: 'c2', password: 'c2', savedAt: 3 } }, track: { iop: ['JPCM-123456'] } });
  const { vault, taken } = mergeVault(local, backup);
  assert.equal(vault.creds.ieee.username, 'new@x.org'); // 本机的更新
  assert.equal(vault.creds.tcct.username, 't2'); // 备份的更新
  assert.equal(vault.creds.css.source, 'captured'); // 一样新：保留本机的
  assert.equal(taken, 1);
  assert.deepEqual(vault.track.iop, ['IOP-1', 'JPCM-123456']);
});

test('恢复：稿件记录按白名单重建，坏字段进不来，本机已有的不被覆盖', () => {
  const known = new Set(['mdpi', 'iop']);
  const add = newItems({ 'mdpi:x-1': { platform: 'mdpi', status: 'Accepted' } }, {
    'mdpi:x-1': { platform: 'mdpi', status: 'Under review' },
    'iop:Y-2': { platform: 'iop', status: 'Under review', title: 7, manuscriptId: 123, url: 'javascript:alert(1)', history: 'bad', people: [null, { role: 'ED', name: 'A' }], extra: { reviewSummary: 'x' }, submittedAt: 5 },
    'iop:no-status': { platform: 'iop' },
    'evil:z': { platform: 'evil', status: 'x' },
    'mdpi:wrong-prefix': { platform: 'iop', status: 'x' },
    junk: 'x',
  }, known);
  assert.deepEqual(Object.keys(add), ['iop:Y-2']);
  const it = add['iop:Y-2'];
  assert.equal(it.key, 'iop:Y-2');
  assert.equal(it.title, undefined);
  assert.equal(it.manuscriptId, undefined);
  assert.equal(it.url, undefined);
  assert.equal(it.extra, undefined);
  assert.deepEqual(it.people, [{ role: 'ED', name: 'A' }]);
  assert.equal(it.history.length, 1);
  assert.equal(it.submittedAt, 5);
});

test('备份往返保留网站日期，非法日期仅丢弃该字段', async () => {
  const key = 'emsubmit:site-date', status = 'Under Review';
  const history = [200, -1, '200', 9e15].map((siteAt, i) => ({ at: 300 + i, siteAt, status }));
  const items = { [key]: { platform: 'emsubmit', status, history } };
  const text = await sealBackup({ items }, 'test-password');
  const restored = newItems({}, (await openBackup(text, 'test-password')).items, new Set(['emsubmit']));
  assert.deepEqual(restored[key].history, [history[0], { at: 301, status }, { at: 302, status }, { at: 303, status }]);
});

test('手动结束标记随加密备份恢复，已失效和不合法的标记不能改变阶段', async () => {
  const status = 'Under Review';
  const mark = { status, stage: 'transferred', at: 100 };
  const items = Object.fromEntries([mark, { ...mark, stage: 'expired' }, { ...mark, invalidated: true },
    { ...mark, status: 'Submitted' }, { ...mark, stage: 'withdrawn' }, { ...mark, at: -1 }, { ...mark, stage: 'resubmitted' },
    { ...mark, stage: 'accepted' }, { ...mark, stage: 'rejected' },
  ].map((manualEnd, i) => ['mdpi:' + i, { platform: 'mdpi', status, manualEnd }]));
  const text = await sealBackup({ items }, 'test-password');
  const restored = newItems({}, (await openBackup(text, 'test-password')).items, new Set(['mdpi']));
  assert.deepEqual(restored['mdpi:0'].manualEnd, mark);
  assert.deepEqual(restored['mdpi:1'].manualEnd, items['mdpi:1'].manualEnd);
  assert.equal(restored['mdpi:4'].manualEnd, undefined);
  assert.equal(restored['mdpi:5'].manualEnd, undefined);
  for (const key of ['mdpi:6', 'mdpi:7', 'mdpi:8']) assert.deepEqual(restored[key].manualEnd, items[key].manualEnd);
  assert.deepEqual(resolveItems(restored).map((i) => i.stage),
    ['transferred', 'expired', 'reviewing', 'reviewing', 'reviewing', 'reviewing', 'resubmitted', 'accepted', 'rejected']);
});

test('恢复：设置逐项检查', () => {
  assert.deepEqual(cleanSettings({ notify: false, lang: 'fr', interval: 60, tcctConfids: [171, '171&x=1', -1], scholaroneSites: ['tii', 'bad site!'], pauseWhenActiveMinutes: 99999 }), { notify: false, interval: 60, tcctConfids: [171], scholaroneSites: ['tii'] });
  assert.deepEqual(cleanSettings({ ratePrompted: true, rate: { firstSuccessAt: 10, days: ['old'] } }), { ratePrompted: true });
  assert.deepEqual(cleanSettings({ ratePrompted: false }), {});
  assert.deepEqual(cleanSettings({ ratedStore: true, starredGithub: true, ratePrompted: 'yes' }), { ratedStore: true, starredGithub: true });
});

test('旧记录迁移保留关联，普通稿件不带完整追踪链接和作者查询参数', async () => {
  const { stripTrackingUrls, trackingKeys } = await import('../lib/tracking.js');
  const uuid = '12345678-aaaa-bbbb-cccc-123456789012';
  const items = {
    'elsevier:e': { platform: 'elsevier', url: 'https://track.authorhub.elsevier.com/?uuid=' + uuid, status: 'Under Review' },
    'aps:a': { platform: 'aps', url: 'https://authors.aps.org/Submissions/status?author=Example', status: 'Under Review' },
  };
  await stripTrackingUrls(items);
  const restored = newItems({}, items, new Set(['elsevier', 'aps']));
  assert.match(restored['elsevier:e'].trackRef, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(restored), /12345678-aaaa|author=Example/);
  assert.deepEqual(trackingKeys('aps', ['LL12345|A']), trackingKeys('aps', ['LL12345|B']));
});

test('移除备份往返保留归属、移除选择，旧备份不能找回本机移除的稿件或凭据', async () => {
  const { restoreAccounts, restoreItems } = await import('../lib/backup.js');
  const { loginOwner, rexOwner } = await import('../lib/accounts.js');
  const cred = { username: 'Sample@example.invalid', password: 'offline' };
  const login = await loginOwner('ieee', cred.username);
  const a = await rexOwner('actor', login);
  const b = await rexOwner('other');
  const row = (key, ...owners) => ({ key, platform: 'rex', status: 'Submitted', owners });
  const original = {
    items: { 'rex:ab': row('rex:ab', b) }, removedItems: { 'rex:stop': row('rex:stop', b) },
    accountLinks: { [a.accountId]: a }, removedAccounts: { [login.accountId]: 'ieee' },
  };
  const data = await openBackup(await sealBackup(original, 'sample-123'), 'sample-123');
  const known = new Set(['rex']);
  const state = await restoreAccounts({}, data, {}, {});
  const { add, removedItems } = restoreItems({}, data, known, state.accountLinks);
  assert.deepEqual(add['rex:ab'].owners, [b]);
  assert.deepEqual(removedItems['rex:stop'].owners, [b]);
  assert.deepEqual(state.removedAccounts, original.removedAccounts);
  assert.deepEqual(state.accountLinks, original.accountLinks);
  const local = { ...state, items: add, removedItems };
  const incoming = { ieee: cred };
  const old = { items: { 'rex:a': row('rex:a', a), 'rex:ab': row('rex:ab', a), 'rex:stop': row('rex:stop', b) } };
  await restoreAccounts(local, old, {}, incoming);
  assert.deepEqual(incoming, {});
  assert.deepEqual(restoreItems(local, old, known, state.accountLinks).add, {});
  assert.deepEqual(local.items['rex:ab'].owners, [b]);
  assert.deepEqual((await restoreAccounts({}, data, { ieee: cred }, {})).removedAccounts, {});
});

test('移除账号的删除键随备份合并，不能跨刊拦截或复活旧备份里的无归属稿', async () => {
  const { restoreAccounts, restoreItems } = await import('../lib/backup.js');
  const key = 'a'.repeat(64), id = 'scholarone:demo';
  const old = 'scholarone:demo:OLD', fresh = 'scholarone:demo:NEW';
  const local = { removedAccounts: { [key]: { id, keys: [old] } } };
  const backup = { removedAccounts: { [key]: { id, keys: [fresh, old, 'scholarone:other:X', 'rex:Y', 3] } } };
  const state = await restoreAccounts(local, backup, {}, {});
  assert.deepEqual(state.removedAccounts[key], { id, keys: [old, fresh] });
  const rows = { items: { [old]: { platform: 'scholarone', status: 'Submitted' } } };
  assert.deepEqual(restoreItems(state, rows, new Set(['scholarone']), {}).add, {});
});

test('恢复备份过滤已删账号的主记录后，另一来源的暂停稿仍可单独恢复', async () => {
  const { restoreItems } = await import('../lib/backup.js');
  const accountId = 'b'.repeat(64);
  const local = { removedAccounts: { [accountId]: { id: 'scholarone:demo', keys: ['scholarone:demo:7'] } } };
  const backup = { removedItems: {
    'scholarone:demo:7': { platform: 'scholarone', status: 'Submitted', owners: [{ accountId }] },
    'rex:7': { platform: 'rex', status: 'Submitted', removedWith: 'scholarone:demo:7' },
  } };
  const { removedItems } = restoreItems(local, backup, new Set(['rex', 'scholarone']), {});
  assert.deepEqual(Object.keys(removedItems), ['rex:7']);
  assert.equal(removedItems['rex:7'].removedWith, undefined);
});

test('恢复 SciCloud 时保留能决定阶段的文件夹，忽略未知栏目', () => {
  const sections = ['未提交修改稿', '待提交修改稿', '已录用稿件', '已驳回稿件', '未知栏目'];
  const items = Object.fromEntries(sections.map((section, i) =>
    ['scicloud:Demo:' + i, { platform: 'scicloud', section, status: '外审中' }]));
  const restored = newItems({}, items, new Set(['scicloud']));
  assert.deepEqual(resolveItems(restored).map(it => it.stage),
    ['revision', 'revision', 'accepted', 'withdrawn', 'reviewing']);
  assert.equal(restored['scicloud:Demo:4'].section, undefined);
});
