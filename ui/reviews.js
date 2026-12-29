// 小窗审稿页。开关关闭时还原单段标题，保留投稿列表的节点和焦点。
import { $, L, esc, setHtml } from './common.js';

export function mountReviews(switcher) {
  const submissionTitle = [...switcher.children];

  function mountPages() {
    const paging = $('#paging').content.cloneNode(true);
    const pages = paging.querySelector('#pages'), tabs = [...paging.querySelectorAll('button')];
    tabs[0].append(...submissionTitle);
    switcher.append(...tabs);
    switcher.setAttribute('role', 'navigation');
    $('#summary').before(pages);
    pages.onscroll = () => switcher.style.setProperty('--progress', pages.scrollLeft / pages.clientWidth);
    $('#submissions').append(...document.querySelectorAll('body > :is(#summary, #ask, #alerts, #list)'));
    // 只让当前页决定弹窗高度，并把另一页移出键盘焦点顺序。
    const select = () => tabs.forEach((tab, i) => {
      const active = i === Math.round(pages.scrollLeft / pages.clientWidth);
      tab.setAttribute('aria-pressed', active);
      pages.children[i].inert = !active;
    });
    // 拖到一半停住时也会触发 scrollend，等松手后再调整高度。
    pages.onscrollend = () => { if (!pages.style.scrollSnapType) select(); };
    select();
    const slide = (i) => {
      const left = i * pages.clientWidth;
      if (pages.scrollLeft === left) select();
      pages.scrollTo({ left, behavior: 'smooth' });
    };
    tabs.forEach((tab, i) => {
      pages.children[i].setAttribute('aria-label', tab.innerText);
      tab.onclick = () => slide(i);
    });

    // 触控板用原生横滚。鼠标和触摸按这次拖动的方向翻页，避免反向滑动被上次的惯性带回。
    pages.ondragstart = () => false;
    pages.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const start = e.clientX, left = pages.scrollLeft;
      pages.onpointermove = (m) => {
        if (m.pointerId !== e.pointerId || m.buttons !== 1 || Math.abs(start - m.clientX) < 5) return;
        pages.setPointerCapture(m.pointerId); // 拖动后松手不打开稿件
        pages.style.scrollSnapType = 'none';
        pages.scrollLeft = left + start - m.clientX;
      };
      pages.onpointerup = pages.onpointercancel = (up) => {
        if (up.pointerId !== e.pointerId) return;
        pages.onpointermove = null;
        if (!pages.style.scrollSnapType) return;
        pages.style.scrollSnapType = '';
        const dx = up.type === 'pointerup' ? start - up.clientX : 0;
        slide(Math.abs(dx) > 40 ? Number(dx > 0) : Math.round(left / pages.clientWidth));
      };
    };
  }

  return function renderReviews(tasks) {
    const pages = $('#pages');
    if (!tasks) {
      if (!pages) return;
      switcher.replaceChildren(...submissionTitle);
      switcher.removeAttribute('role');
      switcher.style.removeProperty('--progress');
      pages.replaceWith(...$('#submissions').children);
      return;
    }
    if (!pages) mountPages();
    setHtml($('#reviews'), tasks.length ? `<section class="journal">${tasks.map((t) =>
      `<a class="ms" href="${esc(t.url)}" target="_blank" rel="noreferrer">
        <span class="${t.abbr ? 'abbr' : ''}" title="${esc(t.journal)}">${esc(t.abbr || t.journal)}</span>
        <span class="id">${esc(t.id)}</span><span>${t.revision ? L('再审', 'Re-review') : ''}</span>
        <span class="${t.overdue ? 'overdue' : t.soon ? 'soon' : ''}">${t.label}</span></a>`).join('')}</section>`
      : `<div class="empty small">${L('暂无审稿任务', 'No review tasks')}</div>`);
  };
}
