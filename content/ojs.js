// 仅在已添加、已授权期刊的登录页和看板注入，后台按标签页和期刊核对。
(() => {
  const send = (data) => chrome.runtime.sendMessage({ type: 'tracker:ojs', ...data }).catch(() => null);
  if (document.body.matches('.pkp_page_dashboard, .pkp_page_submissions')) {
    if ([...document.scripts].some((s) => /\bpkp\.currentUser\s*=\s*\{/.test(s.textContent))) send({ signedIn: true });
    return;
  }
  const form = document.querySelector('body.pkp_page_login form#login[method=post]');
  if (!form?.querySelector('input[name=csrfToken]')) return;
  let capture = false;
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'tracker:captureSetting') capture = msg.enabled;
  });
  send({ login: true }).then((r) => { capture = !!r?.capture; });
  form.addEventListener('submit', () => {
    if (!capture || form.action !== location.origin + location.pathname.replace(/\/(?:signIn)?\/?$/, '') + '/signIn') return;
    const username = form.querySelector('input[name=username]')?.value;
    const password = form.querySelector('input[type=password][name=password]')?.value;
    if (username && password) send({ username, password });
  });
})();
