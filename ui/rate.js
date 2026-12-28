import { BRAND, L, send, setHtml, STORE_REVIEW, storeOf } from './common.js';

const STAR = '<svg class="st" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.16l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93z"/></svg>';
const GITHUB = '<svg class="gh" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38v-1.49c-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48v2.2c0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>';
const CLOSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7m0-7l-7 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>';

/**
 * 顶栏的「觉得好用？」：商店五星和 GitHub Star 两个图标，加一个收起的 ×。
 * 点过任一个图标或 × 后存进设置（ratePrompted），稿件页和弹出小窗都不再显示。
 * shed：顶栏放不下时依次收起的元素；box 自己代表「只藏文字、留图标」。返回 render(settings)。
 */
export function mountAsk(box, shed = [box]) {
  const store = storeOf(chrome.runtime.getManifest().update_url, globalThis.navigator?.userAgent);
  const rate = store === 'edge' ? L('去 Edge 商店好评', 'Rate on Edge Add-ons') : L('去 Chrome 商店好评', 'Rate on the Chrome Web Store');
  const star = L('GitHub 点 Star', 'Star on GitHub');
  const hideLabel = L('不再显示', 'Hide');
  setHtml(box, `<span class="ask-q">${L('觉得好用？', 'Like it?')}</span>` +
    `<a class="ask-go" data-ask="store" href="${STORE_REVIEW[store]}" target="_blank" rel="noopener" title="${rate}" aria-label="${rate}"><img src="browsers/${store}.svg" alt=""><span class="stars">${STAR.repeat(5)}</span></a>` +
    `<a class="ask-go" data-ask="github" href="${BRAND.github}" target="_blank" rel="noopener" title="${star}" aria-label="${star}">${GITHUB}${STAR}</a>` +
    `<button type="button" class="ask-x" title="${hideLabel}" aria-label="${hideLabel}">${CLOSE}</button>`);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    box.hidden = true;
    fit(); // 收起后把为它让位的元素放回来
    send('ui:saveSettings', { patch: { ratePrompted: true } });
  };
  box.addEventListener('click', (e) => {
    const go = e.target.closest('a.ask-go');
    if (go) {
      // 弹出小窗打开新标签页时会关掉自己，先发出保存再开页
      e.preventDefault();
      dismiss();
      chrome.tabs.create({ url: go.href });
    } else if (e.target.closest('.ask-x')) dismiss();
  });
  box.addEventListener('auxclick', (e) => { if (e.button === 1 && e.target.closest('a.ask-go')) dismiss(); });

  // 顶栏放不下（换行变高或横向溢出）时按 shed 的顺序收起，收到不挤为止
  const step = (el, on) => el.classList.toggle(el === box ? 'compact' : 'shed', on);
  const fit = () => {
    const bar = box.parentElement;
    if (box.hidden || !bar) return shed.forEach((el) => step(el, false));
    shed.forEach((el) => step(el, true));
    const least = bar.offsetHeight;
    shed.forEach((el) => step(el, false));
    const fits = () => bar.offsetHeight <= least && bar.scrollWidth <= bar.clientWidth;
    const applied = [];
    for (const el of shed) {
      if (fits()) break;
      step(el, true);
      applied.push(el);
    }
    // 后面收起的腾出了地方，前面收起的能放回就放回（如英文小窗藏了副标题后，文字又放得下）
    for (const el of applied.slice(0, -1)) {
      step(el, false);
      if (!fits()) step(el, true);
    }
  };
  const doc = box.ownerDocument;
  doc.defaultView?.addEventListener('resize', fit);
  doc.fonts?.ready.then(fit);

  return function render(settings) {
    box.hidden = dismissed || !!settings?.ratePrompted;
    fit(); // 「几分钟前查询过」等文字会变长，每次重画都量一下
  };
}
