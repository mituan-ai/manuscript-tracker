// 诊断报告：用户在弹窗或设置里点「发送」才发到 report.eonmaze.com（deploy/report.py），发之前先给用户看全文。
// 页面只留结构：脚本、样式、图片和表单值去掉，网址去掉查询参数；稿件标题、作者、长段文字、问候语换成占位符，邮箱和长数字串打码。
// 表头、状态这类短词保留，用来看清为什么没认出来。

export const REPORT_URL = 'https://report.eonmaze.com/';

const DROP = 'script, style, noscript, template, svg, img, picture, video, audio, canvas, iframe, frame, object, embed, link, meta, base';
const KEEP_ATTRS = new Set(['id', 'class', 'href', 'action', 'name', 'type', 'role', 'colspan', 'rowspan', 'for']);
const MASK_HEAD = /title|author|name|e-?mail|标题|题目|作者|姓名|邮箱/i;
const KEEP_HEAD = /journal|status|期刊|状态/i;
const GREETING = /^(dear|hi|hello|welcome)\b|欢迎|您好|你好|^(dr|prof)\.?\s/i;
const MAX_PAGE = 200_000;

/** 邮箱换成 [email]，4 位以上的数字换成同样长度的 0（稿件编号、电话；短计数和日期里的月日保留）。 */
export const maskText = (s = '') => s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]').replace(/\d{4,}/g, (d) => '0'.repeat(d.length));

const tooLong = (s) => s.length > 60 || s.split(/\s+/).length > 6 || (s.match(/[一-鿿]/g) || []).length > 15;
const maskLine = (s) => (tooLong(s) ? '[text]' : GREETING.test(s) ? '[greeting]' : maskText(s));
const stripUrl = (v) => maskText(v.replace(/[?#].*$/, ''));

/** 表格里「标题」「作者」这类列：整列换成 [masked]。 */
function maskColumns(root) {
  for (const table of root.querySelectorAll('table')) {
    const rows = [...table.querySelectorAll('tr')];
    const head = rows.find((r) => r.querySelector('th')) || rows[0];
    if (!head) continue;
    const cols = [...head.children].flatMap((c, i) => (MASK_HEAD.test(c.textContent) && !KEEP_HEAD.test(c.textContent) ? [i] : []));
    for (const r of rows) if (r !== head) for (const i of cols) if (r.children[i]) r.children[i].textContent = '[masked]';
  }
}

function clean(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 8) child.remove();
    else if (child.nodeType === 3) {
      const s = child.textContent.trim();
      if (s && !/^\[(masked|text|greeting)\]$/.test(s)) child.textContent = maskLine(s.replace(/\s+/g, ' '));
    } else if (child.nodeType === 1) {
      for (const { name, value } of [...child.attributes]) {
        if (!KEEP_ATTRS.has(name)) child.removeAttribute(name);
        else child.setAttribute(name, name === 'href' || name === 'action' ? stripUrl(value) : maskText(value));
      }
      clean(child);
    }
  }
}

/** 页面去掉隐私后的结构。doc 是解析出来的副本，会被改动。 */
export function redactPage(doc, url) {
  doc.querySelectorAll(DROP).forEach((el) => el.remove());
  const root = doc.body || doc.documentElement;
  maskColumns(root);
  clean(root);
  const html = root.innerHTML.replace(/>\s+</g, '><');
  return { url: stripUrl(url), title: maskLine((doc.title || '').trim()), html: html.length > MAX_PAGE ? `${html.slice(0, MAX_PAGE)}…` : html };
}

/** 发送，返回报告编号。按 text/plain 发，服务器不用处理跨域预检。 */
export async function sendReport(report) {
  const res = await fetch(REPORT_URL, { method: 'POST', body: JSON.stringify(report) });
  const { id } = await res.json();
  if (!res.ok || !id) throw new Error(`HTTP ${res.status}`);
  return id;
}
