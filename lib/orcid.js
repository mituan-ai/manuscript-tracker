// ORCID 登录：一个 ORCID 账号给 SIAM、MDPI、Springer Nature、Wiley 共用（凭证 id orcid）。
// 状态记在 state:orcid：usedBy（你在哪些平台上用过 ORCID 登录：aip:<SIAM 网站>、mdpi、snapp、wiley → 时间），
// rejected / twoFactor（被拒、要两步验证的账号指纹 orcid@savedAt；你更新账号后指纹变了，自动恢复）。

import { getPlatformState, updatePlatformState } from './store.js';
import { getCredential } from './vault.js';
import { ORCID_PERMISSION } from './hosts.js';

const stampOf = (cred) => `orcid@${cred.savedAt}`;

/** 你在这个平台上用 ORCID 登录（点了「用 ORCID 登录」，或在 orcid.org 上给它登录）。 */
export function noteOrcidUse(key) {
  return updatePlatformState('orcid', (st) => (st.usedBy?.[key] ? st : { ...st, usedBy: { ...st.usedBy, [key]: Date.now() } }));
}

/** 记下 ORCID 账号被拒（rejected）或要两步验证（twoFactor）：换账号之前不再拿它自动登录。 */
export async function markOrcid(what, cred) {
  if (cred) await updatePlatformState('orcid', (st) => ({ ...st, [what]: stampOf(cred) }));
}

/** 账号页用：ORCID 账号现在的情况。 */
export async function orcidInfo() {
  const st = await getPlatformState('orcid');
  const cred = await getCredential('orcid').catch(() => null);
  return {
    used: Object.keys(st.usedBy || {}),
    rejected: !!cred && st.rejected === stampOf(cred),
    twoFactor: !!cred && st.twoFactor === stampOf(cred),
    granted: await chrome.permissions.contains({ origins: [ORCID_PERMISSION] }),
  };
}

/**
 * 平台没有自己的账号时，要不要走 ORCID 登录。返回给 signInWindow 的 { credId, orcid }，或 null（不走）。
 * 能用 ORCID 账号填表：你在这个平台用过 ORCID、账号没被拒、不要两步验证、允许了 orcid.org。
 * always（SIAM）：没有 ORCID 账号也走，借浏览器里现成的 ORCID 登录。
 */
export async function orcidPlan(ctx, key, { always = false } = {}) {
  const st = await ctx.getState('orcid');
  const cred = await ctx.getCred('orcid');
  const usable =
    !!cred && (always || !!st.usedBy?.[key]) && st.rejected !== stampOf(cred) && st.twoFactor !== stampOf(cred) &&
    (await chrome.permissions.contains({ origins: [ORCID_PERMISSION] }));
  if (usable) return { credId: 'orcid', orcid: key };
  return always ? { credId: null, orcid: key } : null;
}

/** 优先用平台账号。没有时才查看这个平台的 ORCID 登录记录。 */
export async function loginPlan(ctx, credId) {
  if (!(await ctx.getCred(credId))) {
    const plan = await orcidPlan(ctx, credId);
    if (plan) return plan;
  }
  return { credId };
}
