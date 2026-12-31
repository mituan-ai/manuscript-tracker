// 通知、查询、外观、导出与备份、反馈和本机数据。
import { $, L, loc, esc, send, toast, setHtml, readLocal, toMarkdown, BRAND, currentLangPref, setLangPref,
  currentTheme, setTheme, THEME_TITLE } from './common.js';
import { state } from './panel.js';
import { browserHelp } from '../lib/distribution.js';
import { openReport, showReceipts } from './feedback.js';
import { dressSelect } from './select.js';
import { deleteVaultDatabase } from '../lib/vault.js';
import { withTimeout } from '../lib/timeout.js';
import { DEFAULT_SETTINGS, INTERVALS } from '../lib/store.js';
import { PHONE_NAMES, barkKey, ntfyTopic, pushPermission, sendPushResult, sendWeChatTest } from '../lib/push.js';
import { qrSvg } from '../lib/qrcode.js';
import { MIN_PASSWORD } from '../lib/backup.js';

const freqLabel = (m) => m < 60 ? L(`每 ${m} 分钟`, `Every ${m} minutes`)
  : L(`每 ${m / 60} 小时`, m === 60 ? 'Every hour' : `Every ${m / 60} hours`);

let selects;

export function renderSettings() {
  const removed = state?.removedItems || [];
  const box = $('#removedItems');
  box.hidden = !removed.length;
  const n = removed.length;
  setHtml(box, !n ? '' : `<summary>${L(`已移除 ${n} 篇 · 恢复`, `${n} removed · Restore`)}</summary>` +
    removed.map((it) => `<div class="set"><div class="txt">${esc([it.venue, it.manuscriptId, it.edits?.title || it.title].filter(Boolean).join(' · ') || (it.key.startsWith('emsubmit:') ? L('（无标题）', '(Untitled)') : it.key))}</div>
      <button class="sm" data-restore="${esc(it.key)}">${L('恢复', 'Restore')}</button></div>`).join(''));
  const s = state?.settings || DEFAULT_SETTINGS;
  $('#vaultWarning').hidden = !state?.vaultError;
  $('#copyMd').disabled = $('#downloadMd').disabled = !state || state.storageErrors?.includes('items');
  $('#backupExport').disabled = !!state?.vaultError;
  $('#notify').checked = s.notify;
  renderPush();
  $('#capture').checked = s.captureLogins;
  $('#reviews').checked = s.reviews;
  setHtml($('#freq'), INTERVALS.map((m) => `<option value="${m}">${freqLabel(m)}</option>`).join(''));
  $('#freq').value = String(s.interval);
  setHtml($('#theme'), ['system', 'light', 'dark'].map((v) => `<option value="${v}">${THEME_TITLE[v]}</option>`).join(''));
  $('#theme').value = currentTheme();
  setHtml($('#lang'), [['auto', L('跟随系统', 'System')], ['zh', '中文'], ['en', 'English']].map(([v, t]) => `<option value="${v}">${t}</option>`).join(''));
  $('#lang').value = currentLangPref();
  for (const paint of selects) paint();
}

async function saveSetting(patch, result) {
  const r = await send('ui:saveSettings', { patch });
  if (!r?.ok) {
    if (result) flashPush(result, L('保存失败', 'Save failed'));
    else toast(L('保存失败', 'Save failed'));
    return renderSettings();
  }
  if (state) state.settings = { ...DEFAULT_SETTINGS, ...r.settings };
  if (result) renderPush();
  else toast(L('已保存', 'Saved'));
  return true;
}

export async function renderLogs() {
  const { logs = [] } = await readLocal('logs').catch(() => ({}));
  $('#logs').innerHTML =
    logs
      .slice(-200)
      .reverse()
      .map((l) => `<div class="${l.level === 'error' ? 'err' : ''}">${esc(new Date(l.at).toLocaleString())}  [${esc(loc(l.source))}] ${esc(loc(l.msg))}</div>`)
      .join('') || L('暂无', 'No entries');
}

const pushOn = $('#pushOn'), wechatResult = $('#wechatResult');
const accessNeeded = L('请允许访问后重试', 'Allow access and try again');
const testResult = (sent) => sent ? L('测试消息已发送', 'Test sent') : L('测试消息未能发送', 'Test didn’t send');
let wechatLink;

export function updatePush(changes) {
  if (changes.wechatLink) {
    wechatLink = changes.wechatLink.newValue;
    return renderPush();
  }
  if (state && changes.settings?.newValue?.push) {
    state.settings = changes.settings.newValue;
    renderPush();
  }
}

