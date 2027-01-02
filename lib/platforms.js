// 后台适配器的执行顺序、账号范围和每轮查询可用的接口。
import rex from '../adapters/rex.js';
import scholarone from '../adapters/scholarone.js';
import paperplaza, { css, ras } from '../adapters/paperplaza.js';
import tcct from '../adapters/tcct.js';
import emsubmit from '../adapters/emsubmit.js';
import elsevier from '../adapters/elsevier.js';
import ieice from '../adapters/ieice.js';
import cmsworkshops from '../adapters/cmsworkshops.js';
import iop from '../adapters/iop.js';
import ams from '../adapters/ams.js';
import aps from '../adapters/aps.js';
import mdpi from '../adapters/mdpi.js';
import wiley from '../adapters/wiley.js';
import aip from '../adapters/aip.js';
import snapp from '../adapters/snapp.js';
import acs from '../adapters/acs.js';
import tandf from '../adapters/tandf.js';
import openreview from '../adapters/openreview.js';
import science from '../adapters/science.js';
import frontiers, { ssph } from '../adapters/frontiers.js';
import { eds, ies } from '../adapters/confcomm.js';
import easychair from '../adapters/easychair.js';
import insticc from '../adapters/insticc.js';
import edas from '../adapters/edas.js';
import yiigle from '../adapters/yiigle.js';
import peerj from '../adapters/peerj.js';
import dove from '../adapters/dove.js';
import oae from '../adapters/oae.js';
import spie from '../adapters/spie.js';
import optica from '../adapters/optica.js';
import jci from '../adapters/jci.js';
import ijs from '../adapters/ijs.js';
import manuscriptmanager from '../adapters/manuscriptmanager.js';
import imrpress from '../adapters/imrpress.js';
import researchsquare from '../adapters/researchsquare.js';
import scholastica from '../adapters/scholastica.js';
import ame from '../adapters/ame.js';
import inderscience from '../adapters/inderscience.js';
import editorialsystem from '../adapters/editorialsystem.js';
import scicloud from '../adapters/scicloud.js';
import nestor from '../adapters/nestor.js';
import web from '../adapters/web.js';
import { extract } from './dom.js';
import { backgroundAllowed, SESSION_SITES } from './hosts.js';
import { trackedRequest } from './http.js';
import { getCredential, getCredentials, credentialRows, credentialSummary } from './vault.js';
import { getSettings, getPlatformState, updatePlatformState, log } from './store.js';
import { signInTab } from './worker.js';
import { familyOfS1, makeS1Clues } from './view.js';

// 顺序有意义：ReX 先跑，ScholarOne 才知道要查哪些站点
export const ADAPTERS = [
  rex, scholarone, paperplaza, css, ras, tcct, elsevier, emsubmit, iop, aps, ams, ieice, cmsworkshops,
  mdpi, wiley, aip, snapp, tandf, acs, openreview, nestor, frontiers, ssph, easychair, eds, ies, inderscience, editorialsystem, scicloud,
  yiigle, peerj, dove, optica, jci, ijs, ame, science, spie, oae, scholastica, manuscriptmanager, imrpress, researchsquare, edas, insticc, web,
];
export const byId = Object.fromEntries(ADAPTERS.map((a) => [a.id, a]));

/** 平台用到的账号指纹：账号或密码更新后会变。 */
export function credStamp(adapter, creds) {
  return Object.entries(creds)
    .filter(([k]) => (adapter.credIds || []).some((c) => k === c || k.startsWith(`${c}:`)))
    .map(([k, v]) => `${k}@${v.savedAt}`)
    .sort()
    .join(',');
}

/** 密码被拒后、你更新账号之前，不再自动拿同一个密码去试（避免账号被锁）。 */
export function stillRejected(adapter, p, creds) {
  if (p.status !== 'auth-rejected' || p.rejectedStamp !== credStamp(adapter, creds)) return false;
  // ReX 多账号按实际提交的密码停用，不能因此挡住其他已确认的账号。
  return !(adapter.id === 'rex' && creds.ieee?.others && credentialRows(creds.ieee).some((c) => !c.rejected));
}

