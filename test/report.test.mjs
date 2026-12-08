// 诊断报告的页面去隐私：结构和状态留下，标题、姓名、邮箱、编号、表单值去掉。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { redactPage, maskText } from '../lib/report.js';

test('maskText：邮箱和 4 位以上数字打码，短数字保留', () => {
  assert.equal(maskText('SENSORS-3301245 by a.b@uni.edu, 2 files, 2025-01-03'), 'SENSORS-0000000 by [email], 2 files, 0000-01-03');
});

test('redactPage：标题和作者列、长文字、问候语、表单值、脚本和查询参数都去掉，表头和状态保留', () => {
  const { document } = parseHTML(`<!doctype html><html><head><title>Author Dashboard</title><script>var token="x"</script></head><body>
    <p>Dear Dr. Jane Doe</p>
    <table><tr><th>Manuscript ID</th><th>Title</th><th>Authors</th><th>Journal Name</th><th>Status</th></tr>
    <tr><td><a href="/view?id=88812345&amp;s=abc">JMS-2025-04567</a></td><td>A Short Title</td><td>Jane Doe; Li Lei</td><td>Sensors</td><td title="Jane">Under Review</td></tr></table>
    <div>Deep learning for robust estimation of manuscript status in large-scale editorial systems</div>
    <input type="hidden" name="csrf" value="secret-token"><img src="/photo.jpg"></body></html>`);
  const { url, title, html } = redactPage(document, 'https://x.example.com/author/88812345?session=abc#top');
  assert.equal(url, 'https://x.example.com/author/00000000');
  assert.equal(title, 'Author Dashboard');
  for (const kept of ['<th>Title</th>', '<th>Authors</th>', '<td>Sensors</td>', '<td>Under Review</td>', 'JMS-0000-00000', 'href="/view"', 'name="csrf"']) assert.ok(html.includes(kept), kept);
  for (const gone of ['Jane', 'Li Lei', 'A Short Title', 'Deep learning', 'secret-token', 'token', 'photo', 'abc', '88812345']) assert.ok(!html.includes(gone), gone);
});
