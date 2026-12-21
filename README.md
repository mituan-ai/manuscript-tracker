<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="mituan 投稿追踪：所有投稿，一处追踪。自动查询 IEEE、Elsevier 等投稿系统的稿件状态，状态一变就通知你。">
</p>

<p align="center">
  <b>简体中文</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="https://tracker.eonmaze.com/">官网</a> ·
  <a href="https://tracker.eonmaze.com/status.html">投稿状态解读</a> ·
  <a href="https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd">Edge 加载项</a> ·
  <a href="https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo">Chrome 应用商店</a> ·
  <a href="#安装">安装</a> ·
  <a href="#支持范围">支持范围</a> ·
  <a href="https://github.com/mituan-ai/manuscript-tracker/issues/new/choose">反馈问题</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-2b50c0" alt="版本 1.0.0">
  <img src="https://img.shields.io/badge/Edge%20%7C%20Chrome-Manifest%20V3-9c7633" alt="Edge 和 Chrome，Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict%201.0.0-596070" alt="许可证 PolyForm Strict 1.0.0"></a>
</p>

<p align="center">
  <img src="assets/readme/showcase.png" width="100%" alt="扩展界面：左边是追踪面板，按期刊列出稿件，展开的 TPAMI 稿件显示状态时间线；右边是工具栏弹窗，列出进行中的稿件和所处阶段。">
  <br><sub>左：追踪面板 · 右：工具栏弹窗。截图里的稿件号、标题和人名均为虚构。</sub>
</p>

**mituan 投稿追踪**是一个 Edge / Chrome 扩展。它在你自己的浏览器里定时登录各投稿系统，把所有稿件的状态汇总到一处，状态有变化时发桌面通知。无需注册，查询在本机完成，账号加密保存在浏览器中。界面有简体中文和英文两种，默认跟随系统语言，可在「设置」里切换。

## 核心功能

- **自动登录，后台查询**：每类期刊只需连接一次账号，填写或在投稿网站上正常登录一次都可以。之后的登录和查询都在后台完成，不用开着任何投稿网页。
- **按期刊组织**：每本期刊一张卡片，标出每篇稿件所处的阶段：已投稿、编辑处理、审稿中、待决定、需修改、接收或拒稿。你不用关心它在哪个投稿系统里。
- **变化即通知**：状态一变就发桌面通知，图标上显示角标。每篇稿件都有状态时间线，全部记录可以导出成 Markdown。
- **一键添加其他网站**：在其他投稿网站的稿件列表页点扩展图标，识别到稿件时会出现「追踪这些稿件」。
- **账号只在本机**：账号加密存储，只发往所属平台的登录地址；只读访问，不会提交、修改或撤回任何稿件。

## 支持范围

扩展按投稿系统接入，同一系统上的期刊都能用，下表的期刊只是举例。