export async function makeCtx(adapter, { signal, scheduled, alive = () => true } = {}) {
  const requests = [];
  const settings = await getSettings();
  const prefix = adapter.id + ':';
  const pausedSites = new Set(settings.pausedChecks.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)));
  const useDefault = (id) => !id.startsWith('scholarone:') || (!id.includes('/') && isIeeeS1Site(id.slice(11)));
  const ctx = {
    requests,
    platform: adapter.id,
    settings, pausedSites,
    scheduled,
    alive, // false：这次查询已作废（你断开了平台或全部清除），不要再发请求、改状态
    log: (msg, level, stack) => alive() && log(adapter.label, msg, level, stack),
    request: trackedRequest(requests, signal),
    getCred: async (id) => getCredential(id, await useDefault(id)),
    getCreds: async (id) => getCredentials(id, await useDefault(id)),
    credIds: async () => Object.keys((await credentialSummary()).creds),
    // 只把可后台更新的网站交给查询和续登。面板和写回仍读取完整列表，保留手动更新的稿件。
    getState: async (id = adapter.id) => {
      const state = await getPlatformState(id);
      if (id !== 'web' && !SESSION_SITES[id]?.validJournal) return state;
      const key = id === 'web' ? 'pages' : 'sites';
      if (!state[key]) return state;
      const entries = Object.entries(state[key]).filter(([site, page]) => {
        if (id === adapter.id && pausedSites.has(site)) {
          ctx.omittedPaused = true;
          return false;
        }
        return id !== 'web' || backgroundAllowed(page.url);
      });
      return { ...state, [key]: Object.fromEntries(entries) };
    },
    // 列表忽然空了时，适配器据此判断是不是登错了账号
    known: async () => {
      const { items = {}, removedItems = {} } = await chrome.storage.local.get(['items', 'removedItems']);
      return Object.values(adapter.id === 'rex' ? { ...items, ...removedItems } : items).filter((it) => it.platform === adapter.id);
    },
    // 作废后（断开、全部清除）不再写状态，否则会把刚清掉的期刊、令牌写回去；在队列里判断，排队期间作废的也不写
    setState: (patch) => updatePlatformState(adapter.id, (cur) => (alive() ? { ...cur, ...patch } : cur)),
    updateState: (fn, author) => updatePlatformState(adapter.id, (cur) => (alive() ? fn(cur) : cur), author),
    extract,
    signIn: (opts) => signInTab(ctx, opts),
  };
  return ctx;
}

/** 账号属于哪个平台：IEEE 账号用在 IEEE Author Portal（rex）；scholarone:<站点>、aip:<网站> 取冒号前。 */
export const adapterOfCred = (id) => (id === 'ieee' ? 'rex' : /^(?:em|ojs|journalx|hotcrp):/.test(id) ? 'web' : id.split(':')[0]);

/** 你打开过登录后的页面、登录过、填了账号：借用浏览器登录的平台（IEEE、TCCT）开始查询。 */
export const clearNoSession = async (id) => byId[id]?.borrowsSession && updatePlatformState(id, (st) => (st.noSession === false ? st : { ...st, noSession: false }));

/** ScholarOne 站点是不是 IEEE 期刊：和账号页同一套规则（lib/view.js 的 familyOfS1）。 */
export async function isIeeeS1Site(site) {
  const { items, 'state:scholarone': s1 = {}, 'state:rex': rex } = await chrome.storage.local.get(['items', 'state:scholarone', 'state:rex']);
  const clues = makeS1Clues({ rex, chosen: s1.families, manual: (await getSettings()).scholaroneSites, items, names: s1.names });
  return familyOfS1(site, clues).id === 'ieee';
}

export async function platformEnabled(id) {
  const adapter = byId[id];
  return adapter.enabled(await makeCtx(adapter));
}
