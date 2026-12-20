# 设计：ORCID 自动登录

2026-12-20 确认，随 1.0.0 发布（开发时叫 0.12.0）。实现与下文的差异：

- 发布前改为：orcid.org、auth.mdpi.com、*.siam.org 放进清单的必需权限（用户选择：换取零操作，代价是更新时扩展被停用一次）。下文第 5 条和「权限」一节的可选权限方案作废，代码里的申请逻辑保留，只在你限制了网站访问时出现。

- 平台自己的密码被拒后改走 ORCID：只有 SIAM（按期刊记被拒）这样做；MDPI、Springer Nature、Wiley 只在没有自己的密码时走 ORCID，密码被拒仍请你更新。
- SIAM、MDPI 直接打开固定的 ORCID 链接，只有 Springer Nature、Wiley 由页面脚本点入口（它们的入口带一次性参数）。
- `usedBy` 来自你在平台登录页上点 ORCID 入口，或打开给它登录的 orcid.org 页面；没有用 `tabs.onUpdated` 看回跳地址。
- 授权页按 2026-12-20 的决定自动点（第 6 条），第 6 节「绝不替你点授权」作废。
- ORCID 的问题（被拒、两步验证、缺权限）只显示在账号页的 ORCID 一行；平台本身显示登录过期，`needsYou` 没改。弹窗只在 SIAM 上顺带申请 orcid.org。

以下是确认前的设计稿。核实依据：代码、测试浏览器实测（不带 Cookie 的隔离上下文，没有登出任何会话）、官方文档和 ORCID 源码（ORCID/orcid-angular、ORCID-Source）。

## 结论与推荐方案

1. **共享凭证 `orcid`**：一个 ORCID 账号存一份，供所有「你用 ORCID 登录过」的平台使用；密码只发往 `https://orcid.org`。
2. **第一版覆盖 SIAM、MDPI、Springer Nature、Wiley**。四家的登录页都有 ORCID 入口（已实测）。四家都在真实 Edge 上用开发版跑通了整条自动登录（2026-12-20，先退出 ORCID 和平台，全程没人点）。开关是「你在这个平台用过 ORCID 登录」，扩展看到过才走 ORCID 路线，所以没用过的人不受影响。ScholarOne 放到第二期（按期刊开启，IEEE 期刊上没看到按钮）。Editorial Manager 不做（弹窗流程，会强制登出 ORCID，EM 本身也没有自动登录）。
3. **路线优先级**：平台自己的密码 → ORCID 密码 → 借浏览器里的 ORCID 登录（不填密码） → 请你登录一次。平台密码被拒时，有 ORCID 就改走 ORCID。
4. **统一流程，不按平台打补丁**：沿用 `signInWindow` 打开平台平常的登录地址。登录页脚本按任务路线点该平台的 ORCID 入口（`FORMS` 每行加一个 `orcid` 选择器），到了 orcid.org 再由同一份 `content/login.js` 填表。回到平台已登录的页面后，沿用现有的 `ready`/`check`。
5. **权限：orcid.org 用可选权限**。清单已有 `optional_host_permissions: https://*/*`，所以 manifest 不用改，更新后已有用户不会被停用，也不会被要求重新授权。申请时机有三个：在 SIAM 期刊上允许访问时一并申请（一个对话框）；账号页 ORCID 一行的「允许」；保存 ORCID 账号时。
6. **授权确认（Authorize）自动点，但只在没有误登风险时**（2026-12-20 用户决定）：这个窗口里是扩展用你保存的 ORCID 账号填密码登上的，就自动点；借浏览器里现成的 ORCID 登录时出现授权页，不点、留窗口给你（那个账号可能不是你的，而且你用 ORCID 登过的平台本不该再要授权）。
7. **两步验证**：指 ORCID 账号可选开启的双重认证，输完密码还要输手机验证器 App 上每 30 秒一换的 6 位码（或一次性恢复码）。扩展拿不到这个码。处理按最省事来：记下来，不再开窗口打扰；平台还有在审稿件时，提示请你登录一次。
8. 版本号建议 0.12.0（新功能，无新增必需权限）。

## 1. 覆盖范围

