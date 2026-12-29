// 解析与诊断共用字段名。第一组只捕获同行的值，诊断不能带出它。
export const DOVE_FIELDS = {
  subId: /^Sub ID\s*:?$/i,
  manuscriptId: /^(?:manuscript|submission|paper)\s*(?:id|number|no(?![a-z])\.?|#)\s*[:：]?\s*([\w./-]*)$/i,
  title: /^(?:manuscript|(?:(?:manuscript|article|submission|paper)\s+)?title)\s*(?:[:：]\s*(.*))?$/i,
  venue: /^journal(?: name| title)?\s*(?:[:：]\s*(.*))?$/i,
  submitted: /^(?:date submitted|date of submission|submit date|submission date|submitted(?: on)?)\s*(?:[:：]\s*(.*))?$/i,
  status: /^(?:current )?(?:(?:manuscript|submission|paper) )?status(?: code)?\s*(?:[:：]\s*(.*))?$/i,
};

const fields = [
  ...Object.values(DOVE_FIELDS),
  /^(?:(?:corresponding |first )?authors?|(?:article |manuscript |paper )?type|date|last updated|actions?)\s*(?:[:：]\s*(.*))?$/i,
  /^(?:(?:manuscript|submission|paper) )?(?:reference|ref\.?)(?: number| no\.?| id)?\s*[:：]?\s*(\d*)$/i,
];

export function isDoveField(value) {
  return fields.some((pattern) => pattern.test(value));
}

export function doveDiagnosticLabel(value) {
  if (value === '[link]') return value;
  if (typeof value !== 'string' || value.length > 40 || value.split(/\s+/).length > 4) return '[text]';
  return fields.some((pattern) => {
    const match = pattern.exec(value);
    return match && !match[1];
  }) ? value : '[text]';
}