| 投稿系统 | 代表期刊 / 会议 | 怎么连接 |
| --- | --- | --- |
| **IEEE** ScholarOne · IEEE Author Portal | TPAMI、TNNLS、TII、TMI、TPWRS、T-ASE 等 IEEE 期刊 | 填写账号或在投稿网站登录一次 |
| IEEE/CAA JAS 等 ScholarOne 其他服务器上的期刊 | IEEE/CAA JAS（mc03），mc04 上的 SciELO、Duke UP 等 | 登录并打开一次该期刊的作者中心 |
| IEEE PaperCept | TAC、TCST、L-CSS、CDC、ACC，RA-L、T-RL、ICRA、IROS、CASE | 填一次账号，自动登录 |
| **Elsevier** 新版投稿（Submit your manuscript） | Food Chemistry 等使用 submit.editorialmanager.com 的期刊 | 登录后打开 Submissions，自动连接 |
| **Elsevier** Track your submission | Pattern Recognition、Medical Image Analysis、Applied Energy、Neural Networks 等 | 投稿确认邮件里的追踪链接，无需登录 |
| **Editorial Manager** | Springer、Elsevier、PLOS、Cell Press 等出版社的期刊 | 登录后在作者主菜单点扩展图标 |
| **Springer Nature** Snapp 和统一后台 | BMC、Nature 系列、Scientific Reports 等 | 登录后打开任一平台的 Your submissions，自动连接 |
| **MDPI** | Sensors、Applied Sciences、Remote Sensing、IJMS 等全部期刊 | 登录一次，自动连接 |
| **Wiley** | Advanced Science、Advanced Functional Materials、Laser & Photonics Reviews 等 | 登录一次，自动连接 |
| **Taylor & Francis** 新投稿门户 | 使用 rp.tandfonline.com 的期刊 | 在投稿门户点扩展图标连接 |
| **ACS Publishing Center** | 使用 publish.acs.org 的 ACS 期刊 | 在作者看板点扩展图标连接 |
| **A&A NESTOR** | Astronomy & Astrophysics | 在 nestor.aanda.org 点扩展图标连接 |
| **AIP Publishing** | Journal of Applied Physics、Applied Physics Letters 等 | 登录一次期刊网站，自动加入 |
| **SIAM** | SIAM 各期刊（如 SIMAX） | 登录期刊网站后点扩展图标连接 |
| AGU GEMS | AGU Advances 等 AGU 期刊 | 登录后在作者主页点扩展图标 |
| eJournalPress | PNAS、ASM 和 GSA 的期刊 | 登录期刊网站后点扩展图标连接 |
| IOP Publishing | Journal of Physics: Condensed Matter、Nanotechnology 等全部期刊 | 填稿件号，无需登录 |
| APS | PRL、PRX、PRA 到 PRE 等 Physical Review 系列 | 填稿件号和作者姓，无需登录 |
| 其他出版社的 ScholarOne 期刊 | Wiley、Taylor & Francis、SAGE、The BMJ 等 | 打开一次该期刊的作者中心后自动加入 |
| IFAC PaperPlaza | Automatica、IFAC 世界大会等 | 填一次账号，自动登录 |
| TCCT CMS | CCDC 中国控制与决策会议、CCC 中国控制会议 | 填一次账号，自动登录 |
| OpenReview | ICLR、NeurIPS、ICML、TMLR | 在 openreview.net 点扩展图标连接，验证码由本人填写 |
| 其他投稿网站 | OJS 等用表格列出稿件的系统 | 在稿件列表页点扩展图标 |

**暂不支持**：Frontiers、Science，以及知网、玛格泰克等中文期刊系统。

