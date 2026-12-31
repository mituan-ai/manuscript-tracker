// 追踪面板入口。各页只在操作后请求刷新，统一在这里读状态和分发渲染。
import { $, $$, send, showReadError, openIssue, ago, problems, lastCheckedAt, ICON, BRAND, footerHtml, toast,
  L, currentLangPref, localizeAttrs, setHtml, onlyLogs } from './common.js';
import { state, loadState } from './panel.js';
import { browserHelp, isDev } from '../lib/distribution.js';
import { initManuscripts, renderManuscripts, hideManuscripts, focusManuscript, showAll } from './manuscripts.js';
import { initAccounts, renderAccounts, focusAccount } from './accounts.js';
import { initSettings, renderSettings, renderLogs, updatePush } from './settings.js';

// ───────── 页签与跳转：#accounts、#accounts/ieee、#settings、#all、#ms=<key> ─────────

let pendingFocus = null;

function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  const tab = h.startsWith('accounts') ? 'accounts' : h === 'settings' || h === 'feedback' ? 'settings' : 'manuscripts';
  for (const t of ['manuscripts', 'accounts', 'settings']) $(`#view-${t}`).hidden = t !== tab;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  if (h === 'all' || h.startsWith('ms=')) $('#search').value = '';
  if (h === 'all') showAll();
  if (h.startsWith('ms=')) pendingFocus = { ms: h.slice(3) };
  if (h === 'feedback') pendingFocus = { feedback: true }; // 页脚的「问题反馈」：设置里的反馈一栏
  if (h.startsWith('accounts/')) pendingFocus = { account: h.slice(9) };
  if (!pendingFocus) scrollTo({ top: 0 });
  render(false);
}

function applyFocus() {
  if (!pendingFocus || (!state && pendingFocus.ms)) return;
  const f = pendingFocus;
  pendingFocus = null;
  if (f.ms) focusManuscript(f.ms);
  else if (f.feedback) {
    const box = $('#feedback');
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    box.classList.add('flash');
  } else if (f.account !== undefined) focusAccount(f.account);
}

// ───────── 顶栏 ─────────

function renderBar() {
  const running = state.running.length > 0;
  const checked = lastCheckedAt(state);
  $('#checked').textContent = running ? L('正在查询…', 'Checking…') : checked ? L(`${ago(checked)}查询过`, `Checked ${ago(checked)}`) : '';
  const btn = $('#refreshAll');
  btn.classList.toggle('spin', running);
  btn.disabled = running;
  $('#acctDot').hidden = !problems(state).some((p) => p.level === 'action');
}

// ───────── 渲染 ─────────

async function render(fetch = true) {
  if (fetch) {
    await loadState();
    if (!state || state.storageErrors?.length) showReadError($('#readError'));
    else setHtml($('#readError'), '');
  }
  if (!state) {
    $('#refreshAll').classList.remove('spin');
    $('#refreshAll').disabled = false;
    $('#checked').textContent = '';
    hideManuscripts();
    renderSettings();
    if (fetch || $('#readError').childElementCount) applyFocus();
    return;
  }
  renderBar();
  if (!$('#view-manuscripts').hidden) renderManuscripts();
  renderAccounts();
  if (!$('#view-settings').hidden) renderSettings();
  if (!$('#view-settings').hidden && $('#logsBox').open) renderLogs();
  applyFocus();
}

// ───────── 事件 ─────────

$('#home').href = BRAND.homepage;
document.title = L('追踪面板 · mituan 投稿追踪', 'Dashboard · mituan Manuscript Tracker');
localizeAttrs();
$('#refreshAll').innerHTML = `${ICON.refresh}${L('立即查询', 'Check now')}`;
const { toolbar, pinInstructions } = browserHelp();
setHtml($('#pinHelp'), L(...pinInstructions));
if (toolbar) {
  const [icon, zh, en] = toolbar;
  const buttons = { puzzle: [ICON.puzzle, L('扩展', 'Extensions')], toolbar: [ICON[icon], L(zh, en)] };
  $$('.ki').forEach((el) => {
    [el.innerHTML, el.title] = buttons[el.dataset.ki];
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', el.title);
  });
}
const dev = await isDev();
$('#footer').innerHTML = footerHtml(dev);
$('#footer [data-panel="#feedback"]').addEventListener('click', (e) => {
  if (state) return;
  e.preventDefault();
  openIssue();
});

initManuscripts(render);
initAccounts(render);
initSettings(render, dev);

document.addEventListener('click', async e => {
  const button = e.target.closest('[data-pause]');
  if (!button || button.disabled) return;
  const unit = button.dataset.pause;
  const card = button.closest('.fam');
  const key = button.closest('.detail')?.previousElementSibling?.dataset.key;
  button.disabled = true;
  const result = await send('ui:pauseCheck', { unit, paused: !button.hasAttribute('data-resume') });
  if (!result?.ok) {
    button.disabled = false;
    return toast(L('操作失败，请重试', 'Could not update. Try again.'));
  }
  await render();
  const root = card || $(`.ms[data-key="${CSS.escape(key)}"] + .detail`);
  root?.querySelector(`[data-pause="${CSS.escape(unit)}"]`)?.focus({ preventScroll: true });
});

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) location.hash = b.dataset.tab === 'manuscripts' ? '' : b.dataset.tab;
});
document.body.addEventListener('click', (e) => {
  const g = e.target.closest('[data-goto]');
  if (g) {
    if (location.hash === g.dataset.goto) route();
    else location.hash = g.dataset.goto;
  }
  const w = e.target.closest('[data-focus-tab]');
  if (w) send('ui:focusTab', { tabId: Number(w.dataset.focusTab) });
});
$('#refreshAll').addEventListener('click', async () => {
  $('#refreshAll').classList.add('spin');
  $('#refreshAll').disabled = true;
  const result = await send('ui:refresh');
  if (!result?.ok) {
    $('#refreshAll').classList.remove('spin');
    $('#refreshAll').disabled = false;
    if (result?.code === 'updating') return toast(result.error);
    return showReadError($('#readError'));
  }
  toast(L('已开始查询', 'Check started'));
});

/** 语言偏好以本页的 localStorage 为准（theme.js 绘制前读它），同步给后台用于通知。 */
const syncLangSetting = () => send('ui:saveSettings', { patch: { lang: currentLangPref() } });

let timer, logTimer;
chrome.storage.onChanged.addListener((changes) => {
  updatePush(changes);
  if (changes.wechatLink) return;
  // 查询的每一步都会写一条运行日志：这种变化只刷新展开着的日志，不重绘整个面板（否则查询期间每秒重建一两次期刊卡片，会闪）
  if (onlyLogs(changes)) {
    if (!$('#view-settings').hidden && $('#logsBox').open) {
      clearTimeout(logTimer);
      logTimer = setTimeout(renderLogs, 400);
    }
    return;
  }
  clearTimeout(timer);
  timer = setTimeout(render, 400);
});
addEventListener('hashchange', route);
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'refocus' && location.hash === msg.hash) route();
  if (msg.type === 'checks-finished') render();
});

route();
render().then(() => {
  if (state && !state.storageErrors?.includes('settings') && (state.settings.lang || 'auto') !== currentLangPref()) syncLangSetting();
});
