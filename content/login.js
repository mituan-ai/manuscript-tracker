// mituan 投稿追踪 · 页面脚本（运行在各平台的网页里）
// 1. 工作窗口（扩展自己打开的最小化窗口）：自动填表登录，上报页面，代发同源请求。
//    Wiley（wiley.scienceconnect.io）、MDPI（auth.mdpi.com，允许访问后动态注入）、AIP 期刊网站、Springer Nature（idp*.springernature.com）只填登录表单。
// 2. 你自己的标签页：你手动登录时记下账号（可在追踪面板的设置页关闭）；ScholarOne 页面上顺手记下表单令牌。
// 账号密码只有在后台确认"这是扩展开的工作窗口、域名匹配"之后才会下发到这里。

(() => {
  // 安装或更新扩展时会补注入到已打开的标签页：已有一份还活着就不重复运行。
  // 扩展重新加载后旧的那份失效（chrome.runtime.id 变成 undefined），这时要让新的接手。
  const prev = window.__submissionTracker;
  if (window.top !== window || (typeof prev === 'function' && prev())) return;
  const alive = () => {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  };
  window.__submissionTracker = alive;
  const host = location.hostname;
  // 清单里按通配网址注入（*.manuscriptcentral.com、*.papercept.net 等），这里只认支持的站点
  const platform =
    /^mc\d*\.manuscriptcentral\.com$/.test(host) ? 'scholarone'
    : host === 'www.ieee.org' || host === 'services10.ieee.org' ? 'ieee'
    : host === 'ieee.submission.researchexchange.com' ? 'rex'
    : host === 'ifac-sms.org' || host === 'ifac.papercept.net' ? 'paperplaza'
    : host === 'css.paperplaza.net' ? 'css'
    : host === 'ras.papercept.net' ? 'ras'
    : host === 'cms.amss.ac.cn' ? 'tcct'
    : host === 'wiley.scienceconnect.io' ? 'wiley'
    : host === 'auth.mdpi.com' ? 'mdpi'
    : /^[a-z0-9-]+\.peerx-press\.org$/i.test(host) ? 'aip'
    : /^idp(-personal-authenticator)?\.springernature\.com$/.test(host) ? 'snapp'
    : null;
  if (!platform) return;
  // ScholarOne 站点标识，和 lib/hosts.js 的 s1SiteOf 一致：mc 上是 tii，其他服务器是 mc03/ieee-jas
  const s1Site = () => {
    const path = (location.pathname.split('/')[1] || '').toLowerCase();
    const server = host.split('.')[0].toLowerCase();
    return !path ? '' : server === 'mc' ? path : `${server}/${path}`;
  };

  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => null);
  const $ = (sel) => document.querySelector(sel);
  const textOf = (el) => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  let role = 'normal';

  // ───────── 代发同源请求（仅工作窗口） ─────────
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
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
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function formPairs(form) {
    const pairs = [];
    for (const el of form?.elements || []) {
      const name = el.getAttribute('name');
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (!name || ['button', 'submit', 'image', 'reset', 'file'].includes(type) || el.tagName === 'BUTTON') continue;
      if ((type === 'checkbox' || type === 'radio') && !el.checked) continue;
      if (type === 'password') continue;
      pairs.push([name, el.value ?? '']);
    }
    return pairs;
  }

  function s1Info() {
    const authorHref = [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') || '').find((h) => /AUTHOR_VIEW_MANUSCRIPTS/.test(h));
    const roleId = authorHref ? /'XIK_CUR_ROLE_ID'\s*,\s*'([^']+)'/.exec(authorHref)?.[1] : null;
    const kind = $('input[name=USERID]') && $('input[type=password]') ? 'login' : $('#authorDashboardQueue') ? 'dashboard' : roleId ? 'menu' : 'other';
    return { kind, roleId, site: s1Site() };
  }

  // ───────── 工作窗口：自动登录 ─────────
  async function workerScholarOne(info) {
    const s1 = s1Info();
    if (s1.kind === 'menu' || s1.kind === 'dashboard') {
      await send({ type: 'tracker:page', page: { kind: s1.kind, url: location.href, html: document.documentElement.outerHTML } });
      return;
    }
    await send({ type: 'tracker:page', page: { kind: s1.kind, url: location.href } });
    if (s1.kind !== 'login' || !info.username) return;
    const err = textOf($('#notificationDiv .alert-error, #notificationDiv .alert-danger'));
    const ok = await send({ type: 'tracker:attempt', error: err || undefined });
    if (!ok?.ok) return;
    setValue($('input[name=USERID]'), info.username);
    setValue($('input[name=PASSWORD]'), info.password);
    setTimeout(() => $('#logInButton')?.click(), 400);
  }

  // ieee.org 的登录表单（两种布局），自动填和记账号共用
  const IEEE_USER = 'input[name="pf.username"], #username';
  const IEEE_PASS = 'input[name="pf.pass"], #password';

  async function workerIeee(info) {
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
    if (!user || !pass || !info.username) return;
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

  // ───────── 登录表单：Wiley、MDPI、AIP、Springer Nature ─────────
  // 工作窗口里自动填，你自己的标签页里记下你填的。Wiley、Springer Nature 是两步：先填邮箱点「继续」，再出现密码框
  // （Wiley 是单页应用，同一页面里变；Springer Nature 跳到下一页）。spa：表单可能稍后才出现，要轮询。
  const FORMS = {
    wiley: { user: '#email-input, input[name=email]', pass: 'input[type=password]', submit: '#sign-in-btn, button[type=submit]', spa: true },
    mdpi: { user: 'input[name=_username]', pass: 'input[name=_password]', submit: 'input[type=submit], button[type=submit]' },
    aip: { user: '#login', pass: '#password', submit: '#submit_login' },
    snapp: { user: '#login-email, input[type=email]', pass: 'input[type=password]', submit: 'button[type=submit], input[type=submit]' },
  };
  const shown = (el) => (el && (el.offsetParent || el.getClientRects().length) ? el : null);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const submitOf = (el, f) => el.form?.querySelector(f.submit) || $(f.submit);
  const loginErrorText = () =>
    textOf(
      [...document.querySelectorAll('[role=alert], .alert, .error, [class*=error], font[color=red]')].find(
        (e) => shown(e) && /incorrect|invalid|wrong|not match|not recogni|failed|locked|错误|不正确/i.test(textOf(e)),
      ),
    ).slice(0, 160);

  async function workerForm(info) {
    const f = FORMS[platform];
    let userAt = 0;
    for (let i = 0; i < 120 && alive(); i++) {
      const user = shown($(f.user));
      const pass = shown($(f.pass));
      await send({ type: 'tracker:page', page: { kind: user || pass ? 'login' : 'other', url: location.href } });
      // 普通页面一次就渲染好了；单页应用（Wiley）的表单可能稍后才出现，接着看
      if (!user && !pass && !f.spa) return;
      if (!info.username) {
        if (user || pass) return; // 没有账号：只报告是登录页
        await wait(1000);
        continue;
      }
      const submit = (pass || user) && submitOf(pass || user, f);
      if (pass && submit) {
        // 找到了提交按钮才算一次尝试（被拒两次就停，免得账号被锁）
        const err = loginErrorText();
        const ok = await send({ type: 'tracker:attempt', error: err || undefined });
        if (!ok?.ok) return;
        if (user && user.value !== info.username) setValue(user, info.username);
        setValue(pass, info.password);
        await wait(400);
        submit.click();
        // 普通页面会跳走（跳回登录页时脚本重新开始）；没跳走多半是要验证，留给你。单页应用还在这里时（多半密码错了）再看一轮
        if (!f.spa) return;
        await wait(8000);
        continue;
      }
      // 两步登录的第一步（只有邮箱）：邮箱被拒就停，留给你
      if (user && !pass && loginErrorText()) return;
      if (user && !pass && submit && Date.now() - userAt > 10000) {
        setValue(user, info.username);
        await wait(400);
        submit.click();
        userAt = Date.now();
      }
      await wait(1000);
    }
  }

  // ───────── 你自己的标签页：记下手动登录的账号 ─────────
  function captureOn(getValues, { clickSelector, formSelector, keySelector }) {
    let sent = '';
    const fire = () => {
      const v = getValues();
      if (!v || !v.username || !v.password) return;
      // 同一次提交会同时触发点击和回车：同样的账号密码 3 秒内只发一次；改了密码再提交时照发
      const sig = `${v.username}\n${v.password}`;
      if (sent === sig) return;
      sent = sig;
      send({ type: 'tracker:capture', platform: v.platform || platform, site: v.site, journal: v.journal, username: v.username, password: v.password });
      // 单页应用（Wiley）密码错了不跳转：几秒后出现错误提示，就丢掉刚记下的账号（免得你改用 Google 登录后把错的密码存下）
      if (FORMS[platform]?.spa) {
        const failed = () => loginErrorText() && send({ type: 'tracker:loginError', platform });
        for (const ms of [1500, 4000, 8000]) setTimeout(failed, ms);
        addEventListener('pagehide', failed, { once: true }); // 看到错误马上改点 Google 登录离开了
      }
      setTimeout(() => sent === sig && (sent = ''), 3000);
    };
    if (clickSelector)
      document.addEventListener('click', (e) => {
        if (e.target.closest?.(clickSelector)) fire();
      }, true);
    if (formSelector)
      document.addEventListener('submit', (e) => {
        if (e.target.matches?.(formSelector)) fire();
      }, true);
    if (keySelector)
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.target.matches?.(keySelector)) fire();
      }, true);
  }

  function setupCapture() {
    if (platform === 'scholarone') {
      // journal：页面顶部的期刊全名，后台据此判断是不是 IEEE 期刊、账号放在哪张卡
      captureOn(() => ({ username: $('input[name=USERID]')?.value.trim(), password: $('input[name=PASSWORD]')?.value, site: s1Site(), journal: textOf($('a.brand')) }), {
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
      const KEY = 'mituan-login-user';
      const keep = () => {
        const v = $(f.user)?.value.trim();
        if (v) sessionStorage.setItem(KEY, v);
      };
      document.addEventListener('click', (e) => e.target.closest?.(f.submit) && keep(), true);
      document.addEventListener('submit', keep, true);
      document.addEventListener('keydown', (e) => e.key === 'Enter' && e.target.matches?.(f.user) && keep(), true);
      captureOn(() => ({ username: $(f.user)?.value.trim() || sessionStorage.getItem(KEY), password: $(f.pass)?.value, site: platform === 'aip' ? host.toLowerCase() : undefined }), {
        clickSelector: f.submit,
        formSelector: 'form',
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
  const loginForm = [...document.querySelectorAll('input[type=password]')].some((el) => el.offsetParent || el.getClientRects().length);
  // 登录失败后的错误页（PaperPlaza 是一个没有密码框的 "Error message" 页），不能当成登录成功
  const loginError =
    /^\s*error/i.test(document.title) ||
    !!loginErrorText() ||
    /login information is incorrect|incorrect (user|password|pin)|invalid (user ?id|password|login)|密码错误|用户名或密码/i.test((document.body?.textContent || '').slice(0, 20000));
  send({ type: 'tracker:hello', platform, url: location.href, loginForm, loginError }).then((info) => {
    if (!info) return;
    role = info.role;
    if (role === 'worker') {
      if (platform === 'scholarone') workerScholarOne(info);
      else if (platform === 'ieee' || platform === 'rex') workerIeee(info);
      else if (FORMS[platform]) workerForm(info);
      return;
    }
    if (info.capture) setupCapture();
    if (platform === 'scholarone') {
      const s1 = s1Info();
      if ((s1.kind === 'menu' || s1.kind === 'dashboard') && s1.roleId && s1.site) {
        send({ type: 'tracker:s1tokens', site: s1.site, roleId: s1.roleId, journal: textOf($('a.brand')), pairs: formPairs(document.forms[0]) });
      }
    }
  });
})();
