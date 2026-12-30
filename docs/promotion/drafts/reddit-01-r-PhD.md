版块：r/PhD（第 4 条版规允许分享自己做的、在 GitHub 上公开代码、无付费档的工具）
发帖账号：u/mituan-ai

## Title

Made a free browser extension that checks ScholarOne / Editorial Manager status so I don't have to

## Body

PhD student here (control engineering, in China). Like a lot of people in this sub I had a habit of logging into ScholarOne and Editorial Manager way too often, just to see "Under Review" again. Eventually I automated it.

It's a Chrome/Edge extension. You log in to the journal site once and it picks up your manuscripts. After that it checks in the background (every 4 hours by default) and sends a notification when something changes, like Under Review going to Required Reviews Completed. Each manuscript gets a dated history too, so you can see how long it has sat in each stage instead of guessing.

This sub is careful about tools, which I think is right, so here's how it handles data:

- It runs in your browser and talks to the journal sites directly. No account, and no server of mine in between.
- If you let it remember a login so it can sign back in by itself, the password is encrypted locally and only ever sent to that site's own login page.
- It only reads status. It can't submit, edit or withdraw anything.
- It's free, with no paid tier or trial. The code is on GitHub: https://github.com/mituan-ai/manuscript-tracker. To be upfront about the license: it's source-available (PolyForm Strict, free for personal and academic use), not an OSI open-source license.

Supported: ScholarOne (IEEE, Wiley, T&F, Sage...), Editorial Manager (Elsevier, Springer, PLOS...), Elsevier's newer submission system, Springer Nature, MDPI, IEEE Author Portal, OpenReview, EasyChair, and a long tail of smaller systems. No Firefox or Safari, sorry.

If your journal uses something it doesn't cover, or it breaks on your account, tell me here or open an issue on GitHub. Adding new sites is most of what I work on now.

Chrome: https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo
Edge: https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd
