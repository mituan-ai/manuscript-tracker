import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { isNatureSpd, NATURE_SPD, readNatureSites } from '../lib/nature.js';
import { naturePage } from './helpers/nature-page.mjs';

const spd = 'https://mts-spd.nature.com/apps/spd.plex?example=1';
const main = 'https://mts-test-1.nature.com/cgi-bin/main.plex';
const read = (url, html) => Array.from(runInNewContext(`(${readNatureSites})(expected)`, {
  URL, location: new URL(url), document: parseHTML(html).document, expected: NATURE_SPD,
}));

test('Nature：只从已登录的跨刊账户总页发现期刊，注入时跳到其他页面也不读', () => {
  const html = naturePage([main]);
  assert.ok(isNatureSpd(spd));
  assert.deepEqual(read(spd, html), ['mts-test-1.nature.com']);
  assert.deepEqual(read(spd, html.replace('logoff', 'login')), []);
  assert.deepEqual(read(spd, '<input type="password">' + html), []);
  for (const url of [spd.replace('https:', 'http:'), spd.replace('mts-', 'other.mts-'), spd.replace('.com', '.com.example'),
    spd.replace('.com', '.com:8443'), spd.replace('mts-', 'user@mts-'), spd.replace('plex', 'plex/'), spd.replace('spd.plex', 'other.plex')]) {
    assert.ok(!isNatureSpd(url), url);
    assert.deepEqual(read(url, html), [], url);
  }
});

test('Nature：只取作者稿号链接的分刊域名，过滤审稿、站外、非标端口、用户信息和非 main.plex 链接', () => {
  const invalid = ['mts-spd.nature.com', 'mts-.nature.com', 'mts-wrong-.nature.com', 'mts_bad.nature.com',
    'mts-a.nature.com.example', 'mts-a.sub.nature.com', 'mts-a.nature.com:8443', 'user@mts-a.nature.com',
    'other.nature.com', 'mts-' + 'a'.repeat(60) + '.nature.com'].map((h) => main.replace('mts-test-1.nature.com', h));
  invalid.push('broken', '/cgi-bin/main.plex', main.replace('//', ''), main.replace('https:', 'http:'), main + '/other', main + '?form_type=logout');
  assert.deepEqual(read(spd, naturePage(invalid)), []);
  assert.deepEqual(read(spd, naturePage([main + '?el=first', main + '?el=second', main.replace('test-1', 'b')])),
    ['mts-test-1.nature.com', 'mts-b.nature.com']);
});
