// WSL 调用 Windows geckodriver。默认用 FirefoxTest 下的稳定版，可用 FIREFOX_BIN、GECKODRIVER 指定 Windows 路径。
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createServer as secureServer } from 'node:https';
import { join, win32 } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { trackId, trackData, checkTracked, classicSample, checkClassic } from './offline/samples.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = (file, args) => execFileSync(file, args, { cwd: root, encoding: 'utf8' }).trim();
const ps = script => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script]);
const quote = s => "'" + s.replaceAll("'", "''") + "'";
const [home, temp] = ps('$env:USERPROFILE; $env:TEMP').split(/\r?\n/);
const binary = process.env.FIREFOX_BIN || win32.join(home, 'FirefoxTest', 'app', 'core', 'firefox.exe');
const driver = process.env.GECKODRIVER || win32.join(home, 'FirefoxTest', 'geckodriver.exe');
const zip = run('bash', ['scripts/package.sh', '--firefox']);
const manifest = JSON.parse(run('unzip', ['-p', zip, 'manifest.json']));
const id = manifest.browser_specific_settings.gecko.id;
const work = mkdtempSync(join(run('wslpath', ['-u', temp]), 'mt-offline-'));
const dir = run('wslpath', ['-w', work]);
const listen = server => new Promise((resolve, reject) => server.once('error', reject)
  .listen(0, '127.0.0.1', () => resolve(server.address().port)));

async function until(check, message, timeout = 15000, interval = 200) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await sleep(interval);
  } while (Date.now() < end);
  throw Error(message);
}

// 只为固定样本提供 HTTPS。代理没有转发路径，未匹配的 CONNECT 和普通 HTTP 一律拒绝。
const { origin, login, board, menu, form, list, page } = classicSample();
const track = 'https://tnlkuelk67.execute-api.us-east-1.amazonaws.com/tracker/' + trackId;
const routes = new Map([[track, JSON.stringify(trackData)], [login, form], [board, menu], [origin + 'local/list', list]]);
const reports = [], httpRequests = [];
const feedback = 'https://report.eonmaze.com/';
routes.set(feedback, JSON.stringify({ id: 'offline-id' }));
const hosts = [...new Set([...routes.keys()].map(url => new URL(url).hostname))];
const requests = [], missed = [];
function offlineProxy() {
  const key = join(work, 'key.pem'), cert = join(work, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=' + hosts.map(h => 'DNS:' + h).join(','), '-keyout', key, '-out', cert], { stdio: 'ignore' });
  const tls = secureServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const url = 'https://' + req.headers.host + req.url;
    if (url === feedback && req.method === 'POST') {
      let body = '';
      req.setEncoding('utf8').on('data', chunk => body += chunk).on('end', () => {
        reports.push(JSON.parse(body));
        res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }).end(routes.get(url));
      });
      return;
    }
    if (req.method !== 'GET' || !routes.has(url)) {
      missed.push(url);
      return res.writeHead(404).end();
    }
    requests.push(url);
    res.writeHead(200, { 'Content-Type': url === track ? 'application/json' : 'text/html; charset=utf-8' }).end(routes.get(url));
  });
  const server = createServer((req, res) => {
    if (req.headers.host === 'journals.example') httpRequests.push(req.url);
    res.writeHead(403).end();
  });
  server.on('connect', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    if (!hosts.some(h => req.url === h + ':443')) return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length) socket.unshift(head);
    tls.emit('connection', socket);
  });
  return server;
}

let proxy, port, child, session;
async function request(method, path, data) {
  const res = await fetch('http://127.0.0.1:' + port + path, {
    method, body: JSON.stringify(data), headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
  });
  const { value } = await res.json();
  if (!res.ok) throw Error(path + ': ' + value.message);
  return value;
}
const wd = (path, data) => request(data === undefined ? 'GET' : 'POST', '/session/' + session + '/' + path, data);
const js = (script, ...args) => wd('execute/sync', { script, args });
const send = (type, data = {}) => js("return browser.runtime.sendMessage({type:'ui:'+arguments[0], ...arguments[1]})", type, data);

