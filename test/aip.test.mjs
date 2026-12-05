// AIP 适配器 run() 在各种站点结果组合下的返回值和状态（模拟 fetch 与 chrome，页面虚构，结构照真实的 jap.peerx-press.org）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { pxpPage } from '../lib/extract.js';

globalThis.chrome = { permissions: { contains: async () => true } };
const { default: aip } = await import('../adapters/aip.js');

const page = (body) => `<html><head><title>Journal</title><base href="/"></head><body>${body}</body></html>`;
const LOGIN = page('<form><input name="login"><input type="password" name="password"></form>');
const LOGOUT = '<a href="/cgi-bin/main.plex?form_type=logout">Log Out</a>';
const HOME = page(`${LOGOUT}<a href="cgi-bin/main.plex?form_type=view_ms&ms_id=1&ms_rev_no=0">#X</a>`);
const DETAIL = page(`${LOGOUT}<table><tr><th>Manuscript #</th><td>JAP26-AR-00001</td></tr><tr><th>Current Stage</th><td>Under Review</td></tr><tr><th>Title</th><td>T</td></tr></table>`);

/** pages：网站 → { home, detail, status }。 */
function setup(pages, sites, { alive = () => true } = {}) {
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const p = pages[u.hostname];
    const body = u.searchParams.get('form_type') === 'view_ms' ? p.detail : p.home;
    return { url, status: p.status || 200, ok: !p.status || p.status < 400, headers: { get: () => 'text/html; charset=utf-8' }, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
  };
  let state = { connected: true, sites, expired: [] };
  const ctx = {
    alive,
    log: () => {},
    getState: async () => state,
    updateState: async (fn) => (state = fn(state)),
    extract: async (_name, html, url) => pxpPage(parseHTML(html).document, url),
  };
  return { ctx, state: () => state };
}

const A = 'jap.peerx-press.org';
const B_ = 'apl.peerx-press.org';

test('AIP：只打开过登录页的期刊不提示过期，也不算查询成功', async () => {
  const { ctx, state } = setup({ [A]: { home: LOGIN } }, { [A]: { journal: 'JAP' } });
  await assert.rejects(aip.run(ctx), (e) => e.code === 'need-human' && /还没有登录/.test(e.message));
  assert.deepEqual(state().expired, []);
  assert.equal(state().sites[A].okAt, undefined);
});

test('AIP：一本正常、一本登录过期 → 正常的照常更新，过期的记进 expired，不算警告', async () => {
  const { ctx, state } = setup({ [A]: { home: HOME, detail: DETAIL }, [B_]: { home: LOGIN } }, { [A]: { journal: 'JAP' }, [B_]: { journal: 'APL', okAt: 1 } });
  const r = await aip.run(ctx);
  assert.deepEqual(r.items.map((i) => i.key), ['aip:JAP26-AR-00001']);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(state().expired, [B_]);
  assert.ok(state().sites[A].okAt > 1);
});

test('AIP：全部过期 → 需要登录；出错的期刊保留上次的过期标记', async () => {
  const { ctx, state } = setup({ [A]: { home: LOGIN }, [B_]: { home: '', status: 503 } }, { [A]: { journal: 'JAP', okAt: 1 }, [B_]: { journal: 'APL', okAt: 1 } });
  state().expired = [B_];
  await assert.rejects(aip.run(ctx), (e) => e.code === 'error' && /APL/.test(e.message)); // 有出错的：报出错
  assert.deepEqual(state().expired.sort(), [B_, A].sort());
});

test('AIP：页面认不出来 → 保留「改版」类型', async () => {
  const { ctx } = setup({ [A]: { home: page('<p>maintenance</p>') } }, { [A]: { journal: 'JAP', okAt: 1 } });
  await assert.rejects(aip.run(ctx), (e) => e.code === 'parse-error' && /JAP/.test(e.message));
});

test('AIP：查询中途作废（断开）→ 不再请求，也不改状态', async () => {
  let calls = 0;
  const { ctx, state } = setup({ [A]: { home: HOME, detail: DETAIL } }, { [A]: { journal: 'JAP', okAt: 1 } }, { alive: () => calls++ < 1 });
  const before = state();
  assert.deepEqual(await aip.run(ctx), { items: [] });
  assert.equal(state(), before);
});

test('AIP：已连接但还没有期刊时不查询', async () => {
  assert.equal(await aip.enabled({ getState: async () => ({ connected: true, sites: {} }) }), false);
  assert.equal(await aip.enabled({ getState: async () => ({ connected: true, sites: { [A]: {} } }) }), true);
});