没有你投稿的期刊？通过 [GitHub](https://github.com/mituan-ai/manuscript-tracker/issues/new?template=journal.yml) 或[邮件](mailto:mituan@eonmaze.com?subject=%E5%B8%8C%E6%9C%9B%E6%94%AF%E6%8C%81%EF%BC%9A%EF%BC%88%E6%9C%9F%E5%88%8A%E5%90%8D%E7%A7%B0%EF%BC%89&body=%E4%BD%A0%E5%A5%BD%EF%BC%8C%E6%88%91%E5%B8%8C%E6%9C%9B%20mituan%20%E6%8A%95%E7%A8%BF%E8%BF%BD%E8%B8%AA%E6%94%AF%E6%8C%81%E4%B8%8B%E9%9D%A2%E7%9A%84%E6%9C%9F%E5%88%8A%E3%80%82%0A%0A%E6%9C%9F%E5%88%8A%E5%90%8D%E7%A7%B0%EF%BC%9A%0A%E5%87%BA%E7%89%88%E7%A4%BE%EF%BC%9A%0A%E6%8A%95%E7%A8%BF%E7%BD%91%E7%AB%99%E7%BD%91%E5%9D%80%EF%BC%88%E7%99%BB%E5%BD%95%E9%A1%B5%E6%88%96%E9%A6%96%E9%A1%B5%E5%8D%B3%E5%8F%AF%EF%BC%8C%E4%B8%8D%E7%94%A8%E8%B4%B4%E7%A8%BF%E4%BB%B6%E9%A1%B5%EF%BC%89%EF%BC%9A%0A%0A%E6%88%91%E7%9A%84%E7%A8%BF%E4%BB%B6%E5%9C%A8%E8%BF%99%E4%B8%AA%E7%BD%91%E7%AB%99%E4%B8%8A%E7%9A%84%E6%83%85%E5%86%B5%EF%BC%88%E6%9C%89%E5%87%A0%E7%AF%87%E3%80%81%E5%9C%A8%E5%93%AA%E4%B8%AA%E6%A0%8F%E7%9B%AE%E3%80%81%E7%8E%B0%E5%9C%A8%E6%98%AF%E4%BB%80%E4%B9%88%E7%8A%B6%E6%80%81%EF%BC%89%EF%BC%9A%0A%0A%E5%9C%A8%E7%A8%BF%E4%BB%B6%E5%88%97%E8%A1%A8%E9%A1%B5%E7%82%B9%E5%B7%A5%E5%85%B7%E6%A0%8F%E4%B8%8A%E7%9A%84%20mituan%20%E5%9B%BE%E6%A0%87%E5%90%8E%EF%BC%8C%E5%BC%B9%E7%AA%97%E9%87%8C%E5%86%99%E4%BA%86%E4%BB%80%E4%B9%88%EF%BC%9A%0A%0A%E7%A8%BF%E4%BB%B6%E5%88%97%E8%A1%A8%E9%A1%B5%E7%9A%84%E6%88%AA%E5%9B%BE%EF%BC%88%E8%AF%B7%E9%81%AE%E4%BD%8F%E7%A8%BF%E4%BB%B6%E6%A0%87%E9%A2%98%E3%80%81%E5%A7%93%E5%90%8D%E5%92%8C%E7%A8%BF%E4%BB%B6%E7%BC%96%E5%8F%B7%EF%BC%89%EF%BC%9A%0A)告诉我们。

## 安装

从浏览器的扩展商店安装，之后会自动更新。

- **Edge**：打开 [Edge 加载项](https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd)，点「获取」→「添加扩展」。
- **Chrome**：打开 [Chrome 应用商店](https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo)，点「添加至 Chrome」→「添加扩展程序」。打不开的话（例如在中国大陆），可以改用 Edge 浏览器安装。
- **Brave、Vivaldi**：一般可以直接从 Chrome 应用商店安装。
- **Opera**：先安装官方的「Install Chrome Extensions」扩展，再从 Chrome 应用商店安装。

装好后浏览器会自动打开写着「安装成功」的页面，在那里选择期刊类型、连接账号。

以前用 zip 手动安装过的：移除会删掉本机的账号和稿件记录，所以先在旧版的「设置」里点「导出备份」（旧版没有这个按钮就跳过），再在扩展页（`edge://extensions` 或 `chrome://extensions`）点旧版卡片上的「移除」，从商店安装后在「设置」里点「从备份恢复」。手动安装的版本以后不再更新。

## 使用

点工具栏上的 mituan 图标，再点「追踪面板」。按你投稿的平台选一种方式连接：

| 平台 | 怎么连接 |
| --- | --- |
| IEEE、PaperCept、IFAC PaperPlaza、TCCT | 在「账号」页填写账号并点「保存并验证」；或者直接在投稿网站上正常登录一次，扩展会记下这次成功登录的账号（可在设置里关闭）。 |
| IEEE/CAA JAS 等 mc03、mc04 上的期刊 | 登录并打开该期刊的 Author Center 一次，之后自动查询；也可以在「账号」页填写账号。 |
| Elsevier | 打开投稿确认邮件里的「Track your submission」链接，在追踪页上点扩展图标，再点「追踪这篇稿件」；也可以把链接粘贴到「账号」页。 |
| IOP、APS | 在「账号」页填写稿件号（APS 另加前三位作者之一的姓）。 |
| MDPI、Wiley、Springer Nature | 在投稿网站登录一次，打开你的稿件列表，就自动连接；也可以在「账号」页点「连接」。自动连上的 MDPI 要记住账号，在「账号」页点一次「允许」。 |
| AIP Publishing | 登录一次你投稿的期刊网站（如 jap.peerx-press.org），这本期刊就自动加入。 |
| SIAM | 登录期刊网站（如 simax.siam.org），点扩展图标连接。 |
| AGU | 登录 AGU Advances 投稿系统（GEMS），在作者主页点扩展图标，再点「追踪这些稿件」。 |
| 其他投稿网站 | 登录后打开列出你稿件的页面，例如 Editorial Manager 的作者主菜单（Author Main Menu）或「Submissions Being Processed」。点扩展图标，识别到稿件时点「追踪这些稿件」，之后会在后台更新（不在常见投稿系统名单里的网站，浏览器会再问你一次是否允许访问）。 |

之后的事都是自动的：所有平台默认每 4 小时查一次，可以在「设置」里改成每 1 小时或每 12 小时。点工具栏图标能看到按期刊分组的进行中稿件。追踪面板里有全部稿件，点开一篇可以看它的状态时间线。

你在投稿网站登录时，扩展会记下账号（可在设置里关闭）。登录过期后，扩展在最小化窗口里自动重新登录；要验证码时会通知你。通过通用识别添加的网站不保存密码，登录过期时面板上会提示，再打开一次那个页面就好。没有允许访问的网站，打开那个页面、点扩展图标时更新。

## 账号与隐私

- **加密存储**：账号密码用 AES-GCM 加密后存在浏览器的扩展存储里。密钥由浏览器生成，不可导出，只存在本机。
- **只发往所属平台**：代码里有域名白名单（`lib/http.js` 的 `CREDENTIAL_ORIGINS`），每个账号只发往它所属平台的登录地址。自动登录时，密码只填进它所属网站的登录表单。
- **只读**：只打开查看状态需要的页面，不会提交、修改或撤回任何稿件。
- **本机查询**：浏览器直接访问投稿平台。只有你提交反馈时，扩展才把说明和诊断信息发给 mituan，诊断可预览或取消，详见[隐私说明](https://tracker.eonmaze.com/privacy.html)。
- **不反复试密码**：密码被平台拒绝一次后，扩展会停止自动重试，等你更新密码，以免账号被锁定或触发验证码。
- **加密备份**：「设置」里的「导出备份」生成一个用你设定的密码加密的文件，可在其他电脑上恢复账号和记录。密码无法找回。
- **一键清除**：「设置」里的「全部清除」会删除所有账号、密钥和记录；卸载扩展也会一并删除。

## 常见问题

<details>
<summary><b>要一直开着投稿网站吗？</b></summary>

不用。登录和查询都在后台完成。关掉所有浏览器窗口后，只要浏览器还在后台运行，扩展就会继续定时查询。Edge 的「设置 → 系统和性能 → 在 Microsoft Edge 关闭后继续运行后台扩展和应用」默认是打开的；Chrome 对应的是「设置 → 系统 → 关闭 Google Chrome 后继续运行后台应用」。彻底退出浏览器或关机期间不会查询，下次打开浏览器时会马上补上。

</details>

<details>
<summary><b>ScholarOne 动不动就掉线？</b></summary>

所有 IEEE 期刊站点共用一个会话，从书签或地址栏打开任何一个站点首页，都会让全部站点退出登录。扩展会先打开所有要登录站点的登录页，再逐个提交账号，让各站点同时保持登录。你最近 10 分钟用过 ScholarOne，或者正停在 ScholarOne 页面上时，扩展会跳过这一轮，不打断你。

</details>

<details>
<summary><b>为什么弹出了一个小窗口？</b></summary>

登录过期、或者登录只能在真实页面里完成（例如 IEEE 账号页的防火墙、ScholarOne 偶尔出现的 Cloudflare 检查）时，扩展会在最小化窗口里自动登录，完成后自动关闭，通常只需几秒。遇到验证码或人机验证时，窗口会保留，并发通知请你处理。

</details>

<details>
<summary><b>通知会不会太多？</b></summary>

第一次查询只记录，不发通知。之后新出现的稿件，只有投稿时间在 30 天内的才会提醒。同一篇稿件同时出现在 ScholarOne 和 IEEE Author Portal 时只通知一次。如果你收到 Reject and Resubmit 一类的决定后用同一标题向原期刊重新投稿，旧稿件会自动算作已修回。

</details>

<details>
<summary><b>有油猴（Tampermonkey）脚本版吗？</b></summary>

没有。油猴脚本只在你打开对应网页时运行，做不到关掉网页后的后台查询、自动登录和桌面通知，而这些正是这个工具最有用的地方。安装扩展和安装油猴脚本一样简单。

</details>

<details>
<summary><b>遇到问题怎么反馈？</b></summary>

在追踪面板「设置 → 反馈问题」中提交。查不到稿件时，打开投稿网站的稿件列表，点扩展图标反馈。

mituan@eonmaze.com

</details>

<details>
<summary><b>更新到新版本后扩展被停用了？</b></summary>

0.7 一次性加入了常见投稿系统的访问权限，0.8 又加入了 Wiley 和 AIP Publishing 的网站。浏览器遇到新权限时会先停用扩展，等你确认：打开扩展页（`edge://extensions` 或 `chrome://extensions`），在 mituan 投稿追踪的卡片上点「重新启用」或「接受权限」即可。账号和稿件记录都还在。

</details>

## 开发

纯 JavaScript（Manifest V3），不需要构建，改完在扩展页点「重新加载」即可。各平台的验证情况见[平台覆盖清单](docs/platform-coverage.md)。

```text
background.js        调度、通知、消息处理
adapters/            各投稿系统的适配器和通用网页识别
content/login.js     登录窗口里自动填表；在你的标签页里记下登录
content/capture.js   你打开已添加的网站时，顺手识别稿件
lib/scan.js          通用识别：在任意页面里找稿件表格
lib/vault.js         账号加密存储
lib/http.js          请求、域名白名单、拦截检测
lib/extract.js       页面解析（在 offscreen 文档里用 DOMParser 运行）
lib/worker.js        最小化登录窗口
lib/store.js         稿件合并、状态历史、设置
lib/normalize.js     状态归类、日期
lib/view.js          界面用的稿件视图：按期刊归并、筛选、问题提示
ui/                  弹窗和追踪面板
site/                官网（产品介绍与安装教程）
deploy/              官网的 nginx 配置与部署步骤
```

```bash
npm install          # 安装测试依赖 linkedom 和 playwright-core
npm test             # 解析器、通用识别、状态归类、合并逻辑、RSA 加密
npm run test:browser # 隔离浏览器离线回归，可用 CHROME_BIN 指定 Chrome for Testing 路径
npm run deploy       # 开发用：复制到 Windows 目录（WSL 下），在扩展页点「重新加载」
npm run package      # 打包成上传到扩展商店的 dist/manuscript-tracker-<版本>.zip（去掉 manifest 里的 key）
npm run build:site   # 生成官网到 dist/site/
npm run deploy:site  # 发布官网到服务器，首次部署见 deploy/README.md
```

解析器测试用的真实页面放在 `test/fixtures.local/`，含个人投稿数据，已加入 `.gitignore`；没有这些样本时，相关测试会自动跳过。在扩展的 service worker 控制台里可以用 `tracker.runPlatform('scholarone', { force: true })` 手动运行一个平台，运行日志在「设置」页最下面。

## 许可

本项目采用 [PolyForm Strict 1.0.0](LICENSE) 许可。个人学习和研究，以及高校、科研机构、公益组织等非商业用途，都可以免费使用。不允许修改、再分发或任何商业用途。

<p align="center"><sub>由 <a href="https://mituan-ai.github.io/">谜团 mituan</a> 出品 · <a href="https://tracker.eonmaze.com/">tracker.eonmaze.com</a></sub></p>