async function start() {
  copyFileSync(zip, join(work, 'tracker.xpi'));
  proxy = offlineProxy();
  const local = await listen(proxy);
  // 让 Windows 分配空闲端口，避免与 WSL 镜像网络的端口占用冲突。
  child = spawn(run('wslpath', ['-u', driver]), ['--allow-system-access', '--host', '127.0.0.1',
    '--port', '0', '--profile-root', dir, '--log', 'info'], { stdio: ['ignore', 'pipe', 'inherit'] });
  child.stdout.setEncoding('utf8').on('data', chunk => {
    const address = /Listening on 127\.0\.0\.1:(\d+)/.exec(chunk);
    if (address) port = Number(address[1]);
  });
  await until(() => {
    if (child.exitCode !== null) throw Error('geckodriver 已退出 ' + child.exitCode);
    return port;
  }, 'geckodriver 未就绪');
  const prefs = {
    'network.proxy.type': 1, 'network.proxy.no_proxies_on': '', 'network.proxy.failover_direct': false,
    'network.proxy.http': '127.0.0.1', 'network.proxy.http_port': local,
    'network.proxy.ssl': '127.0.0.1', 'network.proxy.ssl_port': local,
    'network.dns.disablePrefetch': true, 'network.dns.forceResolve': '127.0.0.1', 'network.trr.mode': 5,
    'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false,
    'browser.shell.checkDefaultBrowser': false, 'app.update.auto': false, 'extensions.update.enabled': false,
    'browser.newtabpage.enabled': false, 'browser.startup.page': 0, 'browser.startup.homepage': 'about:blank',
    'datareporting.healthreport.uploadEnabled': false, 'dom.webnotifications.enabled': false,
  };
  const started = await request('POST', '/session', { capabilities: { alwaysMatch: {
    acceptInsecureCerts: true, 'moz:firefoxOptions': { binary, args: ['-headless', '-no-remote'], prefs },
  } } });
  session = started.sessionId;
  const caps = started.capabilities;
  assert.equal(caps['moz:headless'], true);
  console.log('Windows Firefox', caps.browserVersion, 'headless=true');
  assert.equal(await wd('moz/addon/install', { path: win32.join(dir, 'tracker.xpi'), temporary: true }), id);
  return until(async () => {
    for (const handle of await wd('window/handles')) {
      await wd('window', { handle });
      if (await js("return location.protocol==='moz-extension:' && location.pathname==='/ui/options.html' && location.hash==='#welcome' && !!document.querySelector('#footer .ver')")) return handle;
    }
  }, '未打开安装欢迎页');
}

async function feedbackConsent() {
  const types = ['technicalAndInteraction', 'personalCommunications'];
  const consent = () => js('return browser.permissions.getAll().then(p=>p.data_collection)');
  assert.ok(Array.isArray(await consent()));
  await js('return browser.permissions.remove({data_collection:arguments[0]})', types);
  assert.ok(!(await consent()).some(type => types.includes(type)));
  assert.ok((await send('openPanel', { hash: '#settings' })).ok);
  await js("document.querySelector('#sendReport').click()");
  await until(() => js("return !!document.querySelector('dialog [data-send]')"), '未打开反馈表单');
  await js("document.querySelector('dialog textarea').value='offline'; document.querySelector('dialog [type=checkbox]').checked=false");
  for (const allow of [false, true]) {
    const button = await wd('element', { using: 'css selector', value: 'dialog [data-send]' });
    await wd('element/' + button['element-6066-11e4-a52e-4f735466cecf'] + '/click', {});
    await wd('moz/context', { context: 'chrome' });
    try {
      await until(() => js(`const prompt = document.querySelector('#addon-webext-permissions-notification');
        if (!prompt?.getClientRects().length || prompt.button.disabled) return false;
        (arguments[0] ? prompt.button : prompt.secondaryButton).click();
        return true;`, allow), '未出现数据同意弹窗', 8000);
    } finally {
      await wd('moz/context', { context: 'content' });
    }
    if (!allow) {
      await until(() => js("return document.querySelector('dialog [role=alert]')?.textContent"), '拒绝后未提示');
      assert.equal(await js("return document.querySelector('dialog textarea').value"), 'offline');
      assert.ok(!(await consent()).some(type => types.includes(type)));
      assert.equal(reports.length, 0);
    }
  }
  await until(() => js("return document.querySelector('dialog code')?.textContent === 'offline-id'"), '反馈未送达本地模拟服务');
  assert.deepEqual((await consent()).filter(t => types.includes(t)).sort(), types.sort());
  assert.equal(reports.length, 1);
  assert.equal(reports[0].note, 'offline');
  assert.ok(!reports[0].logs);
  await js("document.querySelector('dialog').close()");
  console.log('✓ 原生数据同意弹窗拒绝后保留草稿、请求 0 次，重试授权后本地收到 1 条反馈');
}

async function httpPage(idle) {
  const site = 'http://journals.example/journalx_demo';
  const url = site + '/author/Author!disposing.action';
  const rows = [{ id: 'H-1', title: 'Demo', status: '初审' }];
  assert.ok((await send('webAdd', { url, journal: 'Offline Journal', rows })).ok);
  assert.ok((await send('refresh', { id: 'web' })).ok);
  const state = await idle();
  assert.equal(state.items['web:' + site + ':H-1'].status, '初审');
  assert.ok(!manifest.optional_host_permissions.includes('http://*/*'));
  assert.ok(!state.web.find(w => w.site === site).granted);
  assert.ok((await send('openPanel', { hash: '#accounts' })).ok);
  await until(() => js(`const row = document.querySelector('.web[data-site="' + arguments[0] + '"]');
    return row?.textContent.includes('HTTP') && !row.querySelector('[data-grant],[data-edit]');`, site), 'HTTP 网站仍可授权或填账号');
  assert.deepEqual(httpRequests, []);
  console.log('✓ HTTP 已打开页面保存 H-1 初审，手动刷新后对该站请求 0 次，无后台授权和代填入口');
}