function flashPush(result, message) {
  clearTimeout(result.timer);
  result.textContent = message;
  if (message) result.timer = setTimeout(() => {
    result.textContent = '';
    renderPush();
  }, 4000);
}

function renderPush() {
  const { push: { on, key }, phones } = state?.settings || DEFAULT_SETTINGS;
  const manual = on && !key && wechatLink === 'manual';
  const waiting = on && !key && wechatLink === 'waiting';
  pushOn.disabled = !state;
  pushOn.checked = !!(on && (key || manual || waiting));
  if (on && key && !$('#view-settings').hidden && (wechatLink === 'sent' || wechatLink === 'failed')) {
    flashPush(wechatResult, wechatLink === 'sent' ? L('已绑定，测试消息已发送', 'Linked. Test message sent')
      : L('已绑定，测试消息未能发送', 'Linked, but the test didn’t send'));
    wechatLink = undefined;
    chrome.storage.session.remove('wechatLink');
  }
  $('#wechatText').textContent = waiting ? L('用微信扫描新页面上的二维码', 'Scan the code on the new page with WeChat') : manual ? L('自动绑定失败', 'Automatic linking failed') : '';
  $('#wechatCancel').hidden = !waiting && !manual;
  $('#wechatActions').hidden = !on || !key || !!wechatResult.textContent;
  $('#sendKey').hidden = !manual;

  for (const [kind, render] of Object.entries(phoneRows)) render(phones[kind]);
}

function initWeChat() {
  chrome.storage.session.get('wechatLink').then((data) => {
    wechatLink = data.wechatLink;
    renderPush();
  });
  pushOn.addEventListener('change', async () => {
    flashPush(wechatResult, '');
    if (!pushOn.checked || state.settings.push.key) return saveSetting({ push: { on: pushOn.checked } }, wechatResult);
    const granted = await chrome.permissions.request({ origins: ['https://sct.ftqq.com/*', 'https://sctapi.ftqq.com/*'] }).catch(() => false);
    if (!granted) {
      flashPush(wechatResult, accessNeeded);
      return renderPush();
    }
    await send('ui:linkWeChat');
  });
  const unlinkPush = () => saveSetting({ push: { on: false, key: '' } }, wechatResult);
  $('#wechatCancel button').textContent = L('取消', 'Cancel');
  $('#wechatCancel button').addEventListener('click', unlinkPush);
  $('#sendKey').addEventListener('paste', (e) => {
    e.preventDefault();
    const key = e.clipboardData.getData('text').trim();
    if (/^SCT\S+$/.test(key)) send('ui:linkWeChat', { key });
  });
  $('#unlinkPush').textContent = L('解除绑定', 'Unlink');
  $('#unlinkPush').addEventListener('click', unlinkPush);
  $('#testLinked').textContent = L('发送测试', 'Send test');
  $('#testLinked').addEventListener('click', async (e) => {
    const { push } = state.settings;
    e.target.disabled = true;
    const sent = await sendWeChatTest(push);
    e.target.disabled = false;
    if (pushOn.checked && state?.settings.push.key === push.key) {
      flashPush(wechatResult, testResult(sent));
      renderPush();
    }
  });
}

const phoneRows = {};
const guides = {
  bark: {
    service: 'Bark',
    hint: L('扫码安装 Bark，粘贴 App 首页的推送地址', 'Scan to install Bark, then paste the push URL from its home screen.'),
    read: barkKey, error: L('没有找到 Bark 地址', 'No Bark address found'),
  },
  ntfy: {
    service: 'ntfy',
    hint: L('在 ntfy 中点 +，输入下方订阅名（可扫码复制），再点', 'Tap + in ntfy, enter the topic below or scan to copy it, then click'),
  },
};