| 平台 | ORCID 登录 | 入口 | 回跳 | 核实情况 |
| --- | --- | --- | --- | --- |
| SIAM（eJP，`*.siam.org`） | 有 | 登录页链接 `/cgi-bin/main.plex?form_type=sso_site_redirect&site_nm=orcid` → `orcid.org/oauth/authorize?client_id=APP-JXX1CVPHKDQQ05O1&redirect_uri=https://<期刊>/cgi-bin/main.plex&response_type=code&scope=/read-limited&state=…` | ORCID 没登录时转到 `orcid.org/signin?client_id=…`；登录后（有时先出授权页）带 code 回 `main.plex?code=…&state=…`，直接是已登录状态 | ✅ 2026-12-20 真实 Edge 全程实测：重新输密码登录后出了一次授权页；授权过、ORCID 还登着时 3 秒内直接回跳已登录，不出授权页 |
| MDPI（auth.mdpi.com） | 有 | `auth.mdpi.com/login` 上的「Login with your ORCID iD」：`a[href^="https://orcid.org/oauth/authorize"]`，client `APP-WRQOUAK78G5F7GMD`，scope 含 `/activities/update /person/update` | `redirect_uri=https://auth.mdpi.com/orcid/login` → `susy.mdpi.com/user/myprofile?authAll=true` → `/user/myprofile`，已登录 | ✅ 真实 Edge 实测（账号已关联 ORCID、授权过）：不出授权页，约 9 秒回到已登录页。自动登录实测：填 ORCID 密码 → 回到稿件列表，21 秒读完。没关联过的账号回跳后怎样「未核实」 |
| Springer Nature（idp） | 有 | 登录页 `#login-via-orcid-url`「Continue with ORCID」（cookie 横幅会挡住鼠标点击，要用 `element.click()`）→ `idp-google-authenticator.nature.com/orcid/pre-auth?…` → ORCID（client `APP-GBMYP31RJF9ISSZB`，scope `/read-limited`） | `idp-external-authenticator.springernature.com/orcid/post-auth` → gateway → `submission.springernature.com/your-submissions`，已登录，没有关联账号这一步 | ✅ 真实 Edge 实测：第一次出授权页；授权后 ORCID 登着时约 16 秒回到已登录页，不出授权页。授权页放几分钟再点会报「Invalid parameter: state」（一次性参数过期），所以授权页要马上点。自动登录实测：填密码后出授权页，扩展自动点，28 秒读完 |
| Wiley（wiley.scienceconnect.io） | 有 | 登录页（单页应用）上的 `button[aria-label="ORCID button"]` → `scienceconnect.io/proxy/api/oauth/2/orcid/start?…` → `orcid.org/oauth/authorize?…client_id=APP-1USPD1BMUGCBJTWO&scope=/read-limited openid /activities/update&prompt=login` | `redirect_uri=https://scienceconnect.io/proxy/api/oauth/2/orcid/callback` → `authors.wiley.com/dashboard`，已登录。**带 `prompt=login`：ORCID 登着也要重新输密码，只能填密码** | ✅ 真实 Edge 独立窗口实测：ORCID 登录页 → 授权页（你点的）→ 约 6 秒回到看板。自动登录实测：点入口 → 填密码 → 回看板，22 秒读完 |
| ScholarOne | 系统支持，按期刊开启 | 登录页有 `ORCID_SSO_SIGN_ON` 等隐藏字段；TII、TNNLS 上没看到可见按钮 | 官方：第一次要关联已有账号，之后直接登录；按期刊分开 | ⚠️ 具体入口「未核实」。另外打开 S1 登录页会登出所有 S1 会话 → 第二期 |
| Editorial Manager | 部分期刊有 | 「Login using ORCID」打开弹窗 `DotNetPopUps/OrcidPopUp.aspx?authenticate=1`，弹窗先调 `orcid.org/userStatus.json?logUserOut=true` | 弹窗回调 `window.opener.authenticateOrcid` | 实测入口；登出 ORCID 是调研代理读源码得出的。不做 |
| AIP Peer X-Press | 无 | — | — | ✅ 登录页只有账号密码 |
| AGU GEMS | 无（只能在资料里绑定 ORCID） | — | — | ✅ |
| IEEE（ieee.org、Author Portal）、PaperCept、TCCT | 无 | — | — | ✅（IEEE 投稿系统 ReX 本身是否另有入口「未核实」，它走 ieee.org 登录） |
| Elsevier、IOP、APS | Elsevier 投稿在 EM 上，IOP 在 S1 上；APS 凭稿件号查询，不登录 | — | — | 不涉及 |

