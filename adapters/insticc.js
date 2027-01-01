import { jsonPage, textField } from './pages.js';
import { sessionAdapter } from './session.js';
import { INSTICC } from '../lib/hosts.js';
import { assertCredentialOrigin, formWith } from '../lib/http.js';
import { needHuman, parseError } from '../lib/errors.js';
import { B } from '../lib/i18n.js';

const home = INSTICC + '/Primoris/person/author/AuthorsHome.aspx';
const login = INSTICC + '/Primoris/Default.aspx/';
const invalid = () => parseError(B('未认出 INSTICC 登录状态', 'Unrecognised INSTICC session response'));
const expired = () => needHuman(B('请登录一次 INSTICC Primoris', 'Sign in to INSTICC Primoris once'));

export async function insticcSignedIn(request, username) {
  const r = await request(INSTICC + '/primoris/api/login', { redirect: 'error' });
  if (r.status === 401) return false;
  // 200 的正文是再次编码的 JSON 字符串。令牌、姓名等都不写入状态或日志。
  const user = jsonPage({ text: jsonPage(r, invalid) }, invalid);
  const email = textField(user?.Email);
  if (r.status !== 200 || !email || !Array.isArray(user.Roles)) throw invalid();
  return !username?.includes('@') || email.toLowerCase() === username.toLowerCase();
}

async function signIn(ctx) {
  const cred = await ctx.getCred('insticc');
  if (!cred) throw expired();
  const r = await ctx.request(login, { redirect: 'error' });
  const pairs = r.status === 200 && await ctx.extract('insticcForm', r.text, login);
  if (!pairs) throw parseError(B('未认出 INSTICC 登录表单', 'Unrecognised INSTICC sign-in form'));
  const prefix = 'ctl00$LoginArea$Login1$';
  const form = formWith(pairs, {
    [prefix + 'UserName']: cred.username, [prefix + 'Password']: cred.password,
    [prefix + 'ImageButton1.x']: 10, [prefix + 'ImageButton1.y']: 10,
  });
  // 唯一的回发是固定登录页。ReturnUrl 不生效，登录后单独读作者页。
  assertCredentialOrigin('insticc', login);
  await ctx.request(login, { redirect: 'manual', form });
  if (!await insticcSignedIn(ctx.request, cred.username)) throw expired();
}

export default sessionAdapter({
  id: 'insticc', credIds: ['insticc'], openUrl: home,
  async run(ctx) {
    if (!await insticcSignedIn(ctx.request)) await signIn(ctx);
    let r = await ctx.request(home, { redirect: 'manual' });
    // 登录后首访跳到 Default.aspx?c=1 和过期跳转都返回 0。会话仍有效才重取一次作者页。
    if (r.status === 0 && await insticcSignedIn(ctx.request)) r = await ctx.request(home, { redirect: 'manual' });
    if (r.status === 401 || r.status === 0) throw expired();
    const page = r.status === 200 && await ctx.extract('insticcPage', r.text, home);
    if (page?.login) throw expired();
    if (!page?.rows) {
      if (page?.outline) await ctx.setState({ failure: { at: Date.now(), outline: page.outline } });
      throw parseError(B('未认出 INSTICC 稿件列表，请在作者页点扩展图标反馈。', 'Could not read INSTICC submissions. Please report this from the author page.'));
    }
    if ((await ctx.getState()).failure) await ctx.setState({ failure: null });
    return { items: page.rows.map(row => ({
      platform: 'insticc', key: 'insticc:' + row.manuscriptId, ...row, url: home,
    })) };
  },
});