function initPhone(kind, { service, hint, read, error }) {
  const name = loc(PHONE_NAMES[kind]);
  const row = document.createElement('div');
  row.className = 'set push-row';
  row.innerHTML = `
    <div class="txt">
      <div class="push-title">
        <b>${name}</b>
        <button class="link" aria-label="${L('关于', 'About ')}${name}" aria-describedby="${kind}Tip">ⓘ</button>
        <div class="push-tip" id="${kind}Tip" role="tooltip">${service}</div>
      </div>
      <div class="small muted" id="${kind}Status" aria-live="polite">
        <span class="push-result"></span>
        <button class="link cancel" hidden>${L('取消', 'Cancel')}</button>
        <span class="push-actions" hidden><button class="link test">${L('发送测试', 'Send test')}</button> · <button class="link unlink">${L('解除绑定', 'Unlink')}</button></span>
      </div>
    </div>
    <label class="switch"><input type="checkbox" id="${kind}On" aria-label="${name}" aria-describedby="${kind}Status" disabled><i></i></label>
    <div class="push-guide small" hidden></div>`;
  $('#pushList').append(row);
  const toggle = $('.switch input', row), result = $('.push-result', row), guide = $('.push-guide', row);
  const cancel = $('.cancel', row), actions = $('.push-actions', row), test = $('.test', row);
  const save = (channel) => saveSetting({ phones: { [kind]: channel } }, result);
  let retrying = false;

  phoneRows[kind] = (channel) => {
    if (channel?.key) guide.hidden = true;
    toggle.disabled = !state;
    toggle.checked = (!guide.hidden && !retrying) || !!channel?.on;
    cancel.hidden = guide.hidden;
    actions.hidden = !channel?.on || !!result.textContent;
  };

  async function testChannel(setup) {
    const channel = state.settings.phones[kind];
    test.disabled = true;
    const { sent, invalidAddress } = await sendPushResult({ kind, ...channel }, L('测试推送', 'Test push'), BRAND.name);
    test.disabled = false;
    if (toggle.checked && state?.settings.phones[kind]?.key === channel.key) {
      if (setup && invalidAddress) {
        if (await save({ on: false, key: '' })) start(loc(invalidAddress));
        return;
      }
      flashPush(result, setup && sent ? L('已设置，测试消息已发送', 'Set up. Test sent') : testResult(sent));
      renderPush();
    }
  }

  async function finish(key) {
    if (await save({ on: true, key })) {
      guide.replaceChildren();
      await testChannel(true);
    }
  }

  function start(retryHint) {
    retrying = !!retryHint;
    const topic = kind === 'ntfy' ? ntfyTopic() : '';
    // ntfy App 没有扫码入口，相机和微信扫出 ntfy:// 也打不开订阅；二维码只放订阅名，手机扫出来即可复制。
    const qr = topic || (kind === 'bark' ? 'https://apps.apple.com/app/id1403753865' : '');
    guide.innerHTML = (qr ? qrSvg(qr) : '') + (topic
      ? `<div>${hint} <button class="link done">${L('完成', 'Done')}</button><code>${topic}</code></div>`
      : `<div><span aria-live="polite" id="${kind}Hint">${retryHint || hint}</span><input type="password" autocomplete="off" aria-label="${name}" aria-describedby="${kind}Hint"></div>`);
    guide.hidden = false;
    renderPush();
    if (topic) {
      $('.done', guide).onclick = () => finish(topic);
    } else {
      const input = $('input', guide);
      input.focus();
      input.onpaste = (e) => {
        e.preventDefault();
        const key = read(e.clipboardData.getData('text'));
        if (key) finish(key);
        else $('span', guide).textContent = error;
      };
    }
  }

  function closeGuide() {
    guide.hidden = true;
    guide.replaceChildren();
    renderPush();
  }
  toggle.onchange = async () => {
    flashPush(result, '');
    const channel = state.settings.phones[kind];
    if (channel?.key) return save({ ...channel, on: toggle.checked });
    if (!toggle.checked) return closeGuide();
    const granted = await chrome.permissions.request(pushPermission(kind)).catch(() => false);
    if (granted) return start();
    flashPush(result, accessNeeded);
    renderPush();
  };
  cancel.onclick = closeGuide;
  test.onclick = () => testChannel(false);
  $('.unlink', row).onclick = () => save({ on: false, key: '' });
}