## 2. orcid.org 登录页与各种情况

实测（`orcid.org/signin`，以及 SIAM 跳过来的 `orcid.org/signin?client_id=…`）：

- **Angular 单页应用**（`<app-root>`），表单晚于页面渲染出来 → `FORMS.orcid` 设 `spa: true`，轮询等待。
- 扩展的填法（直接赋值 + `input`/`change` 事件 + 点按钮）在 ORCID 的 Angular 表单上有效，实测发出了登录请求。
- 一页同时有账号和密码：`#username-input`（formcontrolname `username`，邮箱或 16 位 iD）、`#password`、提交按钮 `#signin-button`。另有「Sign in through your institution」（`#access-through-your-institution-button`）。按源码还有 Google/Facebook 社交登录，实测页面上没看到。
- **验证码**：表单里没有 reCAPTCHA（实测加源码）。整个站在 Cloudflare 后面：curl 会被拦，真浏览器实测能直接过。

| 情况 | 怎么认 | 处理 |
| --- | --- | --- |
| 正常登录页 | `#username-input` + `#password` 出现 | 有账号就填，点 `#signin-button`（走现有 `tracker:attempt`，最多提交两次） |
| 密码错 | 实测（隔离环境、假邮箱）：页面不跳转，出现 `<app-alert-message role="dialog">`「Invalid sign in details …」；连提交两次没有验证码；表单提交到 `auth.orcid.org/login` | `loginErrorText` 加选择器 `app-alert-message` 和文字 `invalid sign in`；第二次看到错误就记 `orcid` 被拒，见 3 |
| 两步验证 | 同一张卡片里出现 `#totp`（源码；用户的账号没开两步验证，实页没见过） | 不填，报 `kind: 'two-factor'`。后台关窗口，在 ORCID 状态里记 `twoFactor`，之后不再走 ORCID 密码路线（借现成登录仍然试）。平台有在审稿件时提示「请登录一次 {期刊}」。你在账号页更新 ORCID 账号后清除 |
| 授权确认页 | 实测：`orcid.org/oauth/authorize`，标题「Authorize access for <机构> - ORCID」，按钮 `#authorize-button`「Authorize access」和「Deny access」，页面写着「You are currently signed in as: 姓名 + iD」。授权过、ORCID 还登着时不出现（SIAM、MDPI 实测）；重新登录后也可能再出一次（SIAM 实测） | **这个窗口里是扩展填密码登上的 → 自动点 `#authorize-button`**（登的一定是你保存的账号）。借现成登录时出现 → 不点，窗口留给你：「{期刊}：请在 ORCID 窗口里确认授权」 |
| 机构登录、社交登录用户 | 扩展看不到他们输 ORCID 密码，所以记不下 | 只借现成登录；过期按现状提示。他们知道 ORCID 密码的话可以在账号页手动填写（ORCID 文档说每个记录都有密码） |
| Cloudflare 验证页 | 现有 `isChallenge`、窗口超时 | 同现状：超时后窗口留给你 |
| ORCID 还登着 | 不出现登录页，直接回跳 | 现有借登录流程，不需要密码 |

ORCID 登录状态可以用 `https://orcid.org/userStatus.json` 判断（实测返回 `{"loggedIn":true|false}`，不带 `logUserOut` 参数就不会登出）。ORCID 会话时长：实测 13:40 登录、基本闲置，到 14:45 还登着；你此前观察到几小时后会过期。所以后台查询时 ORCID 常常已经过期，**填密码是主路径**；一轮查询里第一个平台登上 ORCID 后，后面的平台直接借用。

## 3. 账号

