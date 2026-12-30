站点：Hacker News（Show HN）
账号：mituan_ai

## Title

Show HN: A browser extension that checks journal submission portals for you

## URL

https://github.com/mituan-ai/manuscript-tracker

## Text

I'm a PhD student. After submitting a paper you mostly wait, and the waiting comes with a habit of logging into ScholarOne or Editorial Manager every day to read "Under Review" one more time. Each publisher runs its own portal, often several, and each one has its own login.

So I wrote a Chrome/Edge extension that does the checking. You log in to a portal once, it finds the manuscripts on your account, and then it polls in the background (every 4 hours by default) and notifies you when a status changes. It keeps a dated history per manuscript, which turned out to be the part I look at most.

Everything runs in the browser. There is no backend of mine; the extension talks to the portals directly with your session, or with a saved login that's encrypted locally (AES-GCM, non-exportable key) and only sent to that portal's own login page. It never submits or edits anything.

Most of the work is adapters. ScholarOne, Editorial Manager, Elsevier's newer system, Springer Nature, MDPI, OpenReview and EasyChair cover a lot of people, but there's a long tail: society systems, Chinese journal platforms, one-off OJS installs. Some of these need a form POST with tokens scraped from the previous page, some render status only after a script runs, and a few log you out of every other tab when a second session appears. Most requests for a new site come in through the extension's feedback button.

It's free. The source is on GitHub under PolyForm Strict (free for personal and academic use, no redistribution), so it's source-available rather than OSI open source. No Firefox or Safari yet.

Happy to answer questions about the adapters or the MV3 background-polling constraints.
