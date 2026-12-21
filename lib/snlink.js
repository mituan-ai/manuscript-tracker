// Springer Nature 统一后台无稿号。只忽略大小写和空白，不用重投判断里的相似标题。
const clean = (s) => typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() : '';
export const snLinkIdentity = (it) => JSON.stringify([clean(it.venue), clean(it.title)]);
export const isSnLink = (it) => it.platform === 'snapp' && it.key?.startsWith('snapp:link:');

// 两侧同刊同题都恰好一篇时，优先保留有详情的原投稿系统记录。保留两侧数据，断开其中一方后仍能显示。
export function snLinkPairs(items) {
  const pairs = new Map();
  if (!items.some(isSnLink)) return pairs;
  const cards = new Map(), originals = new Map();
  for (const it of items) {
    if (it.platform !== 'snapp' && it.platform !== 'aip') continue;
    if (!clean(it.venue) || !clean(it.title) || /(?:…|\.\.\.)$/.test(clean(it.title))) continue;
    const card = isSnLink(it);
    let platform = it.platform;
    if (card) {
      if (it.site === 'submission.springernature.com') platform = 'snapp';
      else if (/^mts-[a-z0-9-]+\.nature\.com$/.test(it.site)) platform = 'aip';
      else continue;
    }
    const id = platform + ':' + snLinkIdentity(it);
    const index = card ? cards : originals;
    index.set(id, index.has(id) ? null : it);
  }
  for (const [id, card] of cards) {
    const original = originals.get(id);
    if (card && original) pairs.set(card, original);
  }
  return pairs;
}