- **存储**：`lib/vault.js` 的 `CRED_ID` 加 `orcid`，结构和其他账号一样（AES-GCM 加密；`cleanVault` 按 `CRED_ID` 白名单，所以备份恢复会自动带上）。`lib/http.js` 的 `CREDENTIAL_ORIGINS.orcid = ['https://orcid.org']`。
- **哪些平台用 ORCID**：在共享状态 `state:orcid` 里记 `usedBy: { 'aip:<期刊>' | 'mdpi' | 'snapp' | 'wiley': at }`。有两个来源：
  1. orcid.org 上任何带 `redirect_uri` 的页面（登录页、授权页），页面脚本都报一次 `tracker:orcidUse`，后台用 `orcidReturnOf(redirect_uri)` 认出是哪个平台。这条需要 orcid.org 权限。
  2. 不需要 orcid.org 权限也能看到的回跳地址：`auth.mdpi.com/orcid/login`、`idp-external-authenticator.springernature.com/orcid/post-auth`，以及 SIAM 带 `code=` 的 `main.plex`（这几个域名在必需权限或已允许的可选权限里，`tabs.onUpdated` 能看到网址）。
  没有出现在 `usedBy` 里的平台不走 ORCID 路线。SIAM 例外：没有任何密码时仍按 0.11.5 的做法借 ORCID 现成登录。
- **自动记下**：复用 `captureOn` 和 `captureCredential`/`settleCapture`，加一个平台 `orcid`。
  - 只在登录页网址带 `redirect_uri` 且 `orcidReturnOf` 认得的时候记，也就是你在用 ORCID 登录支持的投稿网站。你为别的事登录 ORCID 时不记。同样受「设置 → 记住手动登录的账号」开关控制。
  - 单页应用密码错时会出现错误提示，沿用 Wiley 的 `tracker:loginError` 丢弃暂存的账号。
  - 算登录成功的条件：同一标签页离开 `/signin` 到了 `orcid.org/oauth/*` 或回跳的平台域名，或者出现了 `#totp`（说明密码是对的，同时记 `twoFactor`）。
- **被拒后停止**：`onWorkerAttempt` 记下这次提交用的是哪个凭证（`w.usedCred`）。在 orcid.org 上被拒时，只在 `state:orcid` 记 `rejectedStamp = orcid@savedAt`，不记到 SIAM 期刊或平台头上（不能把 SIAM 的密码当成被拒）。之后所有平台都跳过 ORCID 密码路线，直到账号被更新（手动填写或重新记下）。平台这次按「登录已过期」处理。
- **账号页**：账号页单独一行「ORCID」（不属于任何出版社卡，放在各卡之前）。只在有平台用过 ORCID，或已保存 ORCID 账号时显示。内容按现有格式：账号（打码）· 状态红字（「密码被拒绝，请更新」「需要验证码，无法自动登录」「允许访问 orcid.org，才能自动登录」），按钮「允许」「填写账号 / 更换账号」「删除账号」。SIAM 期刊行里，没有自己密码、改用 ORCID 的期刊显示 `ORCID`。不加说明文字。
- **优先级**：平台自己的账号（没被拒） > ORCID 密码（平台在 `usedBy` 里、没被拒、没开两步验证、有 orcid.org 权限） > 借 ORCID 现成登录 > 请你登录一次。

## 4. 权限

- **可选权限 `https://orcid.org/*`**。不放进必需权限：加必需权限会让所有已安装用户的扩展被停用、要求重新授权，这是之前定下的禁忌。可选权限已在清单的 `https://*/*` 范围内，manifest 一字不改。
- **申请时机**（必须由点击触发）：
  1. 弹窗里允许访问 SIAM 期刊时（`ui/popup.js` 的 `pxpNeedsGrant` 分支），把 `https://orcid.org/*` 放进同一个 `permissions.request`，只弹一个对话框。SIAM 用户大多用 ORCID 登录。
  2. 账号页 ORCID 一行的「允许」按钮（看到某平台用过 ORCID、但没有权限时出现，同 MDPI 的 `data-login-grant`）。
  3. 保存 ORCID 账号时（`askAccess`，同现有 `saveCred`）。
- 允许后：`syncLoginScripts` 把 `https://orcid.org/*` 加进动态页面脚本，`permissions.onAdded` 让用 ORCID 的、卡在「登录已过期」的平台马上重查。
- **文案**：只有按钮「允许」，红字「允许访问 orcid.org，才能自动登录」（和 MDPI 的现有句式一致）。浏览器对话框的文字由浏览器提供（「读取和更改您在 orcid.org 上的数据」），我们控制不了。
- Chrome 商店的主机权限理由（`dist/chrome-store/listing.md`）补半句：`…requested at runtime, per site (and orcid.org when the user signs in to a submission site with ORCID).` 要注意 1000 字符的上限。

