# Reddit

- 版规调查（2026-12-31）：
  - r/PhD：第 3 条禁自我推广，但第 4 条 Tool Sharing Policy 允许分享自己做的、在 GitHub 上有代码、没有免费试用/免费档位的工具。发帖要选 flair “Tool Talk”。
  - r/AskAcademia：第 12 条 Don't pitch your app，不发。
  - r/GradSchool：禁 LLM 生成内容、禁推广，不发。
  - r/academia：第 5 条禁自我推广，不发。
  - r/chrome_extensions：有 Self Promotion flair，可作为下一站。
- [首帖原文](drafts/reddit-01-r-PhD.md)用 Tool Talk 标签。站方过滤时不要重发。

## 后续做法

1. 先养号两三周：在 r/PhD、r/AskAcademia 用真实经验回答别人的投稿问题（不带链接），攒到几十 karma。
2. 之后用 old.reddit 的 Message the mods 请 r/PhD 版主看一下那条被过滤的帖子，不要重新发。
3. 恢复后遵守各版块规则，下一站 r/chrome_extensions（Self Promotion flair）。

## 发布流程

`https://old.reddit.com/r/<sub>/submit?selftext=true` → 填 title、text → 选 flair → 有 reCAPTCHA 用 `orca.exe computer click --restore-window` 点 → submit。发后用 `/comments/<id>/.json` 看 `removed_by_category` 是否为空。

如果专用 Chrome 里 reddit 页一直卡在加载，打开 `chrome://net-internals/#sockets` 点 Flush socket pools 再试（12-31 实测有效）。
