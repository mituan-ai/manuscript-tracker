import assert from 'node:assert/strict';

export async function editManuscript({ p, open, base, ctx }) {
  const key = 'scholarone:demo:MM-2026-0123';
  const saved = await p.evaluate(async (key) => {
    const before = localStorage.getItem('mt-lang');
    localStorage.setItem('mt-lang', 'zh');
    await chrome.storage.local.set({ items: { [key]: {
      key, platform: 'scholarone', venue: 'IEEE Transactions on Multimedia', manuscriptId: 'MM-2026-0123',
      title: 'Acoustic scene recognition in urban environments', status: 'Under Review',
      url: 'https://example.org/paper', submittedAt: Date.now() - 86400000 * 20, lastSeenAt: Date.now(),
    } } });
    return before;
  }, key);
  await p.reload();
  await open('manuscripts');
  const requests = [];
  await p.route('https://report.eonmaze.com/**', async (route) => {
    requests.push(JSON.parse(route.request().postData()));
    await route.fulfill({ json: { id: 'offline' } });
  });
  const shot = async (name) => {
    if (process.env.EDIT_SHOTS) await p.screenshot({ path: `${process.env.EDIT_SHOTS}/${name}.png` });
  };
  await p.locator('.ms').click();
  const edit = p.locator('.detail [data-edit-item]');
  await edit.waitFor();
  await shot('entry');
  await edit.click();
  const dialog = p.locator('dialog[open]');
  const field = (name) => dialog.locator(`[name="${name}"]`);
  assert.equal(await dialog.locator('input, textarea, select').count(), 3);
  const journal = 'Journal of Acoustic Research', title = 'Acoustic scene recognition in cities';
  await field('title').fill(title);
  await field('venue').fill(journal);
  const save = async (abbr) => {
    await field('abbr').fill(abbr);
    await dialog.locator('[type=submit]').click();
    await field('title').waitFor({ state: 'hidden' });
  };
  await field('abbr').fill('JAR');
  await shot('edit');
  await save('JAR');
  await dialog.locator('[data-share]').waitFor();
  await shot('share');
  assert.deepEqual(requests, []);
  await dialog.locator('[data-close]').click();
  await p.locator('.journal .abbr', { hasText: 'JAR' }).waitFor();
  assert.equal(await p.innerText('.ms .t'), title);
  assert.equal(await p.innerText('.journal h3'), journal);
  const popup = await ctx.newPage();
  await popup.goto(base + 'popup.html');
  await popup.locator('.journal .abbr', { hasText: 'JAR' }).waitFor({ timeout: 6000 });
  assert.equal(await popup.innerText('.ms .t'), title);
  await popup.close();
  await edit.click();
  await save('JAR2');
  await dialog.locator('[data-share]').waitFor();
  await p.keyboard.press('Escape');
  await edit.click();
  await save('JAR');
  assert.equal(await dialog.count(), 0);
  await edit.click();
  await save('JAR3');
  assert.deepEqual(requests, []);
  await dialog.locator('[data-share]').click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(requests, [{ journal, abbr: 'JAR3' }]);
  await edit.click();
  await field('title').fill('');
  await field('venue').fill('');
  await save('');
  await p.locator('.journal .abbr', { hasText: 'TMM' }).waitFor();
  assert.equal(await p.innerText('.journal h3'), 'IEEE Transactions on Multimedia');
  const viewport = p.viewportSize();
  await p.setViewportSize({ width: 390, height: 720 });
  await p.emulateMedia({ colorScheme: 'dark' });
  await p.evaluate(() => localStorage.setItem('mt-lang', 'en'));
  await p.reload();
  await p.locator('.ms').click();
  assert.equal(await edit.innerText(), 'Edit');
  await edit.click();
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
  await shot('edit-en');
  await save('JAR4');
  await dialog.locator('[data-share]').waitFor();
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth));
  await shot('share-en');
  await p.keyboard.press('Escape');
  assert.equal(requests.length, 1);
  await p.setViewportSize(viewport);
  await p.emulateMedia({ colorScheme: null });
  await p.unroute('https://report.eonmaze.com/**');
  await p.evaluate(async (saved) => {
    if (saved) localStorage.setItem('mt-lang', saved);
    else localStorage.removeItem('mt-lang');
    await chrome.storage.local.remove(['items', 'journalAbbrs', 'askedAbbrs']);
  }, saved);
  await p.reload();
  await open('settings');
  console.log('稿件编辑、弹窗显示、拒绝、关闭、同组合免打扰和仅发送期刊名与简称通过');
}
