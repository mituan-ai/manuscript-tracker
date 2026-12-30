// npm run build:site 后运行。加 --live 时用同一套检查验收官网。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { DOMParser, parseHTML } from 'linkedom';

const out = new URL('../dist/site/', import.meta.url);
const base = 'https://tracker.eonmaze.com/';
const live = process.argv.includes('--live');
function read(path) {
  if (!live) {
    const file = !path || path.endsWith('/') ? path + 'index.html' : path;
    return readFileSync(new URL(file, out), 'utf8');
  }
  const response = execFileSync('curl', ['-fsS', '--max-time', '25', '-w', '%{http_code}', base + path], { encoding: 'utf8' });
  assert.equal(response.slice(-3), '200', path);
  return response.slice(0, -3);
}

const guides = readdirSync(new URL('../site/', import.meta.url)).filter(file => file.startsWith('status-') && file.endsWith('.html')).sort();
const map = new DOMParser().parseFromString(read('sitemap.xml'), 'text/xml');
const entries = new Map();
for (const node of map.querySelectorAll('url')) {
  const url = node.querySelector('loc').textContent;
  assert(!entries.has(url), '重复 URL ' + url);
  entries.set(url, node);
}
const titles = new Set(), descriptions = new Set();
for (const file of ['', 'privacy.html', 'status.html', ...guides]) {
  const en = base + file, zh = base + 'zh/' + file;
  for (const [lang, url] of Object.entries({ en, 'zh-CN': zh })) {
    const entry = entries.get(url);
    assert(entry, 'sitemap 缺少 ' + url);
    const { document } = parseHTML(read(url.slice(base.length)));
    assert.equal(document.documentElement.lang, lang, url);
    assert.equal(document.querySelectorAll('h1').length, 1, url);
    assert.equal(document.querySelector('link[rel="canonical"]')?.href, url, url);
    for (const [code, target] of Object.entries({ en, 'zh-CN': zh, 'x-default': en })) {
      for (const root of [entry, document]) {
        assert.equal(root.querySelector('[hreflang="' + code + '"]')?.getAttribute('href'), target, url);
      }
    }
    const desc = document.querySelector('meta[name="description"]')?.content;
    assert(document.title && !titles.has(document.title) && desc && !descriptions.has(desc), url);
    titles.add(document.title);
    descriptions.add(desc);
    if (!file.startsWith('status')) continue;
    const data = JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent);
    assert.equal(data['@type'], 'Article', url);
    assert.equal(data.url, url);
    assert.equal(data.inLanguage, lang, url);
    assert.equal(data.headline, document.querySelector('h1').textContent.trim(), url);
    assert.equal(data.description, desc, url);
    assert.equal(data.dateModified, entry.querySelector('lastmod').textContent, url);
    assert(document.querySelector('main .summary a[href="./#install"]'), url);
    if (file === 'status.html') {
      assert.deepEqual([...document.querySelectorAll('.guide-links a')].map(a => a.getAttribute('href')).sort(), guides, url);
    } else {
      assert.equal(document.querySelectorAll('article').length, 1, url);
      assert(document.querySelector('article .sources a[href^="https://"]'), url);
      assert(document.querySelector('main a[href="status.html"]'), url);
    }
    for (const a of document.querySelectorAll('main a[href]')) {
      const target = new URL(a.getAttribute('href'), url);
      target.hash = '';
      if (target.origin === new URL(base).origin) assert(entries.has(target.href), target.href);
    }
  }
}
assert.equal(entries.size, titles.size);
console.log((live ? '线上' : '本地') + '核验完成，' + guides.length + ' 篇双语详解，sitemap 共 ' + entries.size + ' 个网址');
