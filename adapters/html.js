export const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
export const text = (el) => clean(el?.textContent);

/** 去掉元素里的链接后取文本（例如标题单元格里的 "View Submission"）。 */
export function textWithoutLinks(el) {
  if (!el) return '';
  const copy = el.cloneNode(true);
  for (const a of copy.querySelectorAll('a, script, style')) a.remove();
  return text(copy);
}

/** 按浏览器提交表单的规则收集字段（跳过按钮和未勾选的复选框）。 */
export function formPairs(form) {
  if (!form) return [];
  const els = form.elements?.length ? [...form.elements] : [...form.querySelectorAll('input, select, textarea')];
  const pairs = [];
  for (const el of els) {
    const name = el.getAttribute('name');
    if (!name) continue;
    const tag = el.tagName.toUpperCase();
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (['button', 'submit', 'image', 'reset', 'file'].includes(type) || tag === 'BUTTON') continue;
    if ((type === 'checkbox' || type === 'radio') && !el.hasAttribute('checked')) continue;
    let value;
    if (tag === 'SELECT') {
      const opt = el.querySelector('option[selected]') || el.querySelector('option');
      value = opt ? opt.getAttribute('value') ?? text(opt) : '';
    } else if (tag === 'TEXTAREA') value = el.textContent;
    else value = el.getAttribute('value') ?? '';
    pairs.push([name, value]);
  }
  return pairs;
}

export const absUrl = (href, base) => URL.canParse(href, base) ? new URL(href, base).href : href;

/** 表格的直接行（不含嵌套表格里的行）。 */
export function ownRows(table) {
  return [...table.querySelectorAll('tr')].filter((tr) => tr.closest('table') === table);
}
export const ownCells = (tr) => [...tr.children].filter((c) => /^(TD|TH)$/i.test(c.tagName));
