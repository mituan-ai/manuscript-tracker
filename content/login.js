// 工作标签页按后台核定的站点和账号填表、上报页面和代发同源请求，ORCID 账号只在 orcid.org 填写。
// 普通标签页按设置暂存手动登录，ScholarOne 作者页另上报会话令牌。

(() => {
  // 安装或更新扩展时会补注入到已打开的标签页：已有一份还活着就不重复运行。
  // 扩展重新加载后旧的那份失效（chrome.runtime.id 变成 undefined），这时要让新的接手。
  const prev = window.__submissionTracker;
  if (typeof prev === 'function' && prev()) return;
  const alive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };
  const host = location.hostname;
  // 清单里按通配网址注入（*.manuscriptcentral.com、*.papercept.net 等），这里只认支持的站点
  // 和 lib/hosts.js 的 pxpSite 保持一致，见 test/ejp.test.mjs。
  const pageUrl = new URL(location.href);
  const emOrigin = 'https://www.editorialmanager.com';
  const emCode = (u) => u.origin === emOrigin && !u.username && !u.password &&
    /^\/([a-z0-9][\w-]{0,63})\//i.exec(u.pathname)?.[1].toLowerCase();
  const journal = emCode(pageUrl);
  const classicLogin = journal && /^\/[^/]+\/login\.asp$/i.test(pageUrl.pathname);
  function sameJournal() {
    try {
      return journal && emCode(new URL(location.href)) === journal && emCode(new URL(top.location.href)) === journal;
    } catch { return false; }
  }
  if (window.top !== window && !sameJournal()) return;
  // 统一登录的期刊和回跳地址由后台从消息来源再次核对。
  const emIdentityPage = pageUrl.origin === 'https://id.editorialmanager.com' &&
    pageUrl.searchParams.get('redirectUrl')?.startsWith(emOrigin + '/');
  // 与 lib/hosts.js 的 ejpConnectHost 保持一致。CONNECT 只在 eJP 工作标签页中按需注入。
  const isConnect = pageUrl.protocol === 'https:' && !pageUrl.port && !pageUrl.username && !pageUrl.password &&
    /^(?!(?:wiley|ieee-rex)\.)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.scienceconnect\.io$/.test(host) && /^\/login(?:\/|$)/.test(pageUrl.pathname);
  const isEjp = pageUrl.protocol === 'https:' && !pageUrl.port && !pageUrl.username && !pageUrl.password &&
    /^www\.pnascentral\.org$|^(?!www\.)(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2,}[a-z]{2,63}$/.test(host) &&
    (/^[a-z0-9-]+\.peerx-press\.org$/.test(host) || location.pathname === '/cgi-bin/main.plex');
  const platform =
    /^mc\d*\.manuscriptcentral\.com$/.test(host) ? 'scholarone'
    : host === 'www.ieee.org' || host === 'services10.ieee.org' ? 'ieee'
    : host === 'ieee.submission.researchexchange.com' ? 'rex'
    : host === 'ifac-sms.org' || host === 'ifac.papercept.net' ? 'paperplaza'
    : host === 'css.paperplaza.net' ? 'css'
    : host === 'ras.papercept.net' ? 'ras'
    : host === 'cms.amss.ac.cn' ? 'tcct'
    : host === 'wiley.scienceconnect.io' ? 'wiley'
    : isConnect ? 'connect'
    : /^https:\/\/oauth\.spie\.org\/Account\/Login(?:Options|WithPassword)?\/?(?:[?#]|$)/.test(pageUrl.href) ? 'spie'
    : pageUrl.origin === 'https://openreview.net' && /^\/login\/?$/.test(pageUrl.pathname) ? 'openreview'
    : host === 'accounts.taylorfrancis.com' && location.pathname === '/identity/' ? 'tandf'
    : /^https?:\/\/[a-z0-9.-]+\/[Jj]ournalx_[\w-]+\/(?:authorLogOn|Login|author\/Author)\.action(?:[;?#]|$)/.test(pageUrl.href) ? 'journalx'
    : journal || emIdentityPage ? 'em'
    : pageUrl.origin === 'https://id.editorialmanager.com' && pageUrl.pathname === '/' ? 'emsubmit'
    : location.origin === 'https://login.acs.org' && /^\/u\/login\/?$/.test(location.pathname) ? 'acs'
    : pageUrl.origin === 'https://www.frontiersin.org' && /^\/people\/login\/?$/.test(pageUrl.pathname) ? 'frontiers'
    : pageUrl.origin === 'https://www.ssph-journal.org' && /^\/people\/login\/?$/.test(pageUrl.pathname) ? 'ssph'
    : /^https:\/\/www\.editorialsystem\.com\/[a-z0-9][\w-]{0,63}\//.test(pageUrl.href) ? 'editorialsystem'
    : pageUrl.origin === 'https://peerj.com' ? 'peerj'
    : pageUrl.origin === 'https://auth.amegroups.cn' && /^\/sign-in\/?$/.test(pageUrl.pathname) ? 'ame'
    : pageUrl.origin === 'https://easychair.org' ? 'easychair'
    : /^https:\/\/www\.dovepress\.com\//.test(pageUrl.href) ? 'dove'
    : /^https:\/\/(?:www\.)?indersciencesubmissions\.com\//.test(pageUrl.href) ? 'inderscience'
    : pageUrl.origin === 'https://cts.sciencemag.org' && /^\/scc\/?$/.test(pageUrl.pathname) ? 'science'
    : pageUrl.origin === 'https://ijs.tspsubmission.com' && pageUrl.pathname === '/page/index.html' && window === window.top ? 'ijs'
    : /^https:\/\/[a-z0-9-]+\.manuscriptmanager\.net\/sLib\/v\d+\/login\.php(?:[?#]|$)/.test(pageUrl.href) ? 'manuscriptmanager'
    : /^https:\/\/app\.scholasticahq\.com\/login\/?(?:[?#]|$)/.test(pageUrl.href) ? 'scholastica'
    : /^https:\/\/www\.insticc\.org\/Primoris\/Default\.aspx\/?(?:[?#]|$)/i.test(pageUrl.href) && window === window.top ? 'insticc'
    : /^https:\/\/www\.researchsquare\.com\/login\/?(?:[?#]|$)/.test(pageUrl.href) ? 'researchsquare'
    : pageUrl.origin === 'https://submit.imrpress.com' ? 'imrpress'
    : pageUrl.origin === 'https://prism.optica.org' ? 'optica'
    : pageUrl.origin === 'https://nestor.aanda.org' ? 'nestor'
    : host === 'auth.mdpi.com' ? 'mdpi'
    : isEjp ? 'aip'
    : /^idp(-personal-authenticator)?\.springernature\.com$/.test(host) ? 'snapp'
    : host === 'orcid.org' ? 'orcid'
    : null;
  if (!platform) return;
  window.__submissionTracker = alive;
  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);
  const $ = (sel) => document.querySelector(sel);
  const textOf = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  let role = 'normal';
  let capture = false;

  // ───────── 后台询问页面状态、代发同源请求 ─────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === 'tracker:captureSetting') capture = msg.enabled;
    if (msg?.type === 'tracker:s1Author' && sender.id === chrome.runtime.id && platform === 'scholarone') {
      // 同刊必须能证明当前作者会话。旧版只回答角色，不能用它确认账号。
      const author = role === 'normal' && s1Info().authorCenter === true;
      const sessions = new Set(s1Pairs().filter(([name]) => name === 'XIK_CUR_USER_ID').map(([, v]) => v.trim()));
      sendResponse(author && msg.matchSession ? { session: sessions.size === 1 ? [...sessions][0] : null } : author);
      return false;
    }
    // 工作标签页：交回当前页面（SIAM 读稿件时，标签页逐页打开，见 lib/worker.js 的 readViaTab）
    if (msg?.type === 'tracker:html' && sender.id === chrome.runtime.id && role === 'worker') {
      sendResponse({ url: location.href, html: document.documentElement.outerHTML });
      return false;
    }
    if (msg?.type !== 'tracker:fetch' || sender.id !== chrome.runtime.id || role !== 'worker') return false;
    const url = new URL(msg.url, location.href);
    if (url.origin !== location.origin) {
      sendResponse({ ok: false, error: '只代发同源请求' });
      return false;
    }
    const headers = { ...(msg.headers || {}) };
    if (msg.body) headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    fetch(url.href, { method: msg.method || 'GET', body: msg.body, headers, credentials: 'include', cache: 'no-store' })
      .then(async (r) => sendResponse({ ok: true, res: { url: r.url, status: r.status, ok: r.ok, contentType: r.headers.get('content-type') || '', text: await r.text() } }))
      .catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  });

  // ───────── 工具 ─────────
  function setValue(el, value) {
    el.focus();
    // React 受控输入框要通过原生 setter 触发状态更新。
    if (FORMS[platform]?.reactInput) Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function s1Info() {
    if ($('input[name=USERID]') && $('input[type=password]')) return { kind: 'login' };
    const other = { kind: 'other' };
    if ($('#reviewerDashboardQueue')) return other;
    const roleOf = page => /'XIK_CUR_ROLE_ID'\s*,\s*'([^']+)'/.exec(
      $('a[href*="XIK_CUR_ROLE_ID"][href*="' + page + '"]')?.getAttribute('href'))?.[1];
    const roleId = roleOf('AUTHOR_VIEW_MANUSCRIPTS');
    const reviewerRoleId = roleOf('REVIEWER_VIEW_MANUSCRIPTS');
    const values = selector => [...document.querySelectorAll(selector)].map(el => el.value.trim()).filter(Boolean);
    const pages = values('input[name=CURRENT_PAGE], input[name=PAGE_NAME]');
    const pageName = [...document.querySelectorAll('script')].map(el =>
      /\bvar\s+(?:AKA_)?PAGE_NAME\s*=\s*['"]([^'"]+)['"]/.exec(el.textContent)?.[1]).find(Boolean);
    if (pageName) pages.push(pageName);
    const roles = values('input[name=XIK_CUR_ROLE_ID]');
    const dashboard = !!$('#authorDashboardQueue');
    // HOME 使用独立的菜单角色。只有明确的作者页才允许开着标签查询。
    const home = !dashboard && pages.length > 0 && pages.every(page => page === 'HOME');
    if (!home && pages.some(page => page !== 'AUTHOR_VIEW_MANUSCRIPTS')) return other;
    if ((roleId && roleId === reviewerRoleId) || roles.some(id => id === reviewerRoleId || (!home && id !== roleId))) return other;
    if (!dashboard && !roleId) return other;
    return { kind: dashboard ? 'dashboard' : 'menu', roleId, reviewerRoleId, pageName,
      authorCenter: dashboard || (!home && pages.length > 0) };
  }

  // 角色和页名只供后台复核。会话字段与适配器的 sessionPairs 一致。
  function s1Pairs() {
    const names = ['PAGE_TOKEN', 'XIK_CUR_USER_ID', 'XIK_CNFID', 'CURRENT_PAGE', 'PAGE_LOADED_FLAG', 'NATURAL_TIMEOUT',
      'XIK_CUR_ROLE_ID', 'PAGE_NAME'];
    return [...(document.forms[0]?.elements || [])].filter(el =>
      el.tagName === 'INPUT' && el.type !== 'password' && names.includes(el.name)).map(el => [el.name, el.value]);
  }

  // 仅传当前作者队列和访问者元数据给本地解析器。排除编辑表单、密码和其他脚本。
  function authorSnapshot() {
    const table = $('#authorDashboardQueue');
    const nav = $('#navigationDIV');
    if ((!table && !nav) || $('input[type=password], #reviewerDashboardQueue')) return;
    const fields = [...document.querySelectorAll('input')].filter(el =>
      ['XIK_CUR_USER_ID', 'XIK_CUR_ROLE_ID', 'PAGE_NAME', 'CURRENT_PAGE', 'MS_LIST_TO_DISPLAY'].includes(el.name));
    const role = [...document.querySelectorAll('a[href*="XIK_CUR_ROLE_ID"]')].filter(el => /AUTHOR_VIEW_MANUSCRIPTS/.test(el.getAttribute('href')));
    const meta = [...document.querySelectorAll('script')].map(el =>
      /\binitializePendoMetadata\s*\(\s*\{\s*visitor\s*:\s*\{[^{}]{1,2000}\}/.exec(el.textContent)?.[0]).find(Boolean);
    const html = elements => elements.filter(Boolean).map(el => el.outerHTML).join('');
    const declared = s1Info().pageName === 'AUTHOR_VIEW_MANUSCRIPTS'
      ? '<input name="PAGE_NAME" value="AUTHOR_VIEW_MANUSCRIPTS">' : '';
    return '<html><body><form>' + declared + html(fields) + '</form>' + html([...role, $('a.brand'), nav, table]) +
      (meta && !meta.includes('<') ? '<script>' + meta + '</script>' : '') + '</body></html>';
  }

  // ───────── 工作标签页：自动登录 ─────────
  async function workerScholarOne(info) {
    const s1 = s1Info();
    if (s1.kind === 'menu' || s1.kind === 'dashboard') {
      await send({ type: 'tracker:page', page: { kind: s1.kind, url: location.href, html: document.documentElement.outerHTML } });
      return;
    }
    await send({ type: 'tracker:page', page: { kind: s1.kind, url: location.href } });
    if (s1.kind !== 'login' || !info.username) return;
    const err = textOf($('#notificationDiv .alert-error, #notificationDiv .alert-danger'));
    await wait(400);
    const ok = await send({ type: 'tracker:attempt', error: err || undefined });
    if (!ok?.ok) return;
    setValue($('input[name=USERID]'), info.username);
    setValue($('input[name=PASSWORD]'), info.password);
    $('#logInButton')?.click();
  }

  // ieee.org 的登录表单（两种布局），自动填和记账号共用
  const IEEE_USER = 'input[name="pf.username"], #username';
  const IEEE_PASS = 'input[name="pf.pass"], #password';

  async function workerIeee(info) {
    // 只借会话时不点击、不填表。统一登录也会途经 ieee.org，看到表单才算需要账号。
    if (!info.username) {
      const report = (kind) => send({ type: 'tracker:page', page: { kind, url: location.href } });
      const challenge = 'input[name*=captcha i], iframe[src*=captcha i], #captcha-container, #challenge-form, .cf-turnstile, input[autocomplete=one-time-code]';
      for (let i = 0; i < 60 && alive(); i++) {
        // 注册页和登录表单常带 reCAPTCHA：先认登录页，没登录就不留标签页
        if ($('a.ca-signin-link') || (shown($(IEEE_USER)) && shown($(IEEE_PASS)))) return report('login');
        if ([...document.querySelectorAll(challenge)].some(shown)) return report('verification');
        if (platform === 'rex') return report('other');
        await wait(1000); // 等稍后才显示的表单
      }
      return;
    }
    await send({ type: 'tracker:page', page: { kind: 'other', url: location.href } });
    // ieee.org 的注册页：先切到登录
    const signinLink = $('a.ca-signin-link');
    if (signinLink && !sessionStorage.getItem('tracker-signin-clicked')) {
      sessionStorage.setItem('tracker-signin-clicked', '1');
      signinLink.click();
      return;
    }
    const user = $(IEEE_USER);
    const pass = $(IEEE_PASS);
    if (!user || !pass) return;
    const errEl = [...document.querySelectorAll('.error, .alert, [class*=error], [id*=error]')].find((e) => e.offsetParent && /incorrect|invalid|failed|not recogni|locked/i.test(textOf(e)));
    const ok = await send({ type: 'tracker:attempt', error: errEl ? textOf(errEl).slice(0, 160) : undefined });
    if (!ok?.ok) return;
    setValue(user, info.username);
    setValue(pass, info.password);
    for (const cb of document.querySelectorAll('input[type=checkbox]')) {
      const label = textOf(cb.closest('label') || cb.parentElement) + cb.name + cb.id;
      if (/remember|keep me|stay signed/i.test(label) && !cb.checked) cb.click();
    }
    setTimeout(() => {
      const btn = $('#modalWindowRegisterSignInBtn, #sign_in_submit [type=submit], form [type=submit]');
      if (btn) btn.click();
      else (user.form || $('form'))?.submit();
    }, 400);
  }

  // ───────── 登录表单 ─────────
  // 工作标签页里自动填，你自己的标签页里记下你填的。Wiley、Springer Nature 是两步：先填邮箱点「继续」，再出现密码框
  // （Wiley 是单页应用，同一页面里变；Springer Nature 跳到下一页）。spa：表单可能稍后才出现，要轮询。
  // orcid：登录页上「用 ORCID 登录」的入口（2026-12 实测；SIAM 的在期刊登录页上）。ORCID 自己的登录页（orcid.org）也是单页应用。
  const connectForm = { user: '#email-input, input[name=email]', pass: 'input[type=password]', submit: '#sign-in-btn, button[type=submit]', spa: true };
  const FORMS = {
    // EM Identity 的入口由后台核对 provider、期刊和回跳地址。兼容同页和分步登录。
    emsubmit: {
      reactInput: true, once: true, verify: verification, twoStep: true, valid: emSignInForm, errorMessage: 'Sign-in failed',
      user: '#bdd-email, #username, input[name=username], input[type=email], input[autocomplete=username]',
      pass: 'input[type=password]:not([autocomplete=new-password])',
      submit: '#bdd-elsPrimaryBtn, button[type=submit], input[type=submit]', spa: true,
    },
    acs: { worker: workerAcs, user: '#username', pass: '#password', submit: 'button[type=submit][name=action]:not([aria-hidden=true])' },
    spie: {
      user: '#LoginForm #Username', pass: '#LoginForm #Password[type=password]', submit: '#LoginForm #continue-button',
      formSelector: '#LoginForm', worker: workerSpie, valid: () => spieForm() === 'LoginOptions' && $('#passwordOption').checked,
    },
    openreview: {
      reactInput: true, once: true, verify: verification, requirePassword: true, loginPath: /^\/login\/?$/,
      user: '#email-input', pass: '#password-input', submit: 'button.btn-login', spa: true,
    },
    science: {
      user: 'input[name=email]', pass: 'input[name=password]', submit: 'button, input[type=submit], [role=button]',
      spa: true, once: true, requirePassword: true, formWaitMs: 15000, valid: scienceForm, submitButton: scienceButton,
      rejectedEvent: 'tracker:science-rejected', guardHash: /^#\/login\/?(?:\?|$)/,
      verify: () => verification() || [...document.querySelectorAll('iframe[src*=captcha i], input[name*=captcha i], img[src*=captcha i], .g-recaptcha, .h-captcha')].some(shown),
    },
    frontiers: {
      user: 'input[name=emailAddress]', pass: 'input[name=password]', submit: '#button-login',
      spa: true, once: true, reactInput: true, requirePassword: true, guardPath: /^\/people\/login\/?$/,
      valid: frontiersForm, beforeSubmit: rememberMe, rejectedEvent: 'tracker:frontiers-rejected',
      verify: () => verification() || [...document.querySelectorAll('iframe[src*=captcha i], input[name*=captcha i], .g-recaptcha, .h-captcha')].some(shown),
      orcid: 'button, a, [role=button]', orcidText: /^(?:Continue with )?ORCID$/i,
    },
    easychair: {
      user: 'input[name=email]', pass: 'input[name=password]', submit: 'input[type=submit]',
      guardPath: /^\/account\/signin\/?$/, valid: easychairForm, beforeLogin: beforeEasychairLogin,
      verify: () => verification() || !!$('.g-recaptcha, .h-captcha, iframe[src*=captcha i], input[name*=captcha i]:not([type=hidden])'),
    },
    editorialsystem: {
      user: '#loginForm input[name=email]', pass: '#loginForm input[name=password][type=password]',
      submit: 'a[onclick*="loginForm"], #loginForm input[type=image], #loginForm [type=submit]', formSelector: '#loginForm',
      valid: esForm, classify: esPage, worker: workerLoginForm,
    },
    peerj: {
      user: '#pw-login input[name="_username"]', pass: '#pw-login input[type=password][name="_password"]',
      submit: '#pw-login button[type=submit][name="_submit"]', formSelector: 'form#pw-login',
      valid: () => /^\/login\/?$/.test(location.pathname) && !!$('form#pw-login[method=post][action="/login_check"] input[name="_csrf_token"]')?.value,
    },
    ame: {
      user: 'form input.account[type=text]', pass: 'form input.password[type=password]', submit: 'form .row.btn_login > div.btn_login',
      spa: true, once: true, reactInput: true, requirePassword: true, formWaitMs: 15000, verify: formChallenge,
      valid() {
        // 由本站 React 按钮提交到 ssoLogin。后台已核对 service 所属期刊。
        const form = $(this.pass)?.form;
        return location.href === pageUrl.href && !!form && form === $(this.user)?.form && form.contains($(this.submit)) &&
          form.action.startsWith(pageUrl.origin + '/');
      },
    },
    ijs: {
      user: 'form.card-form #email[type=email]', pass: 'form.card-form #password[type=password]',
      submit: 'form.card-form button.sign-in-btn[type=submit]', formSelector: 'form.card-form',
      spa: true, once: true, requirePassword: true, formWaitMs: 15000, guardHash: /^#\/c\/login\/?(?:\?|$)/,
      valid() {
        const form = $(this.user)?.form;
        return this.guardHash.test(location.hash) && !!form && $(this.pass)?.form === form && $(this.submit)?.form === form;
      },
    },
    manuscriptmanager: {
      user: '#sign-in-form #account-email[name=email]', pass: '#sign-in-form #password[name=password][type=password]',
      submit: '#sign-in-form #sign-in-submit-button', formSelector: 'form#sign-in-form[data-route="/login/auth"]', spa: true,
    },
    insticc: {
      user: '#aspnetForm #ctl00_LoginArea_Login1_UserName', pass: '#aspnetForm #ctl00_LoginArea_Login1_Password[type=password]',
      submit: '#aspnetForm #ctl00_LoginArea_Login1_ImageButton1[type=image]', formSelector: 'form#aspnetForm',
    },
    researchsquare: {
      user: 'form input[type=email], form input[name=email]', pass: 'form input[type=password]',
      submit: 'button[type=submit], input[type=submit], button:not([type])', formSelector: 'form:has(input[type=password])',
      spa: true, once: true, reactInput: true, requirePassword: true, guardPath: /^\/login\/?$/,
      verify: formChallenge, formWaitMs: 15000, errorMessage: 'Research Square sign-in failed',
      submitButton() {
        const form = $(this.pass)?.form;
        return form && [...form.querySelectorAll(this.submit)].find(el => shown(el) && /^(?:log in|login|sign in)$/i.test(textOf(el) || el.value));
      },
      beforeSubmit() {
        // Next.js 应由页面脚本处理登录。若脚本未就绪，不允许浏览器把密码放进 GET 网址。
        const form = $(this.pass).form;
        if (form.method !== 'post') form.addEventListener('submit', e => e.preventDefault(), { once: true });
      },
      valid() {
        const form = shown($(this.pass))?.form, button = this.submitButton();
        return this.guardPath.test(location.pathname) && !!form && shown($(this.user))?.form === form &&
          !!button && button.form === form && !button.hasAttribute('formaction') && !button.hasAttribute('formmethod') &&
          form.action.startsWith(pageUrl.origin + '/') &&
          form.querySelectorAll('input[type=password]').length === 1 && !form.querySelector('[autocomplete=new-password]');
      },
    },
    imrpress: {
      user: 'form.el-form input[placeholder=Email]', pass: 'form.el-form input[placeholder=Password]',
      submit: 'form.el-form button.el-button--primary', formSelector: 'form.el-form', spa: true,
      valid: () => /^\/login\/?$/.test(location.pathname),
    },
    scholastica: {
      user: '#scholastica-login-form #username[name=user_email]', pass: '#scholastica-login-form #password[name=user_password][type=password]',
      submit: '#scholastica-login-form #login[type=submit]', formSelector: 'form#scholastica-login-form', spa: true,
    },
    optica: {
      user: '#tabs-1 form input[name=UserName]', pass: '#tabs-1 form input[name=Password][type=password]',
      submit: '#tabs-1 form input[name=Command][value=Login]', formSelector: '#tabs-1 form',
      valid: () => /^\/Account\/Login\/?$/i.test(location.pathname) && !!$('#tabs-1 form input[name=__RequestVerificationToken]'),
    },
    journalx: {
      user: '#user_name', pass: '#password[type=password]', submit: 'input[onclick="login()"]', formSelector: '#login_form',
      requirePassword: true, valid: journalXForm, guardPath: /^\/[Jj]ournalx_[\w-]+\/authorLogOn\.action$/,
    },
    dove: {
      user: 'form[name=login] input[name=email]', pass: 'form[name=login] input[name=password][type=password]',
      submit: 'form[name=login] input[type=submit][name=submit][value=Login]', formSelector: 'form[name=login]',
      valid: doveForm, classify: dovePage, worker: workerLoginForm,
    },
    inderscience: {
      user: 'input[name=txtUsername]', pass: 'input[type=password][name=txtPassword]',
      submit: 'input[type=submit][name=cmdSubmit][value="Log in"]', formSelector: 'form:has(input[name=txtPassword])',
      requirePassword: true, valid: inderscienceForm, classify: indersciencePage,
    },
    nestor: {
      orcidPath: '/redirect/orcid/auth', beforeLogin: beforeNestorLogin,
      user: '#inputEmail', pass: '#inputPassword', submit: 'button[type=submit], input[type=submit]',
      orcid: 'a[href="/redirect/orcid/auth"], a[href="https://nestor.aanda.org/redirect/orcid/auth"]',
    },
    tandf: { user: '#inputEmail', pass: '#inputPassword', submit: '#loginBtn', spa: true, orcid: '#orcidBtn' },
    wiley: { ...connectForm, twoStep: true, orcid: 'button[aria-label="ORCID button"]' },
    connect: { ...connectForm, guardPath: /^\/login\/?$/ },
    mdpi: { user: 'input[name=_username]', pass: 'input[name=_password]', submit: 'input[type=submit], button[type=submit]', orcid: 'a[href^="https://orcid.org/oauth/authorize"]' },
    aip: { signedIn: 'a[href*="form_type=logout"], #author-contents, table.dump_ms_details', user: '#login', pass: '#password', submit: '#submit_login', orcid: 'a[href*="site_nm=orcid"]' },
    snapp: { twoStep: true, user: '#login-email, input[type=email]', pass: 'input[type=password]', submit: 'button[type=submit], input[type=submit]', orcid: '#login-via-orcid-url' },
    orcid: { user: '#username-input', pass: '#password', submit: '#signin-button', spa: true },
  };
  FORMS.ssph = { ...FORMS.frontiers, orcid: null };
  if (platform === 'em') FORMS.em = emIdentityPage
    ? { ...FORMS.emsubmit, verify: emChallenge }
    : { user: '#username', pass: '#passwordTextbox[type=password]', submit: '[name=authorLogin], #authorLogin',
      spa: true, once: true, requirePassword: true, valid: classicForm, verify: emChallenge, errorMessage: 'Sign-in failed' };

  const shown = (el) => (el && (el.offsetParent || el.getClientRects().length) ? el : null);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function verification() {
    return /^Just a moment/i.test(document.title) ||
      [...document.querySelectorAll('input[autocomplete=one-time-code], input[id*="code" i], input[name*="code" i], input[maxlength="6"], input[inputmode=numeric], input[id*="otp" i], input[name*="otp" i], .cf-turnstile, #challenge-form, iframe[src*="challenges.cloudflare.com"]')].some(shown);
  }
  function easychairForm() {
    const f = FORMS.easychair;
    const form = $(f.pass)?.form;
    const button = form?.querySelector(f.submit);
    if (!f.guardPath.test(location.pathname) || !button || $(f.user)?.form !== form || f.verify()) return false;
    const action = button.hasAttribute('formaction') ? button.formAction : form.action;
    return URL.canParse(action) && new URL(action).origin === pageUrl.origin && (button.getAttribute('formmethod') || form.method).toLowerCase() === 'post';
  }

  function beforeEasychairLogin(info, report) {
    const f = FORMS.easychair;
    if (easychairChallenge) report('verification');
    else if (signedIn) report('signed-in');
    else if (loginError) report('rejected');
    else if (!f.guardPath.test(location.pathname)) report('other');
    else if (!info.username) report('login');
    else if (!easychairForm()) report('missing-form');
    else return true;
    return false;
  }

  function formChallenge() {
    return verification() || !!$('.g-recaptcha, .h-captcha, iframe[src*=captcha i], input[name*=captcha i]');
  }

  function esForm() {
    const f = FORMS.editorialsystem;
    const form = $('form#loginForm');
    return !!form && location.href === pageUrl.href && /^\/[^/]+\/$/.test(location.pathname) &&
      form.method === 'post' && form.action === pageUrl.origin + pageUrl.pathname &&
      shown($(f.user))?.form === form && shown($(f.pass))?.form === form && !formChallenge();
  }

  function esPage() {
    if (formChallenge()) return 'verification';
    const logout = '/' + pageUrl.pathname.split('/')[1] + '/logout/';
    if ($('a[href="' + logout + '"], a[href="' + pageUrl.origin + logout + '"]')) return 'signed-in';
    const visible = (document.body?.innerText || '').replace(/\s+/g, ' ');
    if (/(?:incorrect|invalid|wrong|unknown|bad).{0,40}(?:e-?mail|password|login|credentials)|(?:e-?mail|password|login|credentials).{0,50}(?:incorrect|invalid|wrong|failed|not (?:match|correct|found|valid))|authentication failed/i.test(visible)) return 'rejected';
    return esForm() ? 'login' : 'missing-form';
  }

  // 两站均提交原表单，每次写入前重验。Dove 的 login_required.php 只允许手动输入，
  // 收到后台角色后重新判断。Editorial System 的登录按钮在表单外，不能让它改写目标地址。
  async function workerLoginForm(info, f, report) {
    const dove = platform === 'dove';
    const kind = dove ? f.classify() : pageKind;
    await report(kind);
    if (kind !== 'login' || !info.username || !(await send({ type: 'tracker:attempt' }))?.ok) return;
    if (!f.valid()) return report(f.classify());
    setValue($(f.user), info.username);
    if (!f.valid()) return report(f.classify());
    setValue($(f.pass), info.password);
    if (!f.valid()) return report(f.classify());
    if (dove) $(f.formSelector).requestSubmit($(f.submit));
    else $('form#loginForm').requestSubmit();
  }

  // 两个明文框和按钮都在表单外。只点本站按钮，由页面脚本生成 j_username 和 j_password。
  function journalXForm() {
    const f = FORMS.journalx;
    const form = $('form#login_form[method=post i]');
    return !!(form && location.href === pageUrl.href && /\/(authorLogOn|Login)\.action(?:;|$)/.test(location.pathname) &&
      new URL(form.getAttribute('action'), document.baseURI || location.href).href === new URL('j_acegi_security_check', pageUrl).href &&
      form.querySelector('[name=j_username]') && form.querySelector('[name=j_password]') &&
      $('#role_id')?.value === 'author' && $(f.user) && $(f.pass) && $(f.submit));
  }

  // 第一步看按钮的 formaction。第二步选中密码后，网站会把表单 action 从 LoginOptions 改成 LoginWithPassword。
  function spieForm() {
    const f = FORMS.spie;
    const form = $(f.formSelector), button = $(f.submit);
    if (!form || form.method !== 'post' || button?.form !== form || button.hasAttribute('formmethod') ||
        $(f.user)?.form !== form || formChallenge()) return;
    const action = button.hasAttribute('formaction') ? button.formAction : form.action;
    const stage = form.querySelector('#LoginStage')?.value;
    const password = $('#passwordOption[name=SelectedLoginMethod][value=password]');
    const endpoint = stage === 'LoginOptions' && password?.checked ? 'LoginWithPassword' : 'LoginOptions';
    if (action.split('?')[0] !== 'https://oauth.spie.org/Account/' + endpoint) return;
    if (stage === 'UsernameEntry' && shown($(f.user)) && !$(f.pass)) return stage;
    if (stage === 'LoginOptions' && $(f.pass)?.form === form && password?.form === form) return stage;
  }

  async function workerSpie(info, f) {
    const report = (kind) => send({ type: 'tracker:page', page: { kind } });
    if (formChallenge()) return report('verification');
    await report('login');
    if (!info.username) return;
    if (loginError) return send({ type: 'tracker:attempt', error: 'SPIE sign-in failed' });
    const stage = spieForm();
    const second = stage === 'LoginOptions';
    if (!stage || (second && $(f.user).value.toLowerCase() !== info.username.toLowerCase())) return report('missing-form');
    if (!(await send({ type: 'tracker:attempt' }))?.ok || spieForm() !== stage) return;
    if (second) {
      // 默认选中 Email a code。确认切换成功才填密码，也不让扩展触发发码。
      $('#passwordOption').click();
      await wait(400);
      if (!f.valid() || !shown($(f.pass))) return report('missing-form');
      setValue($(f.pass), info.password);
    } else setValue($(f.user), info.username);
    if (second ? f.valid() : spieForm() === stage) $(f.submit).click();
  }

  function doveForm() {
    const f = FORMS.dove;
    const form = $(f.formSelector);
    const button = $(f.submit);
    const action = 'https://www.dovepress.com/login.php';
    if (location.href !== action && !(role === 'normal' && location.href === pageUrl.origin + '/login_required.php')) return false;
    return !!form && form.action === action && form.method === 'post' &&
      button?.form === form && !button.hasAttribute('formaction') && !button.hasAttribute('formmethod') &&
      form.elements.namedItem('pa')?.value === 'login' && form.querySelectorAll('[name=pa]').length === 1 &&
      shown($(f.user))?.form === form && shown($(f.pass))?.form === form && !formChallenge();
  }

  function dovePage() {
    if (formChallenge()) return 'verification';
    if (!$('form[name=login]') && $('a[href="logout.php"], a[href="/logout.php"], a[href="https://www.dovepress.com/logout.php"]')) return 'signed-in';
    const visible = (document.body?.innerText || '').replace(/\s+/g, ' ');
    if (/(?:incorrect|invalid|wrong|unknown|unrecognised).{0,40}(?:user ?name|e-?mail|password|login|credentials)|(?:user ?name|e-?mail|password|login|credentials).{0,60}(?:incorrect|invalid|wrong|failed|not (?:match|correct|recognised|recognized|found|valid))|authentication failed/i.test(visible)) return 'rejected';
    return doveForm() ? 'login' : 'missing-form';
  }

  function inderscienceForm() {
    const f = FORMS.inderscience;
    const pass = shown($(f.pass));
    const form = pass?.form;
    const submit = form?.querySelector(f.submit);
    if (!submit || submit.form !== form || !shown($(f.user)) || $(f.user).form !== form) return false;
    if ((submit.hasAttribute('formmethod') ? submit.formMethod : form.method) !== 'post') return false;
    const action = submit.hasAttribute('formaction') ? submit.formAction : form.action;
    return URL.canParse(action) && new URL(action).origin === pageUrl.origin;
  }

  function indersciencePage() {
    if ($('iframe[src*="_Incapsula_Resource"], iframe[src*="captcha" i], .g-recaptcha, .h-captcha') ||
        /incapsula incident id|request unsuccessful.*incapsula|access denied.*imperva|powered by imperva/i.test(textOf(document.body))) return 'verification';
    // 已登录时页脚仍有隐藏的客服登录框。
    if ($('a[href*="session/index.php?action=logout"]') && /\bLogged in as\b/i.test(textOf($('.login')))) return 'signed-in';
    const visible = (document.body?.innerText || '').replace(/\s+/g, ' ');
    if (/(?:invalid|incorrect|wrong|unrecognised|unknown).{0,40}(?:user ?name|password|login|credentials)|(?:user ?name|password|login|log in|credentials).{0,60}(?:incorrect|invalid|wrong|failed|not (?:match|correct|recogni[sz]ed|valid|found))/i.test(visible)) return 'rejected';
    return inderscienceForm() ? 'login' : 'missing-form';
  }

  function scienceButton() {
    return [...document.querySelectorAll(FORMS.science.submit)].find((el) => shown(el) && /^sign in$/i.test(textOf(el) || el.value));
  }
  function scienceForm() {
    const f = FORMS.science;
    const button = scienceButton();
    if (!f.guardHash.test(location.hash) || !button || !shown($(f.user)) || !shown($(f.pass))) return false;
    const action = button.hasAttribute('formaction') ? button.formAction : button.form?.action;
    return !action || (URL.canParse(action) && new URL(action).origin === pageUrl.origin);
  }
  function frontiersForm() {
    const f = FORMS[platform];
    const submit = $(f.submit);
    if (!f.guardPath.test(location.pathname) || !submit || !$(f.user) || !$(f.pass)) return false;
    const action = submit.hasAttribute('formaction') ? submit.formAction : submit.form?.action;
    return !action || (URL.canParse(action) && new URL(action).origin === pageUrl.origin);
  }
  function rememberMe() {
    const box = [...document.querySelectorAll('input[type=checkbox]')].find((el) =>
      /remember/i.test([el.name, el.id, el.getAttribute('aria-label'), ...Array.from(el.labels || [], textOf), textOf(el.nextElementSibling)].join(' ')));
    if (box && !box.checked) box.click();
  }
  function matchesOrcid(f, el) {
    return !f.orcidText || f.orcidText.test(textOf(el)) || f.orcidText.test(el.getAttribute('aria-label') || '');
  }
  function emMode() {
    const fields = document.querySelectorAll('input#hdnUseIdentityLogin');
    const value = fields.length === 1 && fields[0].value.toLowerCase();
    return value === 'true' ? true : value === 'false' ? false : null;
  }
  function localDetails() {
    return $('#passwordTextbox')?.closest('details#traditionalLoginCollapsible');
  }
  function classicForm(clicked) {
    const f = FORMS.em;
    const form = $(f.pass)?.form;
    const identity = emMode();
    if (!classicLogin || !sameJournal() || location.href !== pageUrl.href || identity == null || !form || $(f.user)?.form !== form) return false;
    // 手动登录校验实际按钮，自动填表仍只用作者入口。
    const button = clicked || form.querySelector(f.submit);
    const selected = form.querySelector('[name=loginJournalCode]')?.value;
    if (button?.form !== form || (selected && selected.toLowerCase() !== journal)) return false;
    if (identity) {
      const details = localDetails();
      if (!details?.contains($(f.user)) || !details.contains(button) || !button.matches(f.submit) ||
        form.getAttribute('method')?.toLowerCase() !== 'post' || !details.querySelector(':scope > summary')) return false;
    }
    const action = button.hasAttribute('formaction') ? button.formAction : form.action;
    return URL.canParse(action) && emCode(new URL(action)) === journal;
  }
  function emChallenge() {
    return verification() || [...document.querySelectorAll(
      'input[name*=captcha i], input[id*=captcha i], img[src*=captcha i], iframe[src*=captcha i], .g-recaptcha, .h-captcha, input[autocomplete=new-password], input[type=checkbox][required], [id*=consent i]:not(div#onetrust-consent-sdk), [name*=agree i]'
    )].some(shown) || /verify (?:that )?you are human|complete your (?:profile|registration)|accept the terms|人机验证|请完善资料/i.test(document.body?.innerText || '');
  }
  function emMenu() {
    if (!sameJournal()) return;
    const headings = [document.title, ...[...document.querySelectorAll('h1,h2,.title')].map(textOf)].join(' ');
    if (/\beditor (?:main menu|dashboard)/i.test(headings)) return;
    if (/\breviewer (?:main menu|dashboard)\b/i.test(headings)) return 'reviewer';
    if (/\bauthor (?:main menu|dashboard)\b/i.test(headings) ||
      /\bAuthorMainMenu\.aspx?$/i.test(location.pathname) && !!$('a[href*="Submission" i], a[href*="logout" i]') ||
      [...document.querySelectorAll('a,span,li,td')].filter((e) => /^(?:submissions|revisions) (?:being processed|with a decision|needing revision)/i.test(textOf(e))).length >= 2) return 'author';
  }
  function emSignInForm() {
    if (location.href !== pageUrl.href || $('input[autocomplete=new-password]')) return false;
    const f = FORMS.emsubmit;
    const input = shown($(f.pass)) || shown($(f.user));
    const form = input?.form;
    const submit = form?.querySelector(f.submit);
    if (!submit || form.method === 'dialog') return false;
    const action = submit.hasAttribute('formaction') ? submit.formAction : form.action;
    return URL.canParse(action) && new URL(action).origin === pageUrl.origin;
  }
  const submitOf = (el, f) => el.form?.querySelector(f.submit) || $(f.submit);
  const loginErrorText = () =>
    platform === 'em' ? /(?:incorrect|invalid|wrong|unrecognized) (?:user ?name|password|credentials|login)|(?:user ?name|password|credentials|login information).{0,70}(?:incorrect|invalid|not (?:correct|match|recognized)|do(?:es)? not match)|(?:login|authentication|sign.in) failed|密码错误|用户名或密码不正确/i.test(document.body?.innerText || '') ? 'Sign-in failed' : '' :
    platform === 'spie' && textOf($('#LoginForm .danger')) ? 'SPIE sign-in failed' :
    platform === 'ame' && ($('[data-error*="account or password is incorrect" i]') ||
      /the account or password is incorrect/i.test(document.body?.innerText || '')) ? 'The account or password is incorrect.' :
    platform === 'science' ? /the email or password entered is incorrect/i.exec(document.body?.innerText || '')?.[0] || '' :
    platform === 'manuscriptmanager' ? shown($('#sign-in-error')) || shown($('#sign-in-rate-limit-error')) ? 'Sign-in failed' : '' :
    platform === 'imrpress' ? textOf($('.el-message--error, .el-form-item__error')) :
    platform === 'scholastica' ? /please check the email and password you entered/i.exec(textOf(document.body))?.[0] || '' :
    platform === 'nestor' && /Email could not be found/i.test(textOf(document.body)) ? 'Email could not be found.' : textOf(
      [...document.querySelectorAll('[role=alert], .alert, .error, [class*=error], font[color=red], app-alert-message, #passwordError, #invalidMailError')].find(
        (e) => shown(e) && /incorrect|invalid|wrong|not match|not recogni|failed|locked|错误|不正确/i.test(textOf(e)),
      ),
    ).slice(0, 160);

  // ACS ID 的 auth0_v2 隐藏字段用于风险检测。只认实际显示的验证码或验证框。
  function acsChallenge() {
    const visible = (el) => shown(el) && !el.closest('[hidden], [aria-hidden=true]') &&
      el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.offsetWidth > 0 && el.offsetHeight > 0;
    const widget = '[data-captcha-provider="auth0_v2"] #ulp-auth0-v2-captcha';
    const selector = 'input[name*=captcha i]:not([type=hidden]), [data-captcha-provider] img, img[src*=captcha i], img[alt*=captcha i], .cf-turnstile iframe, iframe[src*="challenges.cloudflare.com"]';
    if ([...document.querySelectorAll(selector)].some(visible)) return true;
    const controls = document.querySelectorAll(`${widget} iframe, ${widget} input[type=checkbox]`);
    if (controls.length) return [...controls].some(visible);
    // Turnstile 的 iframe 可能在封闭的 Shadow DOM 里。只认撑开到可交互尺寸的挂载点。
    const box = $(widget);
    return visible(box) && box.offsetWidth >= 100 && box.offsetHeight >= 40;
  }

  async function workerAcs(info, f) {
    const report = (kind) => send({ type: 'tracker:page', page: { kind } });
    const captcha = () => $('input[name=captcha]');
    const needsVerification = () => !captcha()?.value.trim() && acsChallenge();
    await report('login');
    if (!info.username) {
      if (needsVerification()) await report('verification');
      return;
    }
    const user = $(f.user);
    const pass = $(f.pass);
    const submit = pass && shown(submitOf(pass, f));
    const rejected = () => /incorrect user name or password/i.exec(document.body?.innerText || '')?.[0];
    // 跳回同一登录页时，后台拒绝重复提交，仍需检查新页面上的验证框。
    if (user && pass && submit && !rejected()) {
      const ok = await send({ type: 'tracker:attempt', error: loginErrorText() || undefined });
      if (ok?.ok) {
        setValue(user, info.username);
        setValue(pass, info.password);
        // Turnstile 可能延迟渲染，也可能显示后自动放行。以表单字段为准，
        // 用实际时间限制等待，避免后台标签页中的定时器被降频后等得过久。
        const deadline = Date.now() + 10000;
        await wait(400);
        while (alive() && Date.now() < deadline) {
          const field = captcha();
          if (!field || field.value.trim()) break;
          await wait(250);
        }
        if (!alive()) return;
        if (needsVerification()) return report('verification');
        submit.click();
      }
    }
    for (let i = 0; i < 120 && alive(); i++) {
      const error = rejected();
      if (error) return send({ type: 'tracker:attempt', error });
      if (needsVerification()) return report('verification');
      await wait(1000);
    }
  }

  // DataDome 可能保留登录页或看板的网址。不要在验证页填表或重试。
  function beforeNestorLogin(info, report) {
    if (nestorChallenge) report('verification');
    else if (!/^\/login(?:\/|$)/.test(location.pathname)) return false;
    else if (info.username && !info.via && !nestorForm) report('missing-form');
    else return true;
    return false;
  }

  async function workerForm(info) {
    const f = FORMS[platform];
    const report = (kind) => send({ type: 'tracker:page', page: { kind, url: location.href } });
    // SSPH+ 的账号关联需要本人同意，停止轮询，避免下一次报告覆盖关联提示。
    let linking = false;
    if (platform === 'ssph') document.addEventListener('tracker:ssph-link-account', () => {
      linking = true;
      report('link-account');
    }, { once: true });
    // CONNECT 同一页面也可能从登录变成授权。每次填表、点击前重看路径，绝不代点 Confirm。
    const leftLogin = () => linking || (f.guardPath && !f.guardPath.test(location.pathname)) || (f.guardHash && !f.guardHash.test(location.hash));
    if (ejpChallenge) return report('between');
    if (f.worker) return f.worker(info, f, report);
    if (pageKind && pageKind !== 'login') return report(pageKind);
    if (f.beforeLogin && !f.beforeLogin(info, report)) return;
    if (classicLogin && info.username && emMode() === true) {
      if (emChallenge()) return report('verification');
      if (!classicForm()) return report('missing-form');
      const details = localDetails();
      if (!details.open) details.querySelector(':scope > summary').click();
      if (!details.open || !classicForm()) return report('missing-form');
    }
    // 这次用 ORCID 登录：点一次「用 ORCID 登录」（每个标签页只点一次，绕回来时不再点，免得来回跳）
    if (info.via === 'orcid' && f.orcid && !sessionStorage.getItem('tracker-orcid-entry')) {
      // 单页应用（Wiley、T&F）的入口稍后才出现，要等；普通页面看一次（已登录的页面上没有入口，马上往下报告）
      for (let i = 0; i < (f.spa ? 30 : 1) && alive(); i++) {
        // NESTOR 的入口可能在登录弹框里，沿本站固定链接进入，授权仍由本人确认。
        if (leftLogin()) return;
        if (f.verify?.()) return report('verification');
        const entry = f.orcidText ? [...document.querySelectorAll(f.orcid)].find((el) => shown(el) && matchesOrcid(f, el))
          : f.orcidPath ? $(f.orcid) : shown($(f.orcid));
        if (entry) {
          sessionStorage.setItem('tracker-orcid-entry', '1');
          await report('other');
          if (f.orcidPath) location.assign(f.orcidPath);
          else entry.click(); // 直接调 click()：cookie 横幅挡着也能点到
          return;
        }
        if (f.spa) await wait(1000);
      }
    }
    // JournalX 经典版在 onload 里用 cookie 覆盖两个输入框，没有 cookie 也会清空。
    if (platform === 'journalx' && document.readyState !== 'complete') {
      await new Promise((resolve) => window.addEventListener('load', resolve, { once: true }));
    }
    const formDeadline = f.formWaitMs && Date.now() + f.formWaitMs;
    let userAt = 0;
    let submitted = false;
    for (let i = 0; i < 120 && alive(); i++) {
      if (leftLogin()) return;
      if (f.verify?.()) return report('verification');
      if (f.loginPath && !f.loginPath.test(location.pathname)) return;
      const user = shown($(f.user));
      const pass = shown($(f.pass));
      // eJournalPress：退出链接或作者区表明已登录；Cloudflare 验证页、ORCID 跳转页都没有登录框，不能当成已登录
      const between = f.signedIn && !user && !pass && !$(f.signedIn);
      await report(user || pass ? 'login' : between ? 'between' : 'other');
      if (leftLogin()) return;
      // 普通页面一次就渲染好了；单页应用（Wiley、T&F）的表单可能稍后才出现，接着看
      if (!user && !pass && !f.spa) return;
      if (!info.username) {
        if (user || pass) return; // 没有账号：只报告是登录页
        await wait(1000);
        continue;
      }
      if (f.valid && !f.valid()) {
        if (!submitted && formDeadline && Date.now() >= formDeadline) return report('missing-form');
        await wait(1000);
        continue;
      }
      const submit = (pass || user) && (f.submitButton ? f.submitButton() : submitOf(pass || user, f));
      if (pass && submit) {
        // 找到了提交按钮才算一次尝试（被拒两次就停，免得账号被锁）
        const error = loginErrorText();
        const err = error && f.errorMessage ? f.errorMessage : error;
        // OpenReview 和 EM Identity 只提交一次，继续观察随后才出现的验证码或密码错误。
        if (submitted && !err) {
          await wait(1000);
          continue;
        }
        const ok = await send({ type: 'tracker:attempt', error: err || undefined });
        if (!ok?.ok || leftLogin()) return;
        if (platform === 'journalx' && !f.valid()) return;
        if (platform === 'em' && (!f.valid() || f.verify())) return;
        if (user && user.value !== info.username) setValue(user, info.username);
        if (platform === 'em' && !f.valid()) return;
        setValue(pass, info.password);
        await wait(400);
        if (leftLogin()) return;
        if (f.verify?.()) return report('verification');
        if (f.valid && !f.valid()) return;
        if (platform === 'journalx') {
          if ($(f.user).value !== info.username) setValue($(f.user), info.username);
          if ($(f.pass).value !== info.password) setValue($(f.pass), info.password);
          if (!f.valid() || $(f.user).value !== info.username || $(f.pass).value !== info.password) return;
        }
        f.beforeSubmit?.();
        submitted = f.once;
        submit.click();
        // 普通页面会跳走（跳回登录页时脚本重新开始）；没跳走多半是要验证，留给你。单页应用还在这里时（多半密码错了）再看一轮
        if (!f.spa) return;
        await wait(submitted ? 1000 : 8000);
        continue;
      }
      // 两步登录的第一步（只有邮箱）：邮箱被拒就停，留给你
      if (user && !pass && loginErrorText()) return;
      if (!f.requirePassword && user && !pass && submit && Date.now() - userAt > 10000) {
        setValue(user, info.username);
        await wait(400);
        if (leftLogin()) return;
        if (f.valid && !f.valid()) return;
        submit.click();
        userAt = f.once ? Infinity : Date.now();
      }
      await wait(1000);
    }
  }

  // ───────── 工作标签页：orcid.org ─────────
  // 登录页填 ORCID 账号。T&F、Frontiers 和 NESTOR 的授权由用户确认，其他平台只在这个标签页里是扩展刚用你的 ORCID 账号登上的时候点：
  // 借浏览器里现成的登录时，登着的可能是别人的 ORCID，留给你。要两步验证、要你授权时报告后停下，由后台处理。
  async function workerOrcid(info) {
    const f = FORMS.orcid;
    const FILLED = 'tracker-orcid-filled';
    const AUTHORIZED = 'tracker-orcid-authorized';
    for (let i = 0; i < 120 && alive(); i++) {
      const user = shown($(f.user));
      const pass = shown($(f.pass));
      const allow = shown($('#authorize-button'));
      // T&F、Frontiers 和 NESTOR 的授权始终交给用户，即使本次已用保存的 ORCID 账号填过表。
      const kind = shown($('#totp')) ? 'two-factor' : allow && (['tandf', 'nestor', 'frontiers'].includes(info.platform) || !sessionStorage.getItem(FILLED)) ? 'consent' : user || pass ? 'login' : 'other';
      await send({ type: 'tracker:page', page: { kind, url: location.href } });
      if (kind === 'two-factor' || kind === 'consent') return;
      if (allow) {
        // 只点一次：点过还停在这里就等超时，标签页留给你
        if (!sessionStorage.getItem(AUTHORIZED)) {
          sessionStorage.setItem(AUTHORIZED, '1');
          await wait(400);
          allow.click();
        }
        await wait(3000);
        continue;
      }
      if (user && pass) {
        if (!info.username) return; // 没有可用的 ORCID 账号：只报告是登录页
        // 页面上已有「Invalid sign in details」时，这是第二次，后台会记成密码被拒
        const ok = await send({ type: 'tracker:attempt', error: loginErrorText() || undefined });
        if (!ok?.ok) return;
        setValue(user, info.username);
        setValue(pass, info.password);
        sessionStorage.setItem(FILLED, '1');
        await wait(400);
        submitOf(pass, f)?.click();
        await wait(8000);
        continue;
      }
      await wait(1000);
    }
  }

  // ───────── 你自己的标签页：记下手动登录的账号 ─────────
  function captureOn(getValues, { clickSelector, formSelector, keySelector }) {
    const f = FORMS[platform];
    let sent = '';
    const fire = (button) => {
      if (!capture || (classicLogin && (emChallenge() || (button && !button.matches(clickSelector))))) return;
      if (f?.valid && !f.valid(classicLogin ? button : undefined)) return;
      const v = getValues();
      const twoStep = f?.twoStep;
      if (twoStep ? !v.username && !v.password : !v.username || !v.password) return;
      // 同一次提交会同时触发点击和回车：同样的账号密码 3 秒内只发一次；改了密码再提交时照发
      const sig = `${v.username}\n${v.password}`;
      if (sent === sig) return;
      sent = sig;
      send({ type: 'tracker:capture', platform, journal: v.journal, username: v.username, password: v.password });
      // 单页应用（Wiley、T&F）密码错了不跳转：几秒后出现错误提示，就丢掉刚记下的账号（免得你改用 Google 登录后把错的密码存下）
      if (f?.spa) {
        const failed = () => loginErrorText() && send({ type: 'tracker:loginError', platform });
        for (const ms of [1500, 4000, 8000]) setTimeout(failed, ms);
        addEventListener('pagehide', failed, { once: true }); // 看到错误马上改点 Google 登录离开了
      }
      setTimeout(() => sent === sig && (sent = ''), 3000);
    };
    if (clickSelector)
      document.addEventListener('click', (e) => {
        const button = e.target.closest?.(clickSelector);
        if (button && (!f?.submitButton || button === f.submitButton())) fire(button);
      }, true);
    if (formSelector)
      document.addEventListener('submit', (e) => {
        if (e.target.matches?.(formSelector)) fire(e.submitter);
      }, true);
    if (keySelector)
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.matches?.(keySelector)) fire();
      }, true);
  }

  function setupCapture(reviews) {
    if (platform === 'scholarone') {
      // journal：页面顶部的期刊全名，后台据此判断是不是 IEEE 期刊、账号放在哪张卡
      captureOn(() => ({ username: $('input[name=USERID]')?.value.trim(), password: $('input[name=PASSWORD]')?.value, journal: textOf($('a.brand')) }), {
        clickSelector: '#logInButton',
        keySelector: 'input[name=USERID], input[name=PASSWORD]',
      });
    } else if (platform === 'paperplaza' || platform === 'css' || platform === 'ras') {
      captureOn(() => ({ username: $('input[name=LoginId]')?.value.trim(), password: $('input[name=Password]')?.value }), {
        clickSelector: 'a[href*="command(\'Login\')"], input[name=Submit]',
        formSelector: 'form[name=login]',
        keySelector: 'input[name=LoginId], input[name=Password]',
      });
    } else if (platform === 'tcct') {
      captureOn(() => ({ username: $('#input_user')?.value, password: $('#input_pswd')?.value }), {
        clickSelector: '#login',
        keySelector: '#input_user, #input_pswd, #input_captcha',
      });
    } else if (FORMS[platform]) {
      // 两步登录：填邮箱提交时记在这个标签页里（下一步可能没有邮箱框了），填密码登录时一起交给后台
      const f = FORMS[platform];
      captureOn(() => ({ username: $(f.user)?.value.trim(), password: $(f.pass)?.value }), {
        clickSelector: platform === 'em' && journal ? f.submit + ', #loginButton' + (reviews ? ', [name=reviewerLogin], #reviewerLogin' : '') : f.submit,
        formSelector: f.formSelector || 'form',
        keySelector: `${f.user}, ${f.pass}`,
      });
    } else if (platform === 'ieee') {
      captureOn(() => ({ username: $(IEEE_USER)?.value.trim(), password: $(IEEE_PASS)?.value }), {
        clickSelector: '#modalWindowRegisterSignInBtn, button[type=submit], input[type=submit]',
        formSelector: 'form',
        keySelector: `${IEEE_USER}, ${IEEE_PASS}`,
      });
    }
  }

  // ───────── 启动 ─────────
  const pageKind = FORMS[platform]?.classify?.();
  const needsLoginForm = pageKind || platform === 'peerj' || platform === 'optica';
  const nestorChallenge = platform === 'nestor' && /captcha-delivery\.com|geo\.captcha|datadome.*(?:captcha|challenge)|(?:captcha|challenge).*datadome/i.test(document.documentElement.outerHTML);
  // 原表单提交，保留站点的防伪令牌。重设密码页和其他站点的表单不参与。
  const login = platform === 'nestor' && /^\/login(?:\/|$)/.test(location.pathname) && $('#inputPassword')?.closest('form');
  const nestorForm = login && login.querySelector('#inputEmail') && login.querySelector('input[name="_csrf_token"]')?.value &&
    login.querySelector(FORMS.nestor.submit) && new URL(login.getAttribute('action') || location.href, location.href).origin === pageUrl.origin;
  // ORCID 的登录表单晚于页面出现：看网址
  const loginForm = platform === 'spie' ? !!spieForm()
    : pageKind ? pageKind === 'login' || (pageKind === 'rejected' && FORMS[platform].valid())
    : platform === 'journalx' ? journalXForm()
    : platform === 'peerj' ? !!$('form#pw-login')
    : platform === 'orcid' ? location.pathname.startsWith('/signin') : [...document.querySelectorAll('input[type=password]')].some((el) => el.offsetParent || el.getClientRects().length);
  // 登录失败后的错误页（PaperPlaza 是一个没有密码框的 "Error message" 页），不能当成登录成功
  const easychairChallenge = platform === 'easychair' && FORMS.easychair.verify();
  // eJP 登录页、挑战中转页和作者页共用 main.plex。普通标签也必须有已登录的页面证据。
  const ejpChallenge = platform === 'aip' && (/^Just a moment/i.test(document.title) ||
    !!$('#challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], #cf-challenge-running, #cf-wrapper #cf-error-details'));
  const signedIn = platform === 'aip' ? !loginForm && !ejpChallenge && !!$(FORMS.aip.signedIn)
    : platform === 'easychair' && !loginForm && !easychairChallenge &&
    (!!$('a[href="/account/signout"], a[href="https://easychair.org/account/signout"]') ||
      (FORMS.easychair.guardPath.test(location.pathname) && /you are already logged in/i.test(textOf(document.body))));
  const loginError = platform === 'easychair' ? !signedIn && !easychairChallenge && (!!loginErrorText() ||
    /(?:incorrect|invalid|wrong|unknown|bad) (?:user\s*name|email|e-mail|password|credentials|login)|(?:password|user\s*name|email|e-mail).{0,50}(?:incorrect|invalid|wrong|not (?:found|match|correct|recognised|recognized))|(?:sign.in|login|authentication) failed/i.test(textOf(document.body))) :
    platform === 'journalx' ? pageUrl.searchParams.has('login_error') :
    pageKind ? pageKind === 'rejected' :
    /^\s*error/i.test(document.title) ||
    !!loginErrorText() ||
    /login information is incorrect|incorrect (user|password|pin)|invalid (user ?id|password|login)|密码错误|用户名或密码/i.test((document.body?.textContent || '').slice(0, 20000));
  // 补资料页可能也含用户名、密码框。既不填，也不把它当成返回登录页。
  const challenge = platform === 'em' && emChallenge();
  if (journal && !classicLogin && loginForm && !loginError && !challenge) return;
  const menu = platform === 'em' && !challenge && !loginForm && !loginError && emMenu();
  const authorPage = platform === 'em' ? menu === 'author'
    : platform === 'journalx' ? pageUrl.pathname.endsWith('/author/Author.action') && !loginForm &&
      !!$('a[href$="/Logout.action"]') && textOf(document.body).includes('需要您进行操作的稿件')
    : pageKind ? pageKind === 'signed-in'
    : platform === 'peerj' ? !loginForm && !loginError && !!$('.isLoggedIn, .dashboard-items, form[action="/manuscripts/new/"]')
    : platform === 'optica' ? !loginForm && !loginError && !!$('a[href="/Account/LogOff"], #tabs-1 table.queue tbody')
    : platform === 'nestor' ? !nestorChallenge && [...document.querySelectorAll('.card .card-header h4')].some((h) => textOf(h) === 'To-do list') && !!$('.card ul.list-group')
    : platform === 'tcct' ? !!$('a[href*="logout"]') || /投稿编号/.test(textOf(document.body))
    : platform === 'scholarone' && ['dashboard', 'menu'].includes(s1Info().kind);
  const foldedLogin = classicLogin && emMode() === true && classicForm();
  send({ type: 'tracker:hello', platform, loginForm: loginForm || !!foldedLogin, loginError, authorPage, signedIn,
    ...(platform === 'em' && { challenge, foldedLogin, emIdentity: emMode(), reviewerPage: menu === 'reviewer' }) }).then((info) => {
    if (!info) {
      // 断开后在当前页重新连接时允许补注入。
      if (classicLogin || needsLoginForm || ['nestor', 'easychair', 'science', 'ijs', 'manuscriptmanager', 'scholastica', 'imrpress', 'researchsquare', 'insticc'].includes(platform)) delete window.__submissionTracker;
      return;
    }
    role = info.role;
    const rejected = FORMS[platform]?.rejectedEvent;
    if (rejected) document.addEventListener(rejected, () => {
      if (role === 'worker' && info.username) send({ type: 'tracker:attempt', error: 'Invalid credentials' });
      else if (capture) send({ type: 'tracker:loginError', platform });
    });
    if (role === 'worker') {
      if (platform === 'scholarone') workerScholarOne(info);
      else if (platform === 'ieee' || platform === 'rex') workerIeee(info);
      else if (platform === 'orcid') workerOrcid(info);
      else if (FORMS[platform]) workerForm(info);
      return;
    }
    if (platform === 'easychair' && !easychairForm()) return;
    if (needsLoginForm && !loginForm) return;
    if (platform === 'nestor' && (!nestorForm || nestorChallenge)) return;
    capture = info.capture;
    setupCapture(info.reviews);
    // 你在用 ORCID 登录投稿网站：记下是哪个平台（以后它的登录过期时用 ORCID 自动登录）。不含账号
    if (platform === 'orcid') send({ type: 'tracker:orcidUse', platform });
    else if (FORMS[platform]?.orcid)
      document.addEventListener('click', (e) => {
        const f = FORMS[platform];
        const entry = e.target.closest?.(f.orcid);
        if (entry && matchesOrcid(f, entry)) send({ type: 'tracker:orcidUse', platform });
      }, true);
    if (platform === 'scholarone') {
      const { kind, roleId, reviewerRoleId, pageName } = s1Info();
      if (roleId) send({ type: 'tracker:s1tokens', kind, roleId, reviewerRoleId, pageName, journal: textOf($('a.brand')), pairs: s1Pairs(),
        snapshot: info.capture && s1Info().authorCenter ? authorSnapshot() : undefined });
    }
  });
})();
