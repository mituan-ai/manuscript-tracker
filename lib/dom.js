// 事件页直接解析，service worker 借用 offscreen 文档。

import { B } from './i18n.js';
import { parseHtml } from './extract.js';

let creating = null;

async function ensureOffscreen() {
  const contexts = await chrome.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (contexts?.length) return;
  if (!chrome.offscreen?.createDocument)
    throw new Error(B('缺少 DOMParser 和 offscreen 文档', 'Neither DOMParser nor offscreen documents are available'));
  creating ||= chrome.offscreen
    .createDocument({ url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: '解析投稿平台返回的 HTML 页面' })
    .catch((e) => {
      if (!/single offscreen/i.test(String(e?.message))) throw e;
    })
    .finally(() => (creating = null));
  await creating;
}

/** @param {keyof typeof import('./extract.js').EXTRACTORS} name */
export async function extract(name, html, url) {
  let res;
  if (typeof DOMParser === 'function') res = parseHtml(name, html, url);
  else {
    await ensureOffscreen();
    res = await chrome.runtime.sendMessage({ target: 'offscreen', name, html, url });
  }
  if (!res?.ok) throw new Error(B(`解析失败（${name}）：${res?.error || '无响应'}`, `Parsing failed (${name}): ${res?.error || 'no response'}`));
  return res.data;
}
