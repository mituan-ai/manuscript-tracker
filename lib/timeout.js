// 只限制等待时间。能取消的操作（如 IndexedDB 事务）由调用方负责中止。
export async function withTimeout(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new DOMException('Timed out', 'TimeoutError')), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}