## 5. 复用与改动清单

| 文件 | 改动要点 |
| --- | --- |
| `lib/hosts.js` | `ORCID_PERMISSION = 'https://orcid.org/*'`；`ORCID_RETURN` 表和 `orcidReturnOf(url)`：从 `redirect_uri` 认出平台 key（SIAM 的 `main.plex` → `aip:<期刊>`，`auth.mdpi.com/orcid/login` → `mdpi`，`idp-external-authenticator.springernature.com/orcid/post-auth` → `snapp`，`scienceconnect.io/proxy/api/oauth/2/orcid/callback` → `wiley`） |
| `lib/vault.js` | `CRED_ID` 加 `orcid`；文件头注释 |
| `lib/http.js` | `CREDENTIAL_ORIGINS.orcid` |
| `lib/orcid.js`（新，约 40 行） | `orcidRoute(ctx, key)`：按第 3 节的优先级返回 `{ credId, via }`，读 `state:orcid` 的 `usedBy`、`rejectedStamp`、`twoFactor` 和权限；`markRejected`、`markTwoFactor` |
| `lib/worker.js` | `signInWindow` 多一个参数 `via`（`'orcid'` 或空），存进 worker；`onWorkerAttempt` 记 `w.usedCred`，被拒时错误带上 `credId`；`onWorkerPage` 认 `two-factor`（马上结束，抛 `orcid-2fa`）和 `consent`（`need-human`，留窗口） |
| `content/login.js` | `host === 'orcid.org'` → `'orcid'`；`FORMS.orcid = { user: '#username-input', pass: '#password', submit: '#signin-button', spa: true }`；`FORMS` 各行加 `orcid` 入口选择器（aip：`a[href*="site_nm=orcid"]`，mdpi：`a[href^="https://orcid.org/oauth/authorize"]`，snapp：`#login-via-orcid-url`，wiley：文字为 ORCID 的按钮），`info.via === 'orcid'` 时 `workerForm` 点入口而不是填表；`workerForm` 遇到 `#totp` 或授权页时报告；普通标签页在 orcid.org 上报 `tracker:orcidUse` 并记下账号 |
| `background.js` | `tracker:hello`：worker 的 `via === 'orcid'`、发送页是 orcid.org、`orcidReturnOf` 认出的平台等于这个任务的平台时，才下发 `orcid` 凭证（窗口跑到别的 ORCID 客户端去，不给）；`captureCredential`/`settleCapture` 的 `orcid` 分支；`tracker:orcidUse` 和 `tabs.onUpdated` 写 `usedBy`；`syncLoginScripts`、`permissions.onAdded`、`syncCapture` 带上 orcid.org；`ui:saveCred('orcid')` 让所有用 ORCID 的平台作废当前查询，并清掉 `rejectedStamp`、`twoFactor`；`uiState` 给出 ORCID 一行要的数据；`adapterOfCred('orcid')` 返回多个平台 |
| `adapters/aip.js` | `signInSite` 去掉 SIAM 的特判：`orcidRoute(ctx, 'aip:'+site)` 决定路线；统一打开期刊主页（登录页），由页面脚本点 ORCID 链接。不再直接打开 `orcidLogin`，常量删掉 |
| `adapters/mdpi.js`、`snapp.js`、`wiley.js` | 自己没有账号（或账号被拒）时同样用 `orcidRoute`。每个约 3 行 |
| `ui/options.js`、`lib/view.js` | ORCID 一行；SIAM 期刊行显示 `ORCID`；`needsYou` 加上 ORCID 的被拒、两步验证、缺权限（只在用它的平台有在审稿件时） |
| `ui/popup.js` | SIAM 允许访问时一并申请 orcid.org |
| `site/privacy.html` | 账号一栏加上「以及你用来登录这些网站的 ORCID 账号（只发往 orcid.org）」，中英文都改 |
| `dist/*/listing.md` | 权限理由半句（见第 4 节） |
| `docs/platform-coverage.md` | 实现备注加 ORCID 一条；SIAM、MDPI、Snapp、Wiley 的「怎么连接」不改（还是登录一次） |

README 和网站支持表不改：对用户来说，用 ORCID 登录也是「登录一次，记住账号，过期自动登录」，不另作说明。

## 6. 风险

