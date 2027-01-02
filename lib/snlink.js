import { isSubmitWeb } from './em-match.js';
import { clean } from './match-text.js';

// Springer Nature 统一后台无稿号。只忽略大小写和空白，不用重投判断里的相似标题。
export const snLinkIdentity = (it) => JSON.stringify([clean(it.venue), clean(it.title)]);
const isSnLink = (it) => it.platform === 'snapp' && it.key?.startsWith('snapp:link:');

// 两侧同刊同题都恰好一篇时，优先保留有详情的原投稿系统记录。保留两侧数据，断开其中一方后仍能显示。
export function snLinkPairs(items) {
  const pairs = new Map();
  if (!items.some(isSnLink)) return pairs;
  const cards = new Map(), originals = new Map();
  for (const it of items) {
    if (it.platform !== 'snapp' && it.platform !== 'aip' && it.platform !== 'web') continue;
    if (!clean(it.venue) || !clean(it.title) || /(?:…|\.\.\.)$/.test(clean(it.title))) continue;
    const card = isSnLink(it);
    let source = it.platform;
    if (card && it.site === 'submission.springernature.com') source = 'snapp';
    else if (card && /^mts-[a-z0-9-]+\.nature\.com$/.test(it.site)) source = 'aip';
    else if (card || it.platform === 'web') {
      // 经典 EM 也有 www2.cloud 等子域。卡片只给主机，文件夹站点还带刊代码。
      const host = card ? it.site : it.site?.split('/')[0];
      if (!/^(?:[a-z0-9-]+\.)*editorialmanager\.com$/i.test(host) || isSubmitWeb(it)) continue;
      source = 'web:' + host.toLowerCase().replace(/^www\.(editorialmanager\.com)$/, '$1');
    }
    const id = source + ':' + snLinkIdentity(it);
    const index = card ? cards : originals;
    index.set(id, index.has(id) ? null : it);
  }
  for (const [id, card] of cards) {
    const original = originals.get(id);
    if (card && original) pairs.set(card, original);
  }
  return pairs;
}
