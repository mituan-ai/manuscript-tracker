// TCCT CMS（CCDC、CCC 等）。纯 HTTP。
// 登录：用页面里的 RSA 公钥加密 PIN 和密码，POST index.php（request=ajax），返回 JSON。
// 验证码只在登录失败过的会话里出现，所以默认不需要。

import { needCredential, authRejected, needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';
import { assertCredentialOrigin, sleep } from '../lib/http.js';
import { rsaEncrypt } from '../lib/rsa.js';

const BASE = 'https://cms.amss.ac.cn/';
const DEFAULT_CONFID = 171; // CCDC 2027；其余会议会自动发现
const DISCOVER_EVERY = 7 * 24 * 3600 * 1000;
const CAPTCHA = () => B('TCCT 要验证码：请在网页上登录一次', 'TCCT wants a CAPTCHA: sign in on the website once');

async function authorPage(ctx, confid) {
  const r = await ctx.request(`${BASE}author.php?confid=${confid}`);
  return ctx.extract('tcctAuthor', r.text, r.url);
}

async function loginPage(ctx, confid) {
  const r = await ctx.request(`${BASE}index.php?confid=${confid}`);
  return {
    key: /setPublicKey\('([^']+)'\)/.exec(r.text)?.[1] || null,
    captcha: /var enable_captcha\s*=\s*true/.test(r.text),
  };
}

async function login(ctx, cred, confid) {
  let lp = await loginPage(ctx, confid);
  if (lp.captcha) {
    // 这个会话之前登录失败过，换一个新会话
    await chrome.cookies.remove({ url: BASE, name: 'CMS_SESSID' }).catch(() => {});
    lp = await loginPage(ctx, confid);
    if (lp.captcha) throw needHuman(CAPTCHA());
  }
  if (!lp.key) throw parseError(B('TCCT 登录页里没有找到公钥', 'No public key found on the TCCT sign-in page'));
  const url = `${BASE}index.php?confid=${confid}`;
  assertCredentialOrigin('tcct', url);
  const res = await ctx.request(url, {
    form: { request: 'ajax', user: rsaEncrypt(lp.key, cred.username), pswd: rsaEncrypt(lp.key, cred.password) },
    headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' },
  });
  let data;
  try {
    data = JSON.parse(res.text.trim());
  } catch {
    throw parseError(B(`TCCT 登录接口没有返回 JSON（HTTP ${res.status}）`, `The TCCT sign-in endpoint did not return JSON (HTTP ${res.status})`));
  }
  if (String(data.errno) !== '0') {
    if (/验证码|captcha/i.test(data.errmsg || '')) throw needHuman(CAPTCHA());
    throw authRejected(data.errmsg || B('TCCT 拒绝了账号或密码', 'TCCT rejected the account or password'));
  }
  ctx.log(B('登录成功', 'Signed in'));
}

export default {
  id: 'tcct',
  label: 'TCCT CMS',
  credIds: ['tcct'],
  openUrl: `${BASE}index.php?confid=${DEFAULT_CONFID}`,

  borrowsSession: true,
  // 没填账号时，借用浏览器里现成的登录：要你打开过作者工作区（或在这里登录过）之后才去查（noSession 由 background.js 设）
  async enabled(ctx) {
    if (await ctx.getCred('tcct')) return true;
    return (await ctx.getState()).noSession === false;
  },

  async run(ctx) {
    const cred = await ctx.getCred('tcct');
    const state = await ctx.getState();
    let confids = [...new Set([...(ctx.settings.tcctConfids || []), ...(state.confids?.length ? state.confids : [DEFAULT_CONFID])])];

    const pages = new Map();
    let first = await authorPage(ctx, confids[0]);
    if (!first.loggedIn) {
      if (!cred) throw needCredential(B('请登录一次 TCCT', 'Sign in to TCCT once'));
      ctx.log(B('会话已失效，自动登录', 'Session expired. Signing in again.'));
      await login(ctx, cred, confids[0]);
      first = await authorPage(ctx, confids[0]);
      if (!first.loggedIn) throw parseError(B('登录后仍然打不开作者工作区', 'The author workspace still does not open after sign-in'));
    }
    pages.set(confids[0], first);

    // 每周自动发现一次：哪些 TCCT 会议里有你的投稿
    if (!state.discoveredAt || Date.now() - state.discoveredAt > DISCOVER_EVERY) {
      const r = await ctx.request(`${BASE}default.php?confid=${confids[0]}`);
      const all = await ctx.extract('tcctConfids', r.text, r.url);
      const found = [];
      for (const id of all) {
        const p = pages.get(id) || (await authorPage(ctx, id));
        pages.set(id, p);
        if (p.rows?.length) found.push(id);
        await sleep(300);
      }
      ctx.log(B(`自动发现：${found.length} 个会议有投稿（共检查 ${all.length} 个）`, `Submissions found at ${found.length} of ${all.length} conferences`));
      confids = [...new Set([...(ctx.settings.tcctConfids || []), ...(found.length ? found : confids)])];
      await ctx.setState({ confids, discoveredAt: Date.now() });
    }

    const items = [];
    const warnings = [];
    let checked = 0;
    for (const confid of confids) {
      const p = pages.get(confid) || (await authorPage(ctx, confid));
      if (!p.rows) {
        warnings.push(B(`会议 ${confid} 的作者列表未能读取`, `Unable to read the author list for conference ${confid}`));
        continue;
      }
      checked++;
      const venue = p.confShort || p.confName || `TCCT ${confid}`;
      for (const r of p.rows) {
        items.push({
          key: `tcct:${confid}:${r.id}`,
          platform: 'tcct',
          venue,
          manuscriptId: r.id,
          title: r.title,
          status: r.status,
          extra: { type: r.type, track: r.track, fee: r.fee, confName: p.confName },
          url: `${BASE}author.php?confid=${confid}`,
        });
      }
    }
    if (!checked) throw parseError(warnings[0]);
    return { items, warnings };
  },
};
