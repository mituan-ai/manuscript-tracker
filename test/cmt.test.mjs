import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import { scanPage, siteOf } from '../lib/scan.js';
import { stageOf } from '../lib/normalize.js';
import { toItems } from '../adapters/web.js';

const url = 'https://cmt3.research.microsoft.com/DEMO2030/Submission/Index';
const doc = (body) => parseHTML(`<html><head><title>Author Console</title></head><body>${body}</body></html>`).document;
const list = (status) => `<div id="authorSubmissionsList"><table>
  <thead><tr><th><a>Paper ID</a></th><th>Title</th><th>Track</th>${status ? '<th>Status</th>' : ''}<th>Files</th><th>Actions</th></tr>
    <tr><th><input></th><th><input></th><th><input></th></tr></thead>
  <tbody><tr><td class="id"><a>108</a></td>
    <td class="submission"><div class="title"><strong>Sample paper</strong></div>
      <div class="abstract"><a>View abstract</a><div>Extra paragraph</div></div></td>
    <td>Demo 2030 Conference Submission</td>
    ${status ? `<td><span>${status}</span><a>View Reviews</a><button>View Chair Note</button></td>` : ''}
    <td>paper.pdf</td><td><a>Withdraw Submission</a></td></tr></tbody>
</table></div>`;
const conference = '<a id="conferenceDropdownMenuButton">Demo Conference 2030</a>';

test('CMT 作者列表没有状态列时记为已投稿，只取稿号、标题和会议名', () => {
  const p = scanPage(doc(conference + list()), url);
  assert.deepEqual(p.rows.map((r) => [r.id, r.title, r.status]), [['108', 'Sample paper', 'Submitted']]);
  assert.equal(p.journal, 'Demo Conference 2030');
  const [item] = toItems({ site: siteOf(url), url, journal: p.journal }, p.rows);
  assert.deepEqual([item.platform, item.manuscriptId, item.venue, stageOf(item.status)], ['web', '108', p.journal, 'submitted']);
});

test('CMT 只取 Status 列的状态，会议名缺失时回退到会议代码', () => {
  for (const status of ['Awaiting Decision', 'Accept', 'Reject']) {
    const p = scanPage(doc(list(status)), url.replace('Submission/Index', 'Console/Author'));
    assert.deepEqual(p.rows.map((r) => [r.title, r.status]), [['Sample paper', status]]);
    assert.equal(p.journal, 'DEMO2030');
  }
});

test('CMT 作者规则不用于其他网站或非作者控制台', () => {
  const other = url.replace('.com/', '.com.example.org/');
  assert.deepEqual(scanPage(doc(list()), other).rows, []);
  assert.match(scanPage(doc(list('Accept')), other).rows[0].title, /Extra paragraph/);
  const chair = list('Accept').replace('authorSubmissionsList', 'chairSubmissionsList');
  assert.deepEqual(scanPage(doc(chair), url.replace('Submission/Index', 'Console/Chair')).rows, []);
});

test('已追踪的 CMT 作者页自动更新时，无状态列也能送到扫描器', () => {
  const document = doc(conference + list());
  const window = { location: new URL(url) };
  window.top = window;
  let message;
  runInNewContext(readFileSync(new URL('../content/capture.js', import.meta.url), 'utf8'), {
    document, window, top: window, location: window.location, setTimeout() {},
    MutationObserver: class { observe() {} },
    chrome: { runtime: { sendMessage: async (msg) => { message = msg; return { ok: true }; } } },
  });
  assert.equal(message?.type, 'tracker:webpage');
  const p = scanPage(doc(message.html), url);
  assert.deepEqual(p.rows.map((r) => [r.id, r.status, r.journal]), [['108', 'Submitted', 'Demo Conference 2030']]);
});