async function smoke() {
  const panel = await start();
  const info = await js(`return (async()=>({
    version: browser.runtime.getManifest().version, install: (await browser.management.getSelf()).installType,
    store: document.querySelector('#ask [data-ask=store]').href,
    pin: document.querySelector('#pinHelp').textContent,
    label: document.querySelector('#footer .ver').textContent, title: await browser.action.getTitle({}),
    dev: browser.i18n.getMessage('devSuffix'), settingsHidden: document.querySelector('#openBgSetting').hidden
  }))()`);
  console.log('安装', info);
  assert.equal(info.version, manifest.version);
  assert.equal(info.install, 'development');
  assert.equal(new URL(info.store).hostname, 'addons.mozilla.org');
  assert.match(info.pin, /Pin to Toolbar|固定到工具栏/);
  assert.ok(info.title.endsWith(info.dev) && /dev|开发版/.test(info.label) && info.settingsHidden);
  await js('return browser.alarms.clearAll()');
  for (const hash of ['#settings', '#accounts', '#accounts']) {
    assert.ok((await send('openPanel', { hash })).ok);
    await until(() => js('return location.hash === arguments[0]', hash), '面板未切换到 ' + hash);
    assert.equal(await wd('window'), panel);
    assert.equal(await js("return browser.runtime.getContexts({contextTypes:['TAB']}).then(rows => rows.filter(c=>c.documentUrl?.startsWith(browser.runtime.getURL('ui/options.html'))).length)"), 1);
  }
  console.log('✓ 安装启动，跨页及同页复用 1 个面板');
  const idle = () => until(async () => {
    const state = await send('state');
    return !state.running.length && state;
  }, '查询未结束');
  await feedbackConsent();
  await httpPage(idle);
  assert.ok((await send('setElsevier', { text: trackId, append: true })).ok);
  const first = await idle();
  assert.equal(first.platforms.elsevier.status, 'ok', JSON.stringify(first.platforms.elsevier));
  checkTracked(first.items);
  assert.ok(requests.includes(track));
  console.log('✓ Elsevier 后台 fetch DEMO-123 Under Review');
  assert.ok((await send('webAdd', page)).ok);
  assert.ok((await send('refresh', { id: 'web' })).ok);
  const em = await idle();
  assert.equal(em.platforms.web.status, 'ok', JSON.stringify(em.platforms.web));
  checkClassic(em.items);
  assert.ok(requests.includes(board) && requests.includes(origin + 'local/list'));
  console.log('✓ 经典 EM 后台菜单与稿件列表 E-5 Submitted');

  const count = em.platforms.elsevier.checks.length;
  const before = requests.filter(u => u === track).length;
  await js("return browser.alarms.clearAll().then(()=>browser.alarms.create('soon:elsevier',{when: Date.now()+51000}))");
  // 从浏览器进程观察，不向休眠中的事件页发消息。
  await wd('moz/context', { context: 'chrome' });
  const background = () => js('return WebExtensionPolicy.getByID(arguments[0]).extension.backgroundState', id);
  try {
    await until(async () => await background() === 'stopped', '事件页未自然休眠', 46000, 1000);
    await until(async () => await background() === 'running', '闹钟未唤醒事件页', 65000, 500);
  } finally {
    await wd('moz/context', { context: 'content' });
  }
  await until(() => requests.filter(u => u === track).length > before, '唤醒后未收到请求');
  const after = await idle();
  assert.equal(after.platforms.elsevier.checks.length, count + 1);
  assert.equal(requests.filter(u => u === track).length, before + 1);
  assert.deepEqual(missed, []);
  assert.deepEqual(httpRequests, []);
  checkTracked(after.items);
  console.log(`✓ 事件页 stopped → running，soon:elsevier 检查历史 ${count} → ${count + 1}，本地请求 ${requests.length} 次`);
}

try {
  await smoke();
} finally {
  if (session) await request('DELETE', '/session/' + session).catch(e => console.error(e.message));
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit');
    // WSL 的子进程号与 Windows 不同，用本次唯一的配置目录核对驱动进程。
    ps(`Get-CimInstance Win32_Process -Filter "Name='geckodriver.exe'" |
      Where-Object { $_.CommandLine.Contains(${quote(dir)}) } |
      ForEach-Object { Stop-Process -Id $_.ProcessId }`);
    await exited;
  }
  proxy?.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
