// 由 build-site.sh 调用。每个网址只输出一种语言，英文用原网址，中文用 /zh/。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';

const root = new URL('../', import.meta.url);
const out = new URL('dist/site/', root);
const origin = 'https://tracker.eonmaze.com';
const sitemap = [];
mkdirSync(new URL('zh/', out), { recursive: true });

// 详解只写两份 article。沿用总页的顶栏、页脚和安装入口。
const guides = readdirSync(out).filter(name => /^status-[a-z0-9-]+\.html$/.test(name)).sort();
const template = readFileSync(new URL('status.html', out), 'utf8');
for (const file of ['index.html', 'privacy.html', 'status.html', ...guides]) {
  const guide = guides.includes(file);
  const content = readFileSync(new URL(file, out), 'utf8');
  const source = (guide ? template : content).replace(/<!--[\s\S]*?-->/g, '');
  // 总页新增链接时不改动旧文章的日期。新建未提交的详解仅在本地预览时用当天日期。
  const committed = execFileSync('git', ['log', '-1', '--format=%cs', '--', 'site/' + file], { cwd: root, encoding: 'utf8' }).trim();
  const lastmod = !committed && guide ? new Date().toISOString().slice(0, 10) : committed;
  if (!lastmod) throw new Error('没有找到源码提交日期：site/' + file);
  const path = file === 'index.html' ? '' : file;
  const en = origin + '/' + path;
  const zh = origin + '/zh/' + path;
  const alternates = Object.entries({ en, 'zh-CN': zh, 'x-default': en })
    .map(([lang, url]) => `rel="alternate" hreflang="${lang}" href="${url}"`);

  for (const url of [en, zh]) {
    const { document } = parseHTML(source);
    const html = document.documentElement;
    const desc = document.querySelector('meta[name="description"]');
    if (!document.title || !desc?.content || !html.dataset.titleZh || !html.dataset.descriptionZh) {
      throw new Error('缺少中英文标题或简介：site/' + file);
    }
    if (url === zh) {
      html.lang = 'zh-CN';
      html.dataset.lang = 'zh';
      document.title = html.dataset.titleZh;
      desc.content = html.dataset.descriptionZh;
      document.querySelector('.brand').setAttribute('aria-label', 'mituan 投稿追踪');
      document.querySelector('.logos')?.setAttribute('aria-label', '支持的出版社与投稿平台');
      document.querySelector('.browsers')?.setAttribute('aria-label', '选择浏览器');
    }
    if (guide) {
      const main = document.querySelector('main');
      const summary = main.querySelector('.summary');
      main.innerHTML = content;
      main.prepend(Object.assign(document.createElement('a'), {
        href: 'status.html', textContent: url === zh ? '← 投稿状态解读' : '← All submission statuses',
      }));
      main.append(summary);
      main.classList.add('guide');
    }
    delete html.dataset.titleZh;
    delete html.dataset.descriptionZh;
    for (const el of document.querySelectorAll('[data-l]')) {
      if (el.dataset.l !== html.dataset.lang) el.remove();
    }
    if (document.querySelectorAll('h1').length !== 1) throw new Error('页面应只有一个 h1：' + url);
    if (guide) {
      const article = document.querySelector('article');
      const heading = article?.querySelector('h1')?.textContent.trim();
      const lead = article?.querySelector('p')?.textContent.trim();
      if (article?.dataset.l !== html.dataset.lang || !heading || !lead || !article.querySelector('h2')) {
        throw new Error('详解页缺少正文或语言不符：' + url);
      }
      document.title = heading + ' · mituan';
      desc.content = lead;
    }
    if (file === 'status.html' || guide) {
      const data = {
        '@context': 'https://schema.org', '@type': 'Article', url, inLanguage: html.lang,
        headline: document.querySelector('h1').textContent.trim(), description: desc.content,
        author: { '@type': 'Organization', name: 'mituan', url: origin + '/' },
        dateModified: lastmod,
      };
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify(data).replaceAll('<', '\\u003c');
      document.head.append(script);
    }
    desc.insertAdjacentHTML('afterend', `
  <meta property="og:title" content="">
  <meta property="og:description" content="">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${origin}/icon-128.png">
  <link rel="canonical" href="${url}">
  ${alternates.map((attrs) => `<link ${attrs}>`).join('\n  ')}`);
    document.querySelector('meta[property="og:title"]').content = document.title;
    document.querySelector('meta[property="og:description"]').content = desc.content;
    if (!path) {
      const shot = document.getElementById('welcomeShot');
      if (url === zh) {
        shot.src = 'img/install/welcome-edge.webp';
        shot.alt = '安装后的欢迎页，可选择期刊类型并连接投稿账号';
      }
      const app = {
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: url === zh ? 'mituan 投稿追踪' : 'mituan Manuscript Tracker',
        applicationCategory: 'BrowserApplication',
        softwareRequirements: url === zh ? 'Microsoft Edge、Google Chrome、Firefox 桌面版（140 及以上）或其他 Chromium 浏览器' : 'Microsoft Edge, Google Chrome, Firefox Desktop (140 or later), or another Chromium browser',
        offers: { '@type': 'Offer', price: 0, priceCurrency: 'CNY' },
        url,
      };
      document.head.insertAdjacentHTML('beforeend', `  <script type="application/ld+json">${JSON.stringify(app)}</script>\n`);
    }
    document.head.insertAdjacentHTML('beforeend', '  <script defer src="stats.js"></script>\n');
    // 资源共用根目录，页间链接和锚点保持相对路径，中文页自然留在 /zh/。
    for (const el of document.querySelectorAll('script[src], link[rel="stylesheet"], link[rel="icon"], img[src], use[href]')) {
      const attr = el.hasAttribute('src') ? 'src' : 'href';
      const name = el.getAttribute(attr);
      if (/^(?:[a-z]+:|[/#])/.test(name)) continue;
      let src = '/' + name;
      // 样式和脚本加内容指纹，避免新页面配上旧缓存。
      if (/\.(js|css)$/.test(name)) {
        const hash = createHash('sha256').update(readFileSync(new URL(name, out))).digest('hex').slice(0, 8);
        src += '?v=' + hash;
      }
      el.setAttribute(attr, src);
    }
    writeFileSync(new URL((url === zh ? 'zh/' : '') + file, out), document.toString());
    sitemap.push(`  <url>
    <loc>${url}</loc>
    <lastmod>${lastmod}</lastmod>
    ${alternates.map((attrs) => `<xhtml:link ${attrs} />`).join('\n    ')}
  </url>`);
  }
}
writeFileSync(new URL('sitemap.xml', out), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemap.join('\n')}
</urlset>
`);
