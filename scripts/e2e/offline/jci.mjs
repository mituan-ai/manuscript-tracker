import assert from 'node:assert/strict';

// JCI 仅在账号页填写用户名，后台用投稿站的表单续登。
export async function jci({ sw, p, open, send, waitUntil, idle }) {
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