function download(text, type, name, extension) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const date = new Date().toISOString().slice(0, 10);
  Object.assign(document.createElement('a'), { href: url, download: `${name}-${date}.${extension}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

// ───────── 备份与恢复：导出要设两次密码；恢复先选文件，再输入密码 ─────────
const backupForm = $('#backupForm');
let backupText = null; // 选好的备份文件内容（恢复时）
function openBackupForm(mode) {
  const f = backupForm;
  f.dataset.mode = mode;
  f.reset();
  const exp = mode === 'export';
  $('#backupHint').hidden = !exp;
  $('#backupHint').textContent = exp
    ? L(`至少 ${MIN_PASSWORD} 位，忘记无法找回`, `At least ${MIN_PASSWORD} characters. Lost passwords can’t be recovered.`)
    : '';
  f.elements.password.placeholder = L('备份密码', 'Backup password');
  f.elements.confirm.hidden = !exp;
  f.elements.confirm.required = exp;
  f.elements.confirm.placeholder = L('再输入一次', 'Repeat the password');
  $('#backupGo').textContent = exp ? L('导出', 'Export') : L('恢复', 'Restore');
  f.hidden = false;
  f.elements.password.focus();
}
function closeBackupForm() {
  backupForm.hidden = true;
  backupForm.reset();
  backupText = null;
}

async function submitBackup(render) {
  const { password, confirm: repeat } = backupForm.elements;
  if (backupForm.dataset.mode === 'export') {
    if (password.value.length < MIN_PASSWORD) return toast(L(`备份密码至少 ${MIN_PASSWORD} 位`, `The backup password needs at least ${MIN_PASSWORD} characters`));
    if (password.value !== repeat.value) return toast(L('两次输入的密码不一样', 'The passwords do not match'));
    const r = await send('ui:exportBackup', { password: password.value });
    if (!r?.ok) return toast(L('没能导出备份', 'Could not export the backup'));
    download(r.text, 'application/json', `mituan-${L('备份', 'backup')}`, 'json');
    closeBackupForm();
    return toast(L('备份已下载', 'Backup downloaded'));
  }
  if (state?.vaultError && !confirm(L('本机账号库无法读取。用此备份替换账号库？', 'Replace the unreadable account vault with this backup?'))) return;
  const r = await send('ui:importBackup', { text: backupText, password: password.value, replace: !!state?.vaultError });
  if (!r?.ok)
    return toast(
      r?.code === 'bad-password' ? L('请检查备份密码和文件', 'Check the backup password and file')
      : r?.code === 'bad-file' ? L('文件无效，请选择 mituan 备份', 'Invalid file. Choose a mituan backup.')
      : L('没能恢复备份', 'Could not restore the backup'),
    );
  closeBackupForm();
  const parts = [
    r.scriptError && L('请重启浏览器以恢复网站自动更新', 'Restart the browser to restore automatic site updates'),
    r.accounts && L(`${r.accounts} 个账号`, `${r.accounts} account${r.accounts === 1 ? '' : 's'}`),
    r.links && L(`${r.links} 个追踪链接或稿件号`, `${r.links} tracking link${r.links === 1 ? '' : 's'} or ID${r.links === 1 ? '' : 's'}`),
    r.platforms.length && L(`${r.platforms.join('、')} 的连接`, `the ${r.platforms.join(', ')} connection${r.platforms.length === 1 ? '' : 's'}`),
    r.pages && L(`${r.pages} 个网站`, `${r.pages} site${r.pages === 1 ? '' : 's'}`),
    r.items && L(`${r.items} 条稿件记录`, `${r.items} manuscript record${r.items === 1 ? '' : 's'}`),
  ].filter(Boolean);
  toast(L(`已恢复：${parts.join('、') || '没有新内容'}。正在查询…`, `Restored: ${parts.join(', ') || 'nothing new'}. Checking now…`));
  render();
  // 恢复的界面语言：切换要刷新页面，等提示看完
  if (r.lang && r.lang !== currentLangPref()) setTimeout(() => setLangPref(r.lang), 1500);
}

const refreshReceipts = async () => {
  const data = await readLocal('receipts').catch(() => ({}));
  $('#receipts').hidden = !data.receipts?.length;
};

async function clearAll() {
  if (!confirm(L('确定删除本机保存的全部账号、稿件记录和日志？此操作不能撤销。', 'Delete all accounts, manuscript records and logs stored on this device? This cannot be undone.'))) return;
  $('#clearAll').disabled = true;
  try {
    // 正常时让后台中止查询、关闭标签页、收回权限。读失败时绕过消息和可能已挂起的写队列。
    if (state && !state.storageErrors?.length && !state.vaultError && (await send('ui:clearAll'))?.ok) return;
    await withTimeout(Promise.all([
      chrome.storage.local.clear(), chrome.storage.session.clear(), deleteVaultDatabase(),
    ]), 6000);
    chrome.runtime.reload();
  } catch {
    toast(L('没有清除完，请再点一次', "Couldn't clear everything; try again"));
  } finally {
    $('#clearAll').disabled = false;
  }
}

function initUpdateCheck(dev) {
  const button = $('#checkUpdate'), result = $('#updateResult');
  const unsupported = L('当前浏览器不支持检查更新', 'Update checks aren’t supported.');
  $('#extensionVersion').textContent = L('扩展版本', 'Extension version') + ' v' + chrome.runtime.getManifest().version;
  button.textContent = L('检查更新', 'Check for updates');
  let ready;
  function downloaded(version) {
    if (!version || dev || !chrome.runtime.reload) return;
    ready = version;
    result.textContent = L(`v${version} 已下载`, `v${version} downloaded`);
    button.textContent = L('重新加载并更新', 'Reload to update');
    button.disabled = false;
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session') downloaded(changes.pendingUpdate?.newValue);
  });
  chrome.storage.session.get('pendingUpdate').then(({ pendingUpdate }) => {
    if (!ready) downloaded(pendingUpdate);
  }).catch(() => {});
  button.onclick = async () => {
    if (ready) {
      button.disabled = true;
      const r = await send('ui:reloadForUpdate').catch(() => null);
      if (!r?.ok) {
        result.textContent = L('更新失败，请稍后再试', 'Couldn’t update. Try again later.');
        button.disabled = false;
      } else if (r.waiting) {
        result.textContent = L('当前查询结束后自动更新', 'The update will install when checks finish.');
      }
      return;
    }
    if (dev) {
      result.textContent = L('开发版请手动更新', 'Update this developer copy manually.');
      return;
    }
    if (!chrome.runtime.requestUpdateCheck || !chrome.runtime.reload) {
      result.textContent = unsupported;
      return;
    }
    button.disabled = true;
    result.textContent = L('正在检查…', 'Checking…');
    try {
      const { status, version } = await chrome.runtime.requestUpdateCheck();
      if (ready) return;
      if (status === 'update_available') {
        const v = version ? ` v${version}` : '';
        result.textContent = L(`发现新版本${v}，下载完成后可更新`, `${version ? 'v' + version : 'Update'} found. You can update once the download finishes.`);
      } else if (status === 'no_update') {
        result.textContent = L('未发现更新', 'No updates found.');
      } else if (status === 'throttled') {
        result.textContent = L('检查过于频繁，请稍后再试', 'Too many checks. Try again later.');
      } else {
        result.textContent = unsupported;
      }
    } catch {
      if (!ready) result.textContent = L('检查失败，请稍后再试', 'Couldn’t check for updates. Try again later.');
    } finally {
      if (!ready) button.disabled = false;
    }
  };
}

export function initSettings(render, dev) {
  initUpdateCheck(dev);
  $('#notify').addEventListener('change', (e) => saveSetting({ notify: e.target.checked }, $('#notifyResult')));
  initWeChat();
  for (const [kind, guide] of Object.entries(guides)) initPhone(kind, guide);
  $('#capture').addEventListener('change', (e) => saveSetting({ captureLogins: e.target.checked }));
  $('#reviews').addEventListener('change', (e) => saveSetting({ reviews: e.target.checked }));
  selects = ['#freq', '#theme', '#lang'].map((id) => dressSelect($(id)));
  $('#freq').addEventListener('change', (e) => saveSetting({ interval: Number(e.target.value) }));
  $('#theme').addEventListener('change', (e) => setTheme(e.target.value));
  $('#lang').addEventListener('change', (e) => setLangPref(e.target.value));
  const { background, settingsUrl } = browserHelp();
  $('#bgTip').textContent = L(...background);
  $('#openBgSetting').hidden = !settingsUrl;
  if (settingsUrl) $('#openBgSetting').addEventListener('click', () =>
    chrome.tabs.create({ url: settingsUrl }).catch(() => toast(L('无法打开，请在浏览器中进入「设置 → 系统」', 'Couldn’t open settings. Go to Settings → System in your browser.'))),
  );
  $('#logsBox').addEventListener('toggle', () => $('#logsBox').open && renderLogs());

  $('#downloadMd').addEventListener('click', () => download(toMarkdown(state.items), 'text/markdown', L('投稿记录', 'manuscripts'), 'md'));
  $('#copyMd').addEventListener('click', async () => {
    await navigator.clipboard.writeText(toMarkdown(state.items));
    toast(L('投稿记录已复制', 'Manuscripts copied'));
  });

  $('#backupExport').addEventListener('click', () => openBackupForm('export'));
  $('#backupImport').addEventListener('click', () => $('#backupFile').click());
  $('#backupFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    backupText = await file.text();
    openBackupForm('import');
  });
  $('#backupCancel').addEventListener('click', closeBackupForm);
  backupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const go = $('#backupGo');
    if (go.disabled) return; // 派生密钥要一两秒，别重复提交
    go.disabled = true;
    try {
      await submitBackup(render);
    } finally {
      go.disabled = false;
    }
  });

  $('#sendReport').addEventListener('click', () => openReport({ state, context: { from: 'settings' } }));
  $('#receipts').addEventListener('click', showReceipts);
  refreshReceipts();
  chrome.storage.onChanged.addListener((changes) => { if (changes.receipts) refreshReceipts(); });
  $('#clearAll').addEventListener('click', clearAll);
}