- **ORCID 密码分量重**：拿到它就能改研究者身份记录，还能登录所有接了 ORCID 的出版社。对策：
  - 只发往 `https://orcid.org`。
  - 只发给扩展自己的工作窗口，并且要求 `redirect_uri` 指回这个任务的平台。
  - 只在你用 ORCID 登录支持的投稿网站时记下。
  - 绝不替你点授权。
  - 被拒一次就停（ORCID 的锁号策略「未核实」，所以按最保守的来）。
  - 加密存储方式不变。
- **隐私声明**：隐私政策要改（上一节）。商店的数据使用申报里大概已经勾了「身份验证信息」，这一点「未核实」，提交前在两家后台看一眼。这次是新的凭证种类，和 0.9.0「诊断报告不改隐私说法」的情况不同，应当如实写上。
- **改版风险**：ORCID 是单页应用，选择器可能会变；认不出表单时报 `other`，等超时后窗口交给你，不会误填。
- **SIAM 的 Cloudflare**：登录页也可能被拦，沿用现有窗口和超时处理。
- **失败时的用户提示**：只在该平台有在审稿件时进横幅（`needsYou`），其余只显示在账号页。
  - 密码被拒：「ORCID 密码被拒绝，请更新」
  - 两步验证：「{期刊}：请登录一次」（账号页 ORCID 行另标「需要验证码，无法自动登录」）
  - 缺权限：「允许访问 orcid.org，才能自动登录」+「允许」
  - 授权确认：「{期刊}：请在 ORCID 窗口里确认授权」
- **Edge**：0.11.5 还等着 Edge 审完 0.11.4。0.12.0 要排在它后面，或者跳过 0.11.5 直接交 0.12.0。

## 7. 测试计划

**单元测试（`npm test`）**

- `vault`：`CRED_ID` 接受 `orcid`；`cleanVault` 和备份恢复保留它。
- `http`：`credentialOriginOk('orcid', …)` 只认 `https://orcid.org`（`http:`、`sandbox.orcid.org`、`orcid.org.evil.com` 都拒）。
- `hosts`：`orcidReturnOf` 认 SIAM、MDPI、Snapp、Wiley 的回跳地址，拒绝其他 `redirect_uri`。
- `orcid.js`：优先级（自己账号 > ORCID > 借登录）、`usedBy` 门槛、被拒、两步验证、缺权限。
- `aip.test.mjs`：SIAM 无密码 + ORCID → `via: 'orcid'`；ORCID 被拒只记 `state:orcid`，不进 `rejected[site]`。
- `view.test.mjs`：ORCID 行的显示条件和 `needsYou`。

**离线浏览器（`npm run test:browser`）**

- 用 Playwright `route` 模拟 `orcid.org/signin`：表单延迟渲染、密码错误提示、`#totp`、授权页。检查：只在工作窗口里填表；回跳地址不对时不给凭证；被拒一次就停；两步验证时关窗口并记下；授权页时留窗口。

**真实浏览器（`npm run e2e:browser`）**，需要你配合：

1. 你在测试浏览器里先允许 SIAM 期刊和 orcid.org，然后用 ORCID 登录一次 simax.siam.org。我只核对 `credentialSummary` 里出现打码的 `orcid`，不读密码。
2. 等 ORCID 和 SIAM 都过期，或者由你在 orcid.org 手动登出（我不碰登出链接），然后 `tracker.runPlatform('aip')`：最小化窗口应当自动经 ORCID 回到 SIAM，读出稿件，窗口自己关掉。看日志和耗时。
3. 错误密码：在账号页把 ORCID 密码改错 → 只提交一次 → 账号页标红，下一轮不再开窗口。改回来以后恢复。
4. 不带 Cookie 的隔离上下文里，用假邮箱在 orcid.org 提交一次，记下错误提示的真实标签和文字，补进 `loginErrorText`（这样不会碰到你的真账号）。
5. 你如果在 MDPI、Springer Nature、Wiley 上关联了 ORCID，各跑一遍第 2 步，核对回跳和关联步骤。没有关联就保持「未核实」，靠 `usedBy` 门槛保护。
6. 两步验证：只有你的账号开了才能测，否则保持「未核实」，用离线测试覆盖。
7. 真实 Edge 跑一遍第 2 步（按记忆里的做法，用一条长连接）。
