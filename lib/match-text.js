// 跨来源匹配时只忽略大小写和空白。
export const clean = (s) => typeof s === 'string' ? s.trim().replace(/\s+/g, ' ').toLowerCase() : '';
