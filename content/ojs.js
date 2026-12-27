// OJS 2 查询式的多刊共用 index.php，后台按标签页、刊代码和表单地址核对。
(() => {
  const ojs2 = /^Open Journal Systems 2\./i.test(document.querySelector('meta[name=generator]')?.content);
  const send = (data) => chrome.runtime.sendMessage({ type: 'tracker:ojs', ojs2, ...data }).catch(() => null);
  if (document.body.matches('.pkp_page_dashboard, .pkp_page_submissions')) {
    if ([...document.scripts].some((s) => /\bpkp\.currentUser\s*=\s*\{/.test(s.textContent))) send({ signedIn: true });
    return;
  }
  const form = document.querySelector(ojs2 ? 'form#signinForm[method=post]' : 'body.pkp_page_login form#login[method=post]');
  if (ojs2 && !form && document.querySelector('#userHome, #blockUser a[href*=signOut], #submissions table.listing')) {
    send({ signedIn: true });
    return;
  }
  if (!form || (!ojs2 && !form.querySelector('input[name=csrfToken]'))) return;
  let capture = false;
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'tracker:captureSetting') capture = msg.enabled;
  });
  send({ login: true, action: form.action }).then((r) => { capture = !!r?.capture; });
  form.addEventListener('submit', () => {
    if (!capture || (!ojs2 && form.action !== location.origin + location.pathname.replace(/\/(?:signIn)?\/?$/, '') + '/signIn')) return;
    const username = form.querySelector('input[name=username]')?.value;
    const password = form.querySelector('input[type=password][name=password]')?.value;
    if (username && password) send({ username, password, action: form.action });
  });
})();
