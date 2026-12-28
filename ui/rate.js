import { BRAND, L, send, setHtml, STORE_REVIEW, storeOf } from './common.js';

const STAR = '<svg class="st" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.16l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93z"/></svg>';
const GITHUB = '<svg class="gh" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.49c-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
// GitHub 页面 Star 按钮里的 octicon star-16（空心，灰色），和 GitHub 标志等大，不和商店的小金星混
const OCTICON_STAR = '<svg class="gst" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Zm0 2.445L6.615 5.5a.75.75 0 0 1-.564.41l-3.097.45 2.24 2.184a.75.75 0 0 1 .216.664l-.528 3.084 2.769-1.456a.75.75 0 0 1 .698 0l2.77 1.456-.53-3.084a.75.75 0 0 1 .216-.664l2.24-2.183-3.096-.45a.75.75 0 0 1-.564-.41L8 2.694Z"/></svg>';
const CLOSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>';

/**
 * 「觉得好用？请您 [商店五星] [GitHub Star] 支持！ ×」：小窗放在统计那行，稿件页放在筛选页签那行。
 * 点了商店只藏商店图标（ratedStore），点了 GitHub 只藏 GitHub 图标（starredGithub）；
 * 两个都点过或点了 ×（ratePrompted）整句收起。状态存在设置里，小窗和稿件页共用。
 * inline(el) 把元素放进行内并返回同一行最前面的元素；放不下时 below(el) 把它整块挪到下一行（文字不藏）。
 * 返回 render(settings)，页面每次重画那一行后调用。
 */
const FLAG = { store: 'ratedStore', github: 'starredGithub' };

export function mountAsk(box, { inline, below }) {
  const store = storeOf(chrome.runtime.getManifest().update_url, globalThis.navigator?.userAgent);
  const rate = store === 'edge' ? L('去 Edge 商店好评', 'Rate on Edge Add-ons') : L('去 Chrome 商店好评', 'Rate on the Chrome Web Store');
  const star = L('GitHub 点 Star', 'Star on GitHub');
  const hideLabel = L('不再显示', 'Hide');
  setHtml(box, `<span class="ask-q">${L('觉得好用？请您', 'Like it? Please')}</span>` +
    `<a class="ask-go" data-ask="store" href="${STORE_REVIEW[store]}" target="_blank" rel="noopener" title="${rate}" aria-label="${rate}"><img src="browsers/${store}.svg" alt=""><span class="stars">${STAR.repeat(5)}</span></a>` +
    `<a class="ask-go" data-ask="github" href="${BRAND.github}" target="_blank" rel="noopener" title="${star}" aria-label="${star}">${GITHUB}${OCTICON_STAR}</a>` +
    `<span class="ask-q">${L('支持！', 'support us!')}</span>` +
    `<button type="button" class="ask-x" title="${hideLabel}" aria-label="${hideLabel}">${CLOSE}</button>`);

  // 本页已点的先记在这里，等保存回来前重画也不会冒出来
  const local = {};
  let last = {};
  const save = (patch) => {
    Object.assign(local, patch);
    render(last);
    send('ui:saveSettings', { patch });
  };
  box.addEventListener('click', (e) => {
    const go = e.target.closest('a.ask-go');
    if (go) {
      // 弹出小窗打开新标签页时会关掉自己：先发出保存，再用 chrome.tabs.create 开页
      e.preventDefault();
      save({ [FLAG[go.dataset.ask]]: true });
      chrome.tabs.create({ url: go.href });
    } else if (e.target.closest('.ask-x')) save({ ratePrompted: true });
  });
  box.addEventListener('auxclick', (e) => {
    const go = e.button === 1 && e.target.closest('a.ask-go');
    if (go) save({ [FLAG[go.dataset.ask]]: true });
  });

  // 不挪动正在显示的这一块（重画时挪动节点会吞掉按下和松开之间的点击），用一个看不见的副本试放进行内
  const place = () => {
    if (box.hidden) return;
    const ghost = box.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.classList.remove('own-row');
    ghost.style.visibility = 'hidden';
    const display = box.style.display;
    box.style.display = 'none';
    const ref = inline(ghost);
    let fits = false;
    if (ref) {
      const row = ghost.parentElement;
      fits = ghost.getBoundingClientRect().top < ref.getBoundingClientRect().bottom - 1 && row.scrollWidth <= row.clientWidth;
    }
    const spot = ghost.nextSibling, parent = ghost.parentElement;
    ghost.remove();
    box.style.display = display;
    if (!ref) return;
    if (fits) {
      if (box.parentElement !== parent || box.nextSibling !== spot) parent.insertBefore(box, spot);
      box.classList.remove('own-row');
    } else if (!box.classList.contains('own-row')) {
      below(box);
      box.classList.add('own-row');
    }
  };
  const doc = box.ownerDocument;
  doc.defaultView?.addEventListener('resize', place);
  doc.fonts?.ready.then(place);

  function render(settings = {}) {
    last = settings;
    const done = (key) => !!(local[key] || settings[key]);
    box.querySelector('[data-ask="store"]').hidden = done('ratedStore');
    box.querySelector('[data-ask="github"]').hidden = done('starredGithub');
    box.hidden = done('ratePrompted') || (done('ratedStore') && done('starredGithub'));
    place();
  }
  return render;
}
