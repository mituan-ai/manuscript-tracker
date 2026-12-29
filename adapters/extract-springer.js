import { text } from './html.js';
import { failureOutline } from '../lib/report.js';

// 稿件详情页 /submission-details/<uuid>（第三方扩展实测的地址；列表页有稿件时的结构还没见过）
const SNAPP_DETAIL = /^\/submission-details\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

// 详情页里各节的标题：状态那句之后、或字段之间遇到它们就说明已经出了那一节
const SNAPP_SECTION = /^(current status|progress so far|your submission|news about|need help|last update)/i;
const ARIA_CURRENT = '[aria-current]:not([aria-current="false"]):not([aria-current=""])';

// 统一后台的状态和刊名与标题同级。入口可能带登录参数，仅用于区分同刊同题的卡片，不访问、不入库。
function snLinkPage(doc) {
  const cards = [];
  const samples = [];
  const list = 'ul.c-research-content-card-list';
  const articles = new Set(doc.querySelectorAll(list + ' > li > article.rp-c-research-content-card'));
  // 外层标签或类名也可能变了。检查未命中选择器的列表项，不把它们当成稿件。
  const matched = new Set([...articles].map((node) => node.parentElement));
  const unmatched = [...doc.querySelectorAll(list + ' > *')].filter((node) => !matched.has(node));
  let missed = 0;
  for (const node of [...articles, ...unmatched]) {
    const a = node.querySelector('h2 > a[href]') || node.querySelector('h2 > a');
    const heading = a?.parentElement || node.querySelector('h2');
    const journal = heading?.nextElementSibling;
    const status = journal?.nextElementSibling;
    const time = node.querySelector('time');
    const href = a?.getAttribute('href');
    const u = URL.canParse(href) ? new URL(href) : null;
    const validUrl = !!u && u.protocol === 'https:' && !u.port && !u.username && !u.password;
    const title = text(a) || text(heading);
    const venue = journal?.matches('span') && text(journal);
    const stage = status?.matches('div') && text(status);
    const article = articles.has(node);
    if (!article || !title || !venue || !stage) {
      missed++;
      if (samples.length < 5) samples.push({ article, title: !!text(heading), journal: !!venue, status: !!stage,
        href: !!href, validUrl, time: !!time, outline: failureOutline(node, 1200) });
      continue;
    }
    // 相对链接和未知协议不能说明来自哪套投稿系统。链接只参与区分同题卡片，不打开。
    const site = u && /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.hostname : '';
    cards.push({ title, venue, status: stage, site, validUrl, target: u?.href || href || '',
      updated: time?.getAttribute('datetime') || text(time) });
  }
  const label = [...doc.querySelectorAll('span')].map(text).find((t) => /^[\d,]+ submissions?$/i.test(t));
  const count = label ? parseInt(label.replaceAll(',', ''), 10) : null;
  const gap = count > cards.length + missed;
  return {
    login: !!doc.querySelector('#login-email, input[type="password"]'),
    empty: !articles.size && (!!doc.querySelector('.rp-c-research-content-empty-state--submissions') ||
      /no active submissions/i.test(text(doc.querySelector('[data-test="empty-state-message-heading"]')))),
    count,
    failure: missed || gap ? { count, parsed: cards.length, missed, samples,
      outline: gap ? failureOutline(doc.querySelector(list) || doc.querySelector('main') || doc.body, 2000) : '' } : null,
    cards,
  };
}

// 详情字段按截图所示的章节提取。只读本节，找不到就留空。
export function snappPage(doc, url) {
  const u = new URL(url);
  if (u.origin === 'https://link.springernature.com') return snLinkPage(doc);
  const details = new Map();
  for (const a of doc.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (!URL.canParse(href, url)) continue;
    const h = new URL(href, url);
    const m = h.origin === u.origin && SNAPP_DETAIL.exec(h.pathname);
    if (m && !details.has(m[1].toLowerCase())) details.set(m[1].toLowerCase(), h.origin + h.pathname);
  }
  // 按文档顺序的全部元素；leafAt(re)：文字匹配 re、自己没有子元素的第一个元素的位置
  const all = [...doc.body.querySelectorAll('*')];
  const leafAt = (re, from = 0) => all.findIndex((el, i) => i >= from && !el.children.length && re.test(text(el)));
  const after = (i, pick, stop = SNAPP_SECTION) => {
    for (let j = i + 1; j < all.length && j < i + 60; j++) {
      const t = text(all[j]);
      if (!all[j].children.length && stop.test(t)) return null;
      if (pick(all[j], t)) return all[j];
    }
    return null;
  };
  // 状态：CURRENT STATUS 之后、下一节之前的第一个标题（「Last update」那行跳过）
  const si = leafAt(/^current status$/i);
  const statusEl = si < 0 ? null : after(si, (el, t) => /^H[1-4]$/i.test(el.tagName) && t && !/^last update/i.test(t), /^(progress so far|your submission|news about|need help)/i);
  // 当前一步：Progress so far 之后最近的列表里带 aria-current 的一项；这一节只列走过的步骤，没有标记时取最后一项
  const pi = leafAt(/^progress so far$/i);
  const list = pi < 0 ? null : after(pi, (el) => /^(OL|UL)$/i.test(el.tagName), /^(your submission|need help)/i);
  const steps = list ? [...list.children].filter((li) => /^LI$/i.test(li.tagName)).map((li) => ({ text: text(li), current: li.matches(ARIA_CURRENT) || !!li.querySelector(ARIA_CURRENT) })) : [];
  const step = (steps.find((x) => x.current) || steps[steps.length - 1])?.text || null;
  // 字段：Your submission 之后，文字是「Title」或「Title:」的元素，取紧跟的那个元素（<th> 只配 <td>）
  const yi = leafAt(/^your submission$/i);
  const field = (re) => {
    if (yi < 0) return null;
    const label = after(yi, (el, t) => re.test(t) && !el.children.length, /^(need help)/i);
    const next = label?.nextElementSibling;
    if (!next || (/^TH$/i.test(label.tagName) && !/^TD$/i.test(next.tagName))) return null;
    const v = text(next);
    return v && v.length < 600 ? v : null;
  };
  const updated = /last update:?\s*(\d{1,2} [A-Za-z]+ \d{4})/i.exec(text(doc.body))?.[1] || null;
  const detail = SNAPP_DETAIL.exec(u.pathname);
  const status = text(statusEl) || null;
  const lists = doc.querySelectorAll('.c-submissions-list');
  return {
    login: /^idp[\w-]*\.springernature\.com$/i.test(u.hostname),
    list: lists.length > 0,
    // 只有一个列表、里面写着 No records found、也没有稿件链接，才算真的没有稿件
    empty: lists.length === 1 && /no records found/i.test(text(lists[0])) && !details.size,
    next: [...doc.querySelectorAll('a[rel~=next], [aria-label*="next page" i]')].length > 0,
    details: [...details.entries()].map(([id, href]) => ({ id, url: href })),
    detail: detail && (status || step) && {
      id: detail[1].toLowerCase(),
      status: status || step,
      step,
      updated,
      title: field(/^title:?$/i),
      type: field(/^(article )?type:?$/i),
      journal: field(/^journal:?$/i),
      manuscriptId: field(/^(submission|manuscript|reference)\s*(id|number|no\.?):?$/i),
    },
  };
}
