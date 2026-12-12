// PaperCept / PaperPlaza。纯 HTTP，无验证码，不用 Cookie。
// 流程：start.pl → Login 命令打开登录表单 → POST login.pl → Access 页里的各期刊/会议入口
//      → 进入入口 → AccessAuthorspace 命令 → 作者工作区表格。
// 同一套系统按学会分站，各站的 PIN 互不相通：
//   ifac-sms.org        IFAC：Automatica、IFAC 会议（实测）
//   css.paperplaza.net  IEEE 控制系统学会：TAC、TCST、L-CSS、OJCSYS、CDC、ACC（入口页结构同 IFAC，未用真实账号实测）
//   ras.papercept.net   IEEE 机器人与自动化学会：RA-L、T-RL、ICRA、IROS、CASE（同上）

import { needCredential, authRejected, parseError } from '../lib/errors.js';
import { B, mapB } from '../lib/i18n.js';
import { formWith, assertCredentialOrigin, sleep } from '../lib/http.js';
import { parseDate } from '../lib/normalize.js';
import { PERMISSION } from '../lib/hosts.js';

const MAX_EVENTS = 16; // 一次查询最多打开的期刊、会议入口
// 登录后的期刊/会议入口是 http:// 链接（实测 Automatica），扩展只有 https 权限，http 请求会直接 Failed to fetch
const https = (url) => url.replace(/^http:\/\//i, 'https://');

export async function page(ctx, url, form) {
  let r = await ctx.request(https(url), { form });
  // 跟随 <meta http-equiv="refresh">
  const refresh = /<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["']?\d+\s*;\s*url=([^"'>]+)/i.exec(r.text);
  if (refresh) r = await ctx.request(https(new URL(refresh[1], r.url).href));
  return ctx.extract('ppPage', r.text, r.url);
}

const command = (p, name) => formWith(p.pairs, { Command: name + p.commandSuffix });

/** 每个期刊/会议只保留一个入口，按路径去重（/journals/automatica/、/conferences/xxx/）。 */
function uniqueEvents(links) {
  const seen = new Map();
  for (const l of links) {
    const key = new URL(l.href).pathname.replace(/scripts\/login\.pl$/, '');
    if (!seen.has(key)) seen.set(key, { ...l, key });
  }
  return [...seen.values()];
}

/**
 * @param {{id: string, label: string, start: string, permission?: string}} cfg
 *   id 同时是账号 id 和稿件键的前缀；permission：查询前确认能访问的网址（见 lib/hosts.js 的 PERMISSION）。
 */
function makePaperPlaza({ id, label, start: START, permission }) {
  return {
    id,
    label,
    credIds: [id],
    openUrl: START,

    async enabled(ctx) {
      return !!(await ctx.getCred(id));
    },

    async run(ctx) {
      const cred = await ctx.getCred(id);
      if (!cred) throw needCredential();
      if (permission && !(await chrome.permissions.contains({ origins: [permission] })))
        throw needCredential(B(`请允许访问 ${new URL(START).host}：在账号页重新保存一次账号`, `Allow access to ${new URL(START).host}: save the account again on the Accounts tab`));

      const start = await page(ctx, START);
      const form = start.hasPassword ? start : await page(ctx, start.action, command(start, 'Login'));
      if (!form.hasPassword) throw parseError(B(`没有找到 ${label} 登录表单`, `${label} sign-in form not found`));
      assertCredentialOrigin(id, form.action);

      const access = await page(
        ctx,
        form.action,
        formWith(form.pairs, { LoginId: cred.username, Password: cred.password, Command: 'Login' + form.commandSuffix }),
      );
      // 密码错误时返回标题为 "Error message" 的错误页（实测："The login information is incorrect"）
      if (access.hasPassword || access.loginError || /^error/i.test(access.title || '')) {
        const msg = access.loginError || B(`${label} 拒绝了账号或密码`, `${label} rejected the account or password`);
        if (access.hasPassword || /login|password|incorrect|invalid|PIN/i.test(access.loginError || '')) throw authRejected(msg);
        throw parseError(mapB(msg, (t, l) => (l === 'zh' ? `登录时出错：${t}` : `Sign-in error: ${t}`)));
      }
      ctx.log(B('登录成功', 'Signed in'));

      const events = uniqueEvents(access.enterLinks);
      if (!events.length) throw parseError(B('登录后没有找到期刊或会议入口', 'No journal or conference found after sign-in'));

      const items = [];
      // 每个入口要打开两个页面：最多查 MAX_EVENTS 个（历年投过很多届会议的作者会超过），超出时提示，不静默漏掉
      for (const ev of events.slice(0, MAX_EVENTS)) {
        const home = await page(ctx, ev.href);
        if (!home.commands.includes('AccessAuthorspace')) continue;
        const ws = await page(ctx, home.action, command(home, 'AccessAuthorspace'));
        if (ws.securityViolation) throw parseError(B('PaperPlaza 返回 Security violation（命令格式不对）', 'PaperPlaza returned a security violation (unexpected request format)'));
        if (!ws.rows) throw parseError(B('没有找到作者工作区表格', 'Author workspace table not found'));
        const venue = home.title.replace(/\s*Access Page\s*$/i, '').trim() || ev.key;
        const slug = ev.key.split('/').filter(Boolean).pop();
        for (const r of ws.rows) {
          items.push({
            key: `${id}:${slug}:${r.id}`,
            platform: id,
            venue,
            manuscriptId: r.id,
            title: r.title,
            status: r.status,
            submittedAt: parseDate(r.received),
            updatedAt: parseDate(r.latest),
            extra: { version: r.version, type: r.type, action: r.action },
            url: START,
          });
        }
        ctx.log(B(`${venue}：${ws.rows.length} 篇`, `${venue}: ${ws.rows.length} manuscripts`));
        await sleep(800);
      }
      const warnings = events.length > MAX_EVENTS ? [B(`期刊和会议入口太多，只查了前 ${MAX_EVENTS} 个（共 ${events.length} 个）`, `Too many journals and conferences; only the first ${MAX_EVENTS} of ${events.length} were checked`)] : [];
      return { items, warnings };
    },
  };
}

export default makePaperPlaza({ id: 'paperplaza', label: 'IFAC PaperPlaza', start: 'https://ifac-sms.org/conferences/scripts/start.pl' });
export const css = makePaperPlaza({ id: 'css', label: 'IEEE CSS PaperPlaza', start: 'https://css.paperplaza.net/conferences/scripts/start.pl', permission: PERMISSION.css });
export const ras = makePaperPlaza({ id: 'ras', label: 'IEEE RAS PaperCept', start: 'https://ras.papercept.net/conferences/scripts/start.pl', permission: PERMISSION.ras });
