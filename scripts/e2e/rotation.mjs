import assert from 'node:assert/strict';

export async function cookiesRoundTrip(p) {
  await namedCookies(p);
  const results = await p.evaluate(async () => {
    const hosts = ['ieee.submission.researchexchange.com', 'ieee-rex.scienceconnect.io', 'www.ieee.org', 'services10.ieee.org', 'mc.manuscriptcentral.com'];
    const url = 'https://' + hosts[0] + '/demo';
    const settings = [
      { url, name: 'sid', value: 'first', path: '/', secure: true, httpOnly: true, sameSite: 'strict' },
      { url, name: 'sid', value: 'second', path: '/demo', secure: true, sameSite: 'lax', expirationDate: Math.floor(Date.now() / 1000) + 600 },
      { url, name: 'partition', value: 'third', secure: true, sameSite: 'no_restriction', partitionKey: { topLevelSite: 'https://ieee.org', hasCrossSiteAncestor: true } },
      { url: 'https://mc.manuscriptcentral.com/', domain: '.manuscriptcentral.com', name: 'shared', value: 'fourth', secure: true },
      { url: 'https://services10.ieee.org/', name: 'shared', value: 'fifth', secure: true },
      { url: 'https://ieee-rex.scienceconnect.io/', name: 'other', value: 'sixth', secure: true },
    ];
    const hidden = [{ url, name: 'insecure', value: 'unlisted' },
      { url: 'https://www.ieee.org/', domain: '.ieee.org', name: 'parent', value: 'unlisted', secure: true }];
    for (const s of hidden) await chrome.cookies.set(s);
    const blind = (await chrome.cookies.getAll({ partitionKey: {} })).filter((c) => c.value === 'unlisted').length;
    const list = async () => (await chrome.cookies.getAll({ partitionKey: {} }))
      .filter((c) => settings.some((x) => x.name === c.name)).sort((a, b) => a.value.localeCompare(b.value));
    for (const s of settings) await chrome.cookies.set(s);
    const before = await list();
    const { withCookies } = await import('../lib/rotation.js');
    const checks = [];
    for (const fail of [false, true]) {
      let cleared, verified = false;
      const read = async () => {
        cleared = (await list()).length;
        await chrome.cookies.set({ url, name: 'temp', value: 'temporary', secure: true });
        if (fail) throw Error('interrupted');
        return 'done';
      };
      const result = await withCookies(hosts, read, async () => (verified = true)).catch((e) => e.message);
      const after = await list();
      checks.push({ cleared, verified, result, after, temp: await chrome.cookies.get({ url, name: 'temp' }) });
    }
    const present = await Promise.all(hidden.map(({ url, name }) => chrome.cookies.get({ url, name })));
    for (const s of [...settings, ...hidden]) await chrome.cookies.set({ ...s, expirationDate: 1 });
    return { before, checks, blind, present };
  });
  assert.equal(results.before.length, 6);
  assert.equal(results.blind, 0);
  assert.ok(results.present.every((c) => c?.value === 'unlisted'));
  for (const [i, c] of results.checks.entries()) {
    assert.equal(c.cleared, 0);
    assert.equal(c.result, i ? 'interrupted' : 'done');
    assert.equal(c.verified, true);
    assert.deepEqual(c.after, results.before);
    assert.equal(c.temp, null);
  }
  console.log('✓ 离线浏览器 6 个可见 Cookie，含同名不同路径、父域和分区，成功和中断均逐项还原，非 Secure 和 IEEE 父域 2 个不可枚举');
}

async function namedCookies(p) {
  const results = await p.evaluate(async () => {
    const { EM_HOSTS, withCookies } = await import('../lib/rotation.js');
    const scholar = 'mc.manuscriptcentral.com';
    const menu = 'https://www.editorialmanager.com/Demo/AuthorMainMenu.aspx';
    const samples = [
      { url: 'https://' + scholar + '/', name: 'SESSION', httpOnly: true },
      { url: 'https://' + scholar + '/', name: 'AWSALB', expirationDate: Math.floor(Date.now() / 1000) + 600 },
      { url: menu, domain: '.editorialmanager.com', name: 'EMSessionID', path: '/Demo/' },
      { url: 'https://id.editorialmanager.com/', domain: '.editorialmanager.com', name: 'EMIdentity', httpOnly: true },
      { url: 'https://www.editorialmanager.com/', name: 'csrfToken' },
      { url: 'https://core.submit.editorialmanager.com/', name: 'CurrentLang' },
    ];
    const list = () => Promise.all(samples.map(({ url, name }) => chrome.cookies.get({ url, name, partitionKey: {} })));
    const fill = (value) => Promise.all(samples.map((s) => chrome.cookies.set({ ...s, secure: false, value })));
    await fill('original');
    const before = await list();
    const listed = (await chrome.cookies.getAll({ partitionKey: {} })).filter((c) => c.value === 'original');
    const checks = [];
    for (const fail of [false, true]) {
      let cleared;
      const result = await withCookies([scholar, ...EM_HOSTS], async () => {
        cleared = (await list()).every((c) => !c);
        await fill('temporary');
        if (fail) throw Error('interrupted');
        return 'done';
      }, async () => (await list()).every((c) => c?.value === 'original'), menu).catch((e) => e.message);
      checks.push({ result, cleared, after: await list() });
    }
    for (const s of samples) await chrome.cookies.set({ ...s, value: '', expirationDate: 1 });
    return { listed, before, checks };
  });
  assert.equal(results.listed.length, 0);
  assert.ok(results.before.every((c) => c?.secure === false && c.value === 'original'));
  for (const [i, c] of results.checks.entries()) {
    assert.equal(c.result, i ? 'interrupted' : 'done');
    assert.equal(c.cleared, true);
    assert.deepEqual(c.after, results.before);
  }
  console.log('✓ ScholarOne 和经典 EM 按名补取 6 个不可枚举的非 Secure Cookie，成功和中断均逐项还原');
}
