// AMO v5。默认只在发布子命令中读取密钥，官网只查公开条目。
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { AMO_SLUG, STORE_REVIEW } from './distribution.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFileSync(join(root, file), 'utf8');
const gecko = JSON.parse(read('scripts/firefox/overlay.json')).manifest.browser_specific_settings.gecko;
const version = JSON.parse(read('manifest.json')).version;
const api = 'https://addons.mozilla.org/api/v5/';
const addon = 'addons/addon/' + encodeURIComponent(gecko.id) + '/';
const home = 'https://tracker.eonmaze.com/';
const local = (en, zh) => ({ 'en-US': en, 'zh-CN': zh });
const privacy = local(home + 'privacy.html', home + 'zh/privacy.html');
const fail = message => { throw new Error('Firefox：' + message); };
const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');

function token({ AMO_API_KEY: iss, AMO_API_SECRET: secret }) {
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = base64({ alg: 'HS256', typ: 'JWT' }) + '.' + base64({ iss, jti: randomUUID(), iat, exp: iat + 60 });
  return unsigned + '.' + createHmac('sha256', secret).update(unsigned).digest('base64url');
}

function client(conf, fetcher) {
  return async (path, { method = 'GET', body, allow404 = false, auth = true } = {}) => {
    const url = new URL(path, api);
    // 翻页 URL 来自响应，不可把签名带到别的域名或重定向目标。
    if (!url.href.startsWith(api)) fail('无效的 AMO 地址');
    const headers = { Accept: 'application/json' };
    if (auth) headers.Authorization = 'JWT ' + token(conf);
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const response = await fetcher(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(45000) });
    if (allow404 && response.status === 404) return null;
    // 首次送审后，AMO 对未公开条目的匿名读取返回 401。作者请求仍需报告鉴权失败。
    if (!auth && response.status === 401) return null;
    if (!response.ok) {
      const error = await response.text();
      const reason = error.match(/version_exists|version_not_greater|duplicate_addon_id|listed_not_allowed/)?.[0];
      fail(`${method} ${url.pathname} HTTP ${response.status}${reason ? ' ' + reason : ''}`);
    }
    return response.json();
  };
}

const available = item => item?.guid === gecko.id && item.status === 'public' &&
  item.current_version?.file?.status === 'public' && !!item.current_version.file.url;

// slug 未定时保留“审核中”。只有正式条目与扩展 ID 对得上、有可下载的公开版本才显示按钮。
export async function publicStoreURL() {
  if (!AMO_SLUG) return '';
  const item = await client(null, fetch)(addon, { allow404: true, auth: false });
  if (!available(item)) return '';
  if (item.slug !== AMO_SLUG) fail('AMO 地址已变化，请核实 slug');
  return STORE_REVIEW.amo;
}

