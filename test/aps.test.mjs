import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/fake.mjs';
import aps, { apsVenue, parseApsEntries, statusUrl } from '../adapters/aps.js';
import { cleanVault } from '../lib/backup.js';
import { buildReport } from '../lib/report.js';
import { saveTracking } from '../lib/tracking.js';

test('APS 优先采用结果页刊名，缺失时按标准稿号首字母补刊名', () => {
  assert.equal(apsVenue('LX12345', 'Physical Review Materials'), 'Physical Review Materials');
  for (const [prefix, name] of Object.entries({
    A: 'A', B: 'B', C: 'C', D: 'D', E: 'E', F: 'Fluids', L: 'Letters', M: 'Materials', N: 'Applied',
    W: 'Research', X: 'X', Y: 'Physics Education Research',
  })) assert.equal(apsVenue(prefix + 'T12345'), 'Physical Review ' + name);
  assert.equal(apsVenue('RV12345'), 'Reviews of Modern Physics');
  assert.equal(apsVenue('MK12345R1'), 'Physical Review Materials');
});

test('APS 未确认的首字母、非标准编号和可能转刊的字母后缀不猜刊名', () => {
  for (const code of ['JK12345', 'M1234', 'MAT12345', 'LL12345A', 'BX12345MR'])
    assert.equal(apsVenue(code), 'APS Physical Review', code);
  assert.equal(apsVenue('LL12345A', 'Physical Review A'), 'Physical Review A');
});

test('APS 稿号允许字母、修改轮次后缀，支持姓在前和多种分隔符', () => {
  const cases = [
    ['ll12345a\tDemo-Test', 'LL12345A|Demo-Test'],
    ["BX10234R1　O'Demo", "BX10234R1|O'Demo"],
    ['de la Demo LL12345', 'LL12345|de la Demo'],
    ['示例姓，xq20002ab', 'XQ20002AB|示例姓'],
    ['ABC123456: D’Exemple', 'ABC123456|D’Exemple'],
    ['X1234 Демо', 'X1234|Демо'],
  ];
  const saved = cases.map(([, entry]) => entry);
  assert.deepEqual(parseApsEntries(cases.map(([line]) => line).join('\n')), saved);
  assert.deepEqual(cleanVault({ track: { aps: saved } }).track.aps, saved);
  assert.deepEqual(parseApsEntries('LL12345|||Demo;LL12345|Demo'), ['LL12345|Demo']);
});

test('APS 粘贴状态页网址可解码两项参数，按稿号和姓去重', () => {
  const url = 'https://authors.aps.org/Submissions/status/?author=de+la+Demo&accode=bx10234r1';
  assert.deepEqual(parseApsEntries([url, 'BX10234R1 de la Demo', statusUrl('LL12345A', '示例姓')].join('；')),
    ['BX10234R1|de la Demo', 'LL12345A|示例姓']);
});

test('APS 拒绝缺项、其他平台、超长后缀和伪造的查询网址', () => {
  const bad = ['Demo', 'LL12345', 'LL12345R1', 'LL12345 |', 'LL12345 123', 'LL12345 BX10234',
    'LL12345ABC Demo', 'BX10234R123 Demo', 'JPCM-123456 Demo', 'OTHER-LL12345 Demo', 'X-25-1234 Demo',
    'https://authors.aps.org.invalid/Submissions/status?accode=LL12345&author=Demo',
    'https://authors.aps.org/other?accode=LL12345&author=Demo',
    'https://authors.aps.org/Submissions/status?accode=LL12345'];
  assert.deepEqual(parseApsEntries(bad.join('\n')), []);
});

test('APS 首次添加有错行时只记形状，未启用也能反馈，取消诊断不带出', async () => {
  const stored = {};
  chrome.runtime = { getManifest: () => ({ version: '1' }) };
  chrome.storage = { local: {
    get: async (keys) => Object.fromEntries([keys].flat().map((k) => [k, stored[k]])),
    set: async (patch) => Object.assign(stored, patch),
  } };
  const text = 'LL12345A Demo\nXY12345 Demo2!\n示例姓\nZZ12345\nFake+42@example.invalid';
  const result = await saveTracking('aps', { append: true, text }, { alive: () => true });
  assert.equal(result.ok, false);
  assert.equal(result.bad.length, 4);
  assert.equal(stored.vault, undefined);
  assert.doesNotMatch(JSON.stringify(stored), /Demo|LL|XY|ZZ|12345|示例|Fake|example|invalid/);
  for (const platforms of [{}, { aps: { status: 'disabled' } }, { aps: { status: 'ok' } }]) {
    const state = { adapters: [aps], items: {}, settings: {}, platforms };
    const report = await buildReport(state);
    const shapes = report.platforms.aps.inputShapes;
    assert.equal(shapes.length, 4);
    assert.equal(shapes[0], 'AA99999 Aa9?');
    assert.equal(shapes[2], 'AA99999');
    assert.doesNotMatch(JSON.stringify(report), /Demo|LL12345|XY12345|ZZ12345|示例|Fake|example|invalid/);
    assert.deepEqual((await buildReport(state, [], { include: false })).platforms, {});
  }
});
