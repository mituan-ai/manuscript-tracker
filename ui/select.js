// 设置页的下拉框：原生 <select> 留着存值、发 change（原有读写和事件不用改），外观换成和主题一致的按钮加单选菜单
// （菜单样式与官网顶栏的主题、语言菜单共用 style.css 的 .menu）。改了选项或值以后调用返回的 paint()。
// 键盘：Enter、空格或上下方向键打开；上下、Home、End 移动；Enter、空格选中；Esc 或 Tab 关闭。点外面也关闭。

const CHEVRON = '<svg class="sel-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 5.75 8 10.25 12.5 5.75"/></svg>';

export function dressSelect(sel) {
  const wrap = document.createElement('span');
  wrap.className = 'dd sel';
  wrap.innerHTML = `<button type="button" class="sel-btn" aria-haspopup="menu" aria-expanded="false"><span class="sel-val"></span>${CHEVRON}</button><span class="menu" role="menu" hidden></span>`;
  sel.after(wrap);
  sel.hidden = true;
  sel.tabIndex = -1;
  const btn = wrap.firstChild;
  const menu = wrap.lastChild;
  let signature = '';
  const items = () => [...menu.children];

  const paint = () => {
    const options = [...sel.options];
    const next = options.map((o) => `${o.value}\u0000${o.text}`).join('\u0001');
    if (next !== signature) {
      // 选项变了才重建，菜单开着时焦点不丢
      signature = next;
      menu.innerHTML = options.map(() => '<button type="button" role="menuitemradio" tabindex="-1"></button>').join('');
      items().forEach((el, i) => {
        el.dataset.v = options[i].value;
        el.textContent = options[i].text;
      });
    }
    const label = sel.getAttribute('aria-label') || '';
    btn.querySelector('.sel-val').textContent = sel.selectedOptions[0]?.text || '';
    btn.setAttribute('aria-label', `${label}: ${sel.selectedOptions[0]?.text || ''}`);
    menu.setAttribute('aria-label', label);
    for (const el of items()) el.setAttribute('aria-checked', String(el.dataset.v === sel.value));
  };

  const open = (yes, focus = 'checked') => {
    menu.hidden = !yes;
    btn.setAttribute('aria-expanded', String(yes));
    if (!yes) return;
    const list = items();
    const target = focus === 'last' ? list.at(-1) : focus === 'first' ? list[0] : list.find((el) => el.getAttribute('aria-checked') === 'true') || list[0];
    target?.focus();
  };
  const close = (refocus) => {
    if (menu.hidden) return;
    open(false);
    if (refocus) btn.focus();
  };
  const pick = (el) => {
    close(true);
    if (el.dataset.v === sel.value) return;
    sel.value = el.dataset.v;
    paint();
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  };

  btn.addEventListener('click', () => (menu.hidden ? open(true) : close(false)));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open(true, menu.hidden ? 'checked' : e.key === 'ArrowUp' ? 'last' : 'first');
    }
  });
  menu.addEventListener('click', (e) => {
    const el = e.target.closest('[role=menuitemradio]');
    if (el) pick(el);
  });
  menu.addEventListener('keydown', (e) => {
    const list = items();
    const i = list.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      list[(to + list.length) % list.length].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === 'Tab') close(false);
  });
  document.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) close(false);
  });
  paint();
  return paint;
}
