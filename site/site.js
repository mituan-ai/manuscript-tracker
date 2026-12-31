// 官网首页交互：按访问者的浏览器选好扩展商店、首屏示意的状态变化。顶栏的主题和语言切换在 controls.js。
// 构建时已分好中英文。这里只处理按钮和随浏览器变化的示意图。
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const html = document.documentElement;
  const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  // 除齿轮外，图标来自 Lucide（ISC 许可）
  const ICONS = {
    out: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>', // 商店按钮上的“在新页面打开”
    // 浏览器工具栏上的按钮：扩展（拼图）、Edge 的眼睛、Chrome 的图钉、Firefox 的齿轮
    puzzle: '<path d="M5 7h3V5.25a2.25 2.25 0 0 1 4.5 0V7h3a2 2 0 0 1 2 2v2.75h1.75a2.25 2.25 0 0 1 0 4.5H17.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/>',
    gear: '<path d="m10 2-.5 2.5-2 .9L5 4.3 2.8 8l2 1.8v4.4l-2 1.8L5 19.7l2.5-1.1 2 .9L10 22h4l.5-2.5 2-.9 2.5 1.1 2.2-3.7-2-1.8V9.8l2-1.8L19 4.3l-2.5 1.1-2-.9L14 2Z"/><circle cx="12" cy="12" r="3"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  };

  const lang = html.dataset.lang;
  const L = (zh, en) => (lang === 'zh' ? zh : en);

  // 两组等宽标识首尾相接，滚动由 CSS 控制。
  const logos = $('.logos');
  const copy = $('.logo-set', logos).cloneNode(true);
  copy.setAttribute('aria-hidden', 'true');
  logos.append(copy);

  // ===== 安装：只从扩展商店装 =====
  $$('a.btn[data-store]').forEach((a) => {
    a.insertAdjacentHTML('beforeend', svg(ICONS.out).replace('<svg ', '<svg aria-hidden="true" '));
  });
  const toolbar = {
    edge: [ICONS.eye, L('在工具栏中显示', 'Show in toolbar')],
    chrome: [ICONS.pin, L('固定', 'Pin')],
    firefox: [ICONS.gear, L('扩展菜单', 'Extension menu')],
  };
  const pick = (id) => {
    $$('.browsers button').forEach((el) => {
      el.classList.toggle('on', el.dataset.b === id);
      el.setAttribute('aria-selected', el.dataset.b === id);
    });
    $$('.panel').forEach((p) => (p.hidden = !p.dataset.for.split(' ').includes(id)));
    $$('[data-only]').forEach((el) => (el.hidden = !el.dataset.only.split(' ').includes(id)));
    $$('.pin:not([hidden]) .ki').forEach((el) => {
      const [icon, label] = el.dataset.ki === 'toolbar' ? toolbar[id] : [ICONS.puzzle, L('扩展', 'Extensions')];
      el.innerHTML = svg(icon);
      el.title = label;
      el.setAttribute('role', 'img');
      el.setAttribute('aria-label', label);
    });
    // 欢迎页上的工具栏提示随浏览器切换。
    const shot = $('#welcomeShot');
    const src = `/img/install/${lang === 'en' ? 'en/' : ''}welcome${id === 'edge' || id === 'firefox' ? '-' + id : ''}.webp`;
    if (shot.getAttribute('src') !== src) shot.src = src;
  };
  $$('.browsers button').forEach((el) => el.addEventListener('click', () => pick(el.dataset.b)));
  $$('[data-pick]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    pick(a.dataset.pick);
  }));

  const ua = navigator.userAgent;
  const detected = /Edg\//.test(ua) ? 'edge'
    : /Firefox\//.test(ua) ? 'firefox'
    : /(QIHU|360SE|360EE|QQBrowser|MetaSr|SE 2\.X|Brave|OPR\/|YaBrowser|Vivaldi)/.test(ua) ? 'chromium'
    : /Chrome\//.test(ua) ? 'chrome'
    : /Safari\//.test(ua) ? 'safari' : 'edge';

  pick(location.hash === '#install-firefox' ? 'firefox' : detected);

  // 链接到某条常见问题（#feedback 等）：展开它
  const openFaq = () => {
    const d = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
    if (d && d.tagName === 'DETAILS') d.open = true;
  };
  openFaq();
  addEventListener('hashchange', openFaq);

  // 首屏示意：先显示变化前（TPAMI 稿件审稿中），稍后切到变化后并弹出桌面通知。要求减少动效时直接显示变化后的样子
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const shot = $('.shot');
    shot.classList.add('playing');
    setTimeout(() => shot.classList.add('changed'), 1400);
  }
})();