export function submissionMetadata() {
  const messages = locale => JSON.parse(read(`_locales/${locale}/messages.json`));
  const en = messages('en'), zh = messages('zh_CN');
  const listing = read('docs/promotion/商店文案.md').split('\n## Firefox\n')[1] || '';
  const descriptions = [...listing.matchAll(/^```text\n([\s\S]*?)\n```$/gm)].map(match => match[1]);
  const names = local(listing.match(/^\*\*Name\*\*[ \t　]+(.+)$/m)?.[1].trim(),
    listing.match(/^\*\*名称\*\*[ \t　]+(.+)$/m)?.[1].trim());
  if (!Object.values(names).every(Boolean) || descriptions.length !== 2 || ![en, zh].every(m => listing.includes(m.extDescription.message)))
    fail('请核对 Firefox 中英文商店文案与清单');
  const license = read('LICENSE');
  const name = license.match(/^# (PolyForm Strict License [\d.]+)$/m)?.[1];
  if (!name) fail('请核对自定义许可');
  return {
    listing: {
      default_locale: 'en-US', categories: { firefox: ['alerts-updates'] },
      name: names,
      summary: local(en.extDescription.message, zh.extDescription.message),
      description: local(descriptions[1], descriptions[0]),
      homepage: local(home, home + 'zh/'), support_email: local('mituan@eonmaze.com', 'mituan@eonmaze.com'),
    },
    fields: {
      approval_notes: read('docs/firefox-amo-notes.md').trim(),
      custom_license: { name: local(name, name), text: local(license, license) },
    },
  };
}

function checkedPackage() {
  const zip = execFileSync('bash', [join(root, 'scripts/package.sh'), '--firefox'], { encoding: 'utf8' }).trim();
  const dir = mkdtempSync(join(tmpdir(), 'mituan-amo-'));
  try {
    execFileSync('unzip', ['-q', zip, '-d', dir]);
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    if (!gecko.id || m.version !== version || 'key' in m || !isDeepStrictEqual(m.browser_specific_settings?.gecko, gecko) ||
        !gecko.data_collection_permissions?.required?.length || !gecko.data_collection_permissions?.optional?.length)
      fail('扩展包的版本、ID 或数据声明异常');
    const { summary } = JSON.parse(execFileSync('npx', ['--yes', 'web-ext@10.10.0', 'lint', '--source-dir', dir, '--output=json'],
      { cwd: root, encoding: 'utf8', timeout: 120000, stdio: ['ignore', 'pipe', 'inherit'] }));
    if (summary.errors) fail('web-ext lint 发现错误');
    console.log(`✓ Firefox：${basename(zip)}，v${m.version}，${gecko.id}，数据声明一致`);
    console.log(`✓ web-ext 10.10.0：${summary.errors} 错误，${summary.warnings} 警告`);
    return { bytes: readFileSync(zip), filename: basename(zip), ...submissionMetadata() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function inventory(call) {
  const published = await call(addon, { auth: false, allow404: true });
  const item = await call(addon, { allow404: true });
  if (!item && published) fail('无法读取作者条目');
  if (!item) return { versions: [] };
  if (item.guid !== gecko.id || !item.id) fail('条目 ID 不匹配');
  const versions = [], seen = new Set();
  let path = addon + 'versions/?filter=all_without_unlisted';
  while (path) {
    if (seen.has(path)) fail('版本列表重复翻页');
    seen.add(path);
    const page = await call(path);
    if (!Array.isArray(page.results)) fail('无法读取版本列表');
    versions.push(...page.results);
    path = page.next;
  }
  return { item, versions, current: available(published) ? published.current_version.version : null };
}

async function validate(call, uuid, item, attempts, delay) {
  const query = new URLSearchParams({ full_check: 'true' });
  if (item) query.set('addon', item.id);
  for (let i = 0; i < attempts; i++) {
    if (i) await sleep(delay);
    const result = await call('addons/upload/' + encodeURIComponent(uuid) + '/?' + query);
    if (!result.processed) continue;
    if (!result.valid) {
      const messages = result.validation?.messages || [];
      const codes = messages.filter(m => m.type === 'error' || m.id?.[0] === 'submission')
        .map(m => Array.isArray(m.id) ? m.id.join('/') : m.id).filter(Boolean);
      fail('上传校验失败：' + (codes.join('、') || '请到 AMO 查看校验报告'));
    }
    if (result.uuid !== uuid || result.channel !== 'listed' || result.version !== version || result.submitted !== false)
      fail('上传已提交或 UUID、渠道、版本不符，未创建版本');
    return;
  }
  fail('校验超时，下次沿用已记录的上传');
}

async function privacyPolicy(call) {
  const path = addon + 'eula_policy/';
  await call(path, { method: 'PATCH', body: { privacy_policy: privacy } });
  const actual = (await call(path + '?show_source=true')).privacy_policy;
  if (!Object.entries(privacy).every(([lang, url]) => actual?.[lang] === url)) fail('隐私政策回读不一致');
}

export async function publishFirefox(conf, { check, status, stateDir, fetcher = fetch, packageFile = checkedPackage,
  attempts = 120, delay = 5000 }) {
  const pkg = status ? null : packageFile();
  if (pkg) {
    for (const [locale, name] of Object.entries(pkg.listing.name)) {
      if ([...name].length > 50) fail(`${locale} 商店名称不能超过 50 个字符`);
    }
    if ([...pkg.fields.approval_notes].length > 3000) fail('审核说明不能超过 3000 个字符');
  }
  const call = client(conf, fetcher);
  const profile = await call('accounts/profile/');
  if (!profile?.id) fail('无法验证开发者身份');
  console.log('✓ Firefox：AMO 开发者身份验证成功');
  if (check) return;
  const { item, versions, current } = await inventory(call);
  const existing = versions.find(v => v.version === version);
  console.log(item ? `Firefox：公开版 ${current || '无'}，本版 ${existing?.file?.status || '无'}` : 'Firefox：尚无条目');
  if (status) return;

  // 每个版本只认一份包。远端请求结果不明时保留记录，重跑先对账，不自动补发 POST。
  const file = join(stateDir, 'amo-' + gecko.id + '-' + version + '.json');
  const digest = createHash('sha256').update(pkg.bytes).digest('hex');
  let record = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  if (record && record.digest !== digest) fail('同一版本已有不同包，未重复上传');
  function save(patch) {
    Object.assign(record, patch);
    writeFileSync(file + '.tmp', JSON.stringify(record) + '\n', { mode: 0o600 });
    renameSync(file + '.tmp', file);
  }
  if (existing || current === version) {
    if (record?.first && !record.privacy && ['creating', 'created'].includes(record.stage)) {
      await privacyPolicy(call);
      save({ privacy: true, stage: 'created' });
    }
    console.log('✓ Firefox：本版已存在，未重复创建');
    return;
  }
  if (item && (item.is_disabled || item.status !== 'public' || !current ||
      versions.some(v => v.file?.status === 'unreviewed'))) fail('上一版未上架或条目不可用，停止提交');
  if (record && (record.stage !== 'uploaded' || record.first !== !item)) fail('上次请求结果尚待核实，请先查 --status');
  if (!record) {
    record = { version, digest, first: !item, stage: 'uploading' };
    writeFileSync(file, JSON.stringify(record) + '\n', { mode: 0o600, flag: 'wx' });
    const form = new FormData();
    form.append('channel', 'listed');
    form.append('upload', new Blob([pkg.bytes], { type: 'application/zip' }), pkg.filename);
    const result = await call('addons/upload/', { method: 'POST', body: form });
    if (!result.uuid) fail('上传未返回 UUID');
    save({ uuid: result.uuid, stage: 'uploaded' });
  }
  await validate(call, record.uuid, item, attempts, delay);
  const data = { ...pkg.fields, upload: record.uuid };
  if (item) {
    const release = 'https://github.com/mituan-ai/manuscript-tracker/releases/tag/v' + version;
    data.release_notes = local(`Release notes for v${version} — ${release}`, `v${version} 更新说明见 ${release}`);
  }
  save({ stage: 'creating' });
  const response = await call(item ? addon + 'versions/' : 'addons/addon/', {
    method: 'POST', body: item ? data : { ...pkg.listing, version: data },
  });
  const submitted = item ? response : response.version;
  if (submitted?.version !== version || (!item && response.guid !== gecko.id)) fail('返回的条目或版本不一致，请核对 AMO');
  save({ stage: 'created', versionId: submitted.id, status: submitted.file?.status });
  if (!item) {
    await privacyPolicy(call);
    save({ privacy: true });
  }
  console.log(`✓ Firefox：v${version} 已提交，公开状态请用 --firefox --status 查询`);
}
