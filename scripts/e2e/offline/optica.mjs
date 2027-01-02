import assert from 'node:assert/strict';

// 仅模拟 Prism 本站已有权限，验证保存账号后续登，重读两张表，按稿号入库。
export async function optica({ sw, send, idle }) {
  const id = 'optica';
  await sw.evaluate(() => {
    const origin = 'https://prism.optica.org';
    const login = origin + '/Account/Login';
    const table = (n, row) => `<div id="tabs-${n}"><table class="queue"><thead><tr><th>Start Date</th>
        <th>Manuscript ID</th><th>Title</th><th>Journal</th><th>Process</th></tr></thead><tbody>${row}</tbody></table></div>`;
    const rows = table(1, '') + table(2, '<tr><td>5 3月 2026</td><td>82</td><td>Example</td><td>Demo</td><td>Peer Review</td></tr>');
    const form = '<div id="tabs-1"><form><input name="__RequestVerificationToken" value="mock"><input name="Password" type="password"></form></div>';
    const fetch = globalThis.fetch;
    globalThis.opticaTest = { fetch, contains: chrome.permissions.contains, methods: [] };
    chrome.permissions.contains = async ({ origins }) => origins?.length === 1 && origins[0] === origin + '/*';
    globalThis.fetch = async (url, opts) => {
      if (!url.startsWith(origin)) return fetch(url, opts);
      opticaTest.methods.push(opts.method);
      if (url === login) {
        opticaTest.ok = opts.body.get('Password') === 'offline' && opts.body.get('__RequestVerificationToken') === 'mock';
        return new Response();
      }
      return Object.defineProperty(new Response(opticaTest.ok ? rows : form), 'url', { value: opticaTest.ok ? url : login });
    };
  });
  assert.ok((await send('saveCred', { id, username: 'author@example.invalid', password: 'offline' })).ok);
  await idle();
  const result = await send('state');
  assert.equal(result.platforms.optica.status, 'ok', result.platforms.optica.message);
  assert.equal(result.items['optica:82'].status, 'Peer Review');
  assert.deepEqual(await sw.evaluate(() => opticaTest.methods), ['GET', 'POST', 'GET']);
  assert.ok((await send('session', { id, connect: false })).ok);
  await sw.evaluate(() => {
    globalThis.fetch = opticaTest.fetch;
    chrome.permissions.contains = opticaTest.contains;
    delete globalThis.opticaTest;
  });
  console.log('✓ Optica Prism 保存账号后自动续登一次，重读列表并保存 1 篇合著稿件');
}
