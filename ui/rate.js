import { BRAND, L, esc, rateUrl, send, setHtml, STORE_REVIEW } from './common.js';

const STAR = '<svg class="star" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.16l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93z"/></svg>';

const storeLabel = (url) => url === STORE_REVIEW.edge ? L('去 Edge 商店好评', 'Rate on Edge Add-ons') : L('去 Chrome 商店好评', 'Rate on the Chrome Web Store');

/** 当前安装来自哪家商店的评分页；开发版按浏览器判断。 */
export function storeReview(updateUrl, ua = globalThis.navigator?.userAgent || '') {
  const edge = updateUrl ? /microsoft|edge/.test(updateUrl) : /Edg\//.test(ua);
  return STORE_REVIEW[edge ? 'edge' : 'chrome'];
}

/** 商店好评和 GitHub Star 两个按钮。 */
export const askButtons = (url, size = '') =>
  `<a class="button primary ${size}" href="${esc(url)}" target="_blank" rel="noopener" data-rate>${STAR}${storeLabel(url)}</a>` +
  `<a class="button ${size}" href="${esc(BRAND.github)}" target="_blank" rel="noopener" data-rate>${STAR}${L('GitHub 点 Star', 'Star on GitHub')}</a>`;

/** 设置页常驻的一行。 */
export function renderAskRow(box) {
  setHtml(box, `<div class="txt"><b>${L('觉得好用？请给个好评或 Star', 'Like it? Rate it or star it')}</b></div><div class="acts">${askButtons(storeReview(chrome.runtime.getManifest().update_url), 'sm')}</div>`);
}

/** 稿件页顶部的邀请。点击后先收起，避免等待保存时被其他存储变化重新画出来。 */
export function bindRate(box) {
  let dismissed = false;
  let midnight;
  function dismiss() {
    dismissed = true;
    box.hidden = true;
    clearTimeout(midnight);
    send('ui:saveSettings', { patch: { ratePrompted: true } });
  }
  box.addEventListener('click', (e) => { if (e.target.closest('[data-rate]')) dismiss(); });
  box.addEventListener('auxclick', (e) => { if (e.button === 1 && e.target.closest('a')) dismiss(); });

  return function renderRate(state, issues) {
    clearTimeout(midnight);
    const now = Date.now();
    const url = !dismissed && rateUrl(state, chrome.runtime.getManifest().update_url, now, issues);
    box.hidden = !url;
    if (!url) return;
    setHtml(box, `${STAR}<div class="txt"><b>${L('觉得好用？请给个好评或 Star', 'Like it? Rate it or star it')}</b><span>${L('能帮更多同行找到它', 'Helps other researchers find it')}</span></div>` +
      `<div class="acts">${askButtons(url)}<button type="button" class="ghost" data-rate>${L('不再提示', 'Don’t ask again')}</button></div>`);
    const day = new Date(now).toDateString();
    const days = state.rate?.days || [];
    if (!days.includes(day)) {
      // 后台写入期间也可能重绘或跨过零点，当前面板先记住今天。
      state.rate = { ...state.rate, days: [...days, day] };
      send('ui:rateShown', { day });
    }

    // 面板可能一直开着。按本机的下一个零点重算，切到其他页签后不计天数。
    midnight = setTimeout(() => {
      if (!box.closest('[hidden]')) renderRate(state, issues);
    }, new Date(now).setHours(24, 0, 0, 0) - now);
  };
}
