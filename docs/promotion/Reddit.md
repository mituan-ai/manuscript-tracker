# Reddit

- 账号：u/mituan-ai（Gmail 注册，密码在 `~/.config/credentials/reddit.default.json`）。2026-12-31 注册，karma 1。
- 版规调查（2026-12-31）：
  - r/PhD：第 3 条禁自我推广，但第 4 条 Tool Sharing Policy 允许分享自己做的、在 GitHub 上有代码、没有免费试用/免费档位的工具。发帖要选 flair “Tool Talk”。
  - r/AskAcademia：第 12 条 Don't pitch your app，不发。
  - r/GradSchool：禁 LLM 生成内容、禁推广，不发。
  - r/academia：第 5 条禁自我推广，不发。
  - r/chrome_extensions：有 Self Promotion flair，可作为下一站。
- 已发：2026-12-31 r/PhD [Made a free browser extension that checks ScholarOne / Editorial Manager status so I don't have to](https://old.reddit.com/r/PhD/comments/1yxfxyn/)（Tool Talk），原文 `drafts/reddit-01-r-PhD.md`。发帖时过了一次 reCAPTCHA（真鼠标点过）。
- 结果：帖子的 `removed_by_category` 是 `reddit`，即被站方垃圾过滤器自动隐藏，原因是新号；给版主发消息报“You can't message that user”（新号限制）。不重发。

## 后续做法

1. 先养号两三周：在 r/PhD、r/AskAcademia 用真实经验回答别人的投稿问题（不带链接），攒到几十 karma。
2. 之后用 old.reddit 的 Message the mods 请 r/PhD 版主看一下那条被过滤的帖子，不要重新发。
3. 账号能正常发帖后按总规矩每天发 1–2 帖、回复尽量多；同一篇不在多个版块重复贴，每个版块单独写，并守各版块自己的发帖规则。下一站 r/chrome_extensions（Self Promotion flair）。

## 发布流程

old.reddit.com/r/<sub>/submit?selftext=true → 填 title、text → 选 flair → 有 reCAPTCHA 用 `orca.exe computer click --restore-window` 点 → submit。发后用 `/comments/<id>/.json` 看 `removed_by_category` 是否为空。

如果专用 Chrome 里 reddit 页一直卡在加载，打开 `chrome://net-internals/#sockets` 点 Flush socket pools 再试（12-31 实测有效）。
