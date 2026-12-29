import assert from 'node:assert/strict';

export async function ieice({ sw, p, open, send, waitUntil, idle, manifest }) {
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
