// 每个栏目独立计数。先登记本页所有编号（含草稿），再核对总数，避免重复页或空页冒充末页。
export function pagination(invalid) {
  const seen = new Set();
  let total, previous = 0;
  return {
    get offset() { return seen.size; },
    add(id) {
      if (seen.has(id)) throw invalid();
      seen.add(id);
    },
    complete(count) {
      total ??= count;
      if (!Number.isSafeInteger(total) || count !== total || seen.size > total ||
          (seen.size === previous && seen.size < total)) throw invalid();
      previous = seen.size;
      return seen.size === total;
    },
  };
}
