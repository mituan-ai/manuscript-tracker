// MDPI 没登录时：稿件页经 /user/login 跳到 auth.mdpi.com，扩展没有那个网站的权限，fetch 直接失败（2026-12 在真实扩展里复现）。
// 只有这种失败、而且稿件页确实返回跳转时才算没登录；超时、人机验证、网络抖动都原样报错。
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.chrome = { permissions: { contains: async () => true } };
const { default: mdpi } = await import('../adapters/mdpi.js');
const ctx = { log: () => {} };
const page = (url, status, body = '<html></html>') => ({ url, status, ok: status < 400, type: 'basic', headers: { get: () => 'text/html' }, arrayBuffer: async () => new TextEncoder().encode(body).buffer });

/** follow：正常请求（跟随跳转）的结果；manual：不跟随跳转的探测结果。 */
function mock({ follow, manual }) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push(init.redirect || 'follow');
    return (init.redirect === 'manual' ? manual : follow)(url);
  };
  return calls;
}
const fail = () => {
  throw new TypeError('Failed to fetch');
};

test('MDPI：跳去 auth.mdpi.com 登录被拒、稿件页确实是跳转 → 需要登录', async () => {
  mock({ follow: fail, manual: (url) => ({ url, status: 0, type: 'opaqueredirect' }) });
  await assert.rejects(mdpi.run(ctx), (e) => e.code === 'need-human');
});

test('MDPI：网络抖动（探测时不是跳转）→ 原样报错', async () => {
  mock({ follow: fail, manual: (url) => page(url, 200) });
  await assert.rejects(mdpi.run(ctx), (e) => !e.code && e.message === 'Failed to fetch');
});

test('MDPI：离线（探测也失败）→ 原样报错', async () => {
  mock({ follow: fail, manual: fail });
  await assert.rejects(mdpi.run(ctx), (e) => !e.code && e.message === 'Failed to fetch');
});

test('MDPI：人机验证页 → 被拦截，不探测', async () => {
  const calls = mock({ follow: (url) => page(url, 403, '<html>Just a moment… cf_chl_opt</html>'), manual: fail });
  await assert.rejects(mdpi.run(ctx), (e) => e.code === 'blocked');
  assert.deepEqual(calls, ['follow']);
});

test('MDPI：超时 → 原样报错，不探测', async () => {
  const calls = mock({
    follow: () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    },
    manual: fail,
  });
  await assert.rejects(mdpi.run(ctx), (e) => !e.code && /25/.test(e.message));
  assert.deepEqual(calls, ['follow']);
});
