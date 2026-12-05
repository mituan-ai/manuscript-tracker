<p align="center">
  <img src="assets/readme/hero.en.svg" width="100%" alt="mituan Manuscript Tracker: every manuscript, one tracker. Checks IEEE, Elsevier and other submission systems in the background and notifies you when a status changes.">
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://tracker.eonmaze.com/">Website</a> ·
  <a href="https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd">Edge Add-ons</a> ·
  <a href="https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo">Chrome Web Store</a> ·
  <a href="#install">Install</a> ·
  <a href="#supported-platforms">Supported platforms</a> ·
  <a href="https://github.com/mituan-ai/manuscript-tracker/issues/new/choose">Feedback</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.8.1-2b50c0" alt="Version 0.8.1">
  <img src="https://img.shields.io/badge/Edge%20%7C%20Chrome-Manifest%20V3-9c7633" alt="Edge and Chrome, Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-596070" alt="License: PolyForm Noncommercial 1.0.0"></a>
</p>

<p align="center">
  <img src="assets/readme/showcase.en.png" width="100%" alt="The extension's interface: on the left, the dashboard lists manuscripts by journal, with an expanded TPAMI manuscript showing its status timeline; on the right, the toolbar popup lists active manuscripts and their stages.">
  <br><sub>Left: dashboard · Right: toolbar popup. Manuscript IDs, titles and names in the screenshot are fictional.</sub>
</p>

**mituan Manuscript Tracker** is an Edge / Chrome extension. From your own browser, it signs in to your submission systems on a schedule, gathers the status of all your manuscripts in one place, and sends a desktop notification when a status changes. There is no sign-up and no server. Your accounts are stored encrypted on your computer only. The interface is available in English and Simplified Chinese; it follows your system language by default, and you can switch in "Settings".

## Features

- **Automatic sign-in, background checks**: Connect each type of journal once, either by entering your account or by signing in normally on the submission site. After that, sign-in and checks run in the background. You don't need to keep any submission site open.
- **Organized by journal**: Each journal gets its own card showing the stage of every manuscript: submitted, with editor, under review, awaiting decision, revision, accepted or rejected. You don't need to remember which submission system it is in.
- **Notified on change**: You get a desktop notification and a badge on the icon as soon as a status changes. Every manuscript has a status timeline, and you can export all records as Markdown.
- **Add other sites in one click**: On another submission site's manuscript list, click the extension icon. If manuscripts are found, choose "Track these manuscripts".
- **Accounts stay on your computer**: Accounts are stored encrypted and sent only to the sign-in page of the platform they belong to. Access is read-only: the extension never submits, edits or withdraws a manuscript.

## Supported platforms

The extension works per submission system, so every journal on a supported system can use it. The journals below are examples.

| Submission system | Example journals / conferences | How to connect |
| --- | --- | --- |
| **IEEE** ScholarOne · IEEE Author Portal | TPAMI, TNNLS, TII, TMI, TPWRS, T-ASE and other IEEE journals | Enter your account once; signs in automatically |
| Journals on other ScholarOne servers, such as IEEE/CAA JAS | IEEE/CAA JAS (mc03); SciELO, Duke UP and others on mc04 | Sign in and open the journal's Author Center once |
| IEEE PaperCept | TAC, TCST, L-CSS, CDC, ACC; RA-L, T-RL, ICRA, IROS, CASE | Enter your account once; signs in automatically |
| **Elsevier** Track your submission | Pattern Recognition, Medical Image Analysis, Applied Energy, Neural Networks and more | Tracking link from the submission confirmation email; no sign-in needed |
| **Editorial Manager** | Journals from Springer, Elsevier, PLOS, Cell Press and others | Sign in, then click the extension icon on the Author Main Menu |
| **Springer Nature** Snapp | All BMC journals, Nature journals, Scientific Reports and more | Uses your sign-in in the browser; no password needed |
| **MDPI** | Sensors, Applied Sciences, Remote Sensing, IJMS and all other MDPI journals, including manuscripts where you are a co-author | Uses your MDPI sign-in in the browser; no password needed |
| **Wiley** | Advanced Science, Advanced Functional Materials, Laser & Photonics Reviews and more | Uses your Wiley sign-in in the browser; no password needed |
| **AIP Publishing** | Journal of Applied Physics, Applied Physics Letters and more | Uses your sign-in in the browser; no password needed |
| IOP Publishing | Journal of Physics: Condensed Matter, Nanotechnology and all other IOP journals | Manuscript ID; no sign-in needed |
| APS | PRL, PRX, PRA through PRE and the rest of the Physical Review family | Manuscript code and author surname; no sign-in needed |
| ScholarOne journals of other publishers | Wiley, Taylor & Francis, SAGE, The BMJ and more | Added after you open the journal's Author Center once |
| IFAC PaperPlaza | Automatica, IFAC World Congress and more | Enter your account once; signs in automatically |
| TCCT CMS | CCDC, CCC | Enter your account once; signs in automatically |
| Other submission sites | eJournalPress, OJS and other systems that list manuscripts in a table | Click the extension icon on the manuscript list |

**Not yet supported**: Frontiers, the new Taylor & Francis portal, ACS, Science, OpenReview, and Chinese systems such as CNKI and Magtech.

Don't see your journal? [Request it on GitHub](https://github.com/mituan-ai/manuscript-tracker/issues/new?template=journal.yml) (a screenshot of your manuscript list with titles and names covered helps most), or [email us](mailto:mituan@eonmaze.com?subject=Support%20request%3A%20%28journal%20name%29&body=Hi%2C%20I%20would%20like%20mituan%20Manuscript%20Tracker%20to%20support%20this%20journal.%0A%0AJournal%3A%0APublisher%3A%0ASubmission%20site%20URL%20%28the%20sign-in%20or%20home%20page%3B%20not%20a%20manuscript%20page%29%3A%0A%0AMy%20manuscripts%20on%20this%20site%20%28how%20many%2C%20under%20which%20tab%2C%20current%20status%29%3A%0A%0AWhat%20the%20popup%20said%20when%20I%20clicked%20the%20mituan%20icon%20on%20the%20manuscript%20list%3A%0A%0AA%20screenshot%20of%20the%20manuscript%20list%20%28the%20most%20useful%20part%3B%20please%20cover%20titles%2C%20names%20and%20manuscript%20IDs%29%3A%0A).

## Install

Install from your browser's extension store. Updates are automatic.

- **Edge**: open [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd), click "Get", then "Add extension".
- **Chrome**: open the [Chrome Web Store](https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo), click "Add to Chrome", then "Add extension". If it doesn't open (as is usual in mainland China), install with Edge instead.
- **Brave, Vivaldi**: can usually install straight from the Chrome Web Store.
- **Opera**: first add the official "Install Chrome Extensions" extension, then install from the Chrome Web Store.

When the extension is installed, the browser opens a page that says it was installed successfully. Choose your journal types and connect your accounts there.

If you installed the zip manually before: on the extensions page (`edge://extensions` or `chrome://extensions`), click "Remove" on the old card, install from the store, and connect your accounts again. The manually installed version no longer gets updates.

## Usage

Click the mituan icon on the toolbar, then "Dashboard". Connect each platform you submit to:

| Platform | How to connect |
| --- | --- |
| IEEE, PaperCept, IFAC PaperPlaza, TCCT | On the "Accounts" tab, enter your account and click "Save and verify". Or just sign in normally on the submission site once; the extension remembers an account after a successful sign-in (you can turn this off in "Settings"). |
| IEEE/CAA JAS and other journals on mc03 or mc04 | Sign in and open the journal's Author Center once; it is checked automatically from then on. You can also add the account on the "Accounts" tab. |
| Elsevier | Open the "Track your submission" link from the submission confirmation email, click the extension icon on that page, then "Track this manuscript". You can also paste the link on the "Accounts" tab. |
| IOP, APS | Enter the manuscript IDs on the "Accounts" tab (for APS, add the surname of one of the first three authors). |
| MDPI | Click "Connect MDPI" on the "Accounts" tab, or click the extension icon on susy.mdpi.com and then "Connect MDPI". Just stay signed in to MDPI in the browser. |
| Wiley | Click "Connect Wiley" on the "Accounts" tab, or click the extension icon on authors.wiley.com and then "Connect Wiley". Just stay signed in to Wiley in the browser. |
| Springer Nature | Click "Connect Springer Nature" on the "Accounts" tab, or click the extension icon on submission.springernature.com and then "Connect Springer Nature". Just stay signed in to Springer Nature in the browser. |
| AIP Publishing | Click "Connect AIP" on the "Accounts" tab, or click the extension icon on a journal site such as jap.peerx-press.org and then "Connect AIP". AIP journals you sign in to in the browser are then added automatically. |
| Other submission sites | Sign in and open the page that lists your manuscripts, such as the Author Main Menu in Editorial Manager. Click the extension icon and choose "Track these manuscripts" if manuscripts are found; it then updates in the background. For sites outside the list of common submission systems, the browser asks once whether to allow access. |

Everything after that is automatic. All platforms are checked every 4 hours by default; you can change this to every hour or every 12 hours in "Settings". Click the toolbar icon to see active manuscripts grouped by journal. The dashboard lists all manuscripts; open one to see its status timeline.

For MDPI, Wiley, AIP, Springer Nature and sites added through generic recognition, the extension does not store a password. It refreshes using your browser's existing sign-in. When that sign-in expires, the panel tells you, and opening the page once more brings it back. Sites you haven't allowed access to are updated only when you open that page.

## Accounts and privacy

- **Encrypted storage**: Passwords are encrypted with AES-GCM and kept in the browser's extension storage. The key is generated by the browser, cannot be exported, and stays on your computer.
- **Sent only to their own platform**: The code has a domain allowlist (`CREDENTIAL_ORIGINS` in `lib/http.js`), so each account goes only to the sign-in address of its platform. Scripts on web pages can't read your passwords.
- **Read-only**: The extension opens only the pages needed to read status. It never submits, edits or withdraws a manuscript.
- **No server**: The extension connects only to the submission platforms you use. The site access requested at install covers only academic submission systems and publishers' status services, and platforms you haven't connected are never contacted.
- **No repeated password attempts**: If a platform rejects a password once, the extension stops retrying automatically until you update it, so your account doesn't get locked or hit a CAPTCHA.
- **Encrypted backup**: "Export" in "Settings" saves a file encrypted with a password you choose, to restore your accounts and records on another computer. The password cannot be recovered.
- **Clear everything**: "Clear all" in "Settings" deletes all accounts, keys and records. Uninstalling the extension deletes them too.

## FAQ

<details>
<summary><b>Do I need to keep the submission sites open?</b></summary>

No. Sign-in and checks run in the background. Even after you close all browser windows, the extension keeps checking on schedule as long as the browser is still running in the background. In Edge, "Settings → System and performance → Continue running background extensions and apps when Microsoft Edge is closed" is on by default. In Chrome, the setting is "Settings → System → Continue running background apps when Google Chrome is closed". No checks run while the browser is fully quit or the computer is off; missed checks run as soon as you open the browser again.

</details>

<details>
<summary><b>Why does ScholarOne keep signing me out?</b></summary>

All IEEE journal sites share one session, so opening any site's home page from a bookmark or the address bar signs you out of all of them. The extension first opens the sign-in pages of every site it needs, then submits the accounts one by one, so all sites stay signed in at once. If you have used ScholarOne in the last 10 minutes, or you are on a ScholarOne page right now, the extension skips that round so it doesn't interrupt you.

</details>

<details>
<summary><b>Why did a small window pop up?</b></summary>

Some sign-ins only work in a real page, for example behind the firewall on the IEEE account page, or when ScholarOne occasionally shows a Cloudflare check. In those cases the extension fills in the form in a minimized window and closes it when done, usually within seconds. If a CAPTCHA or human verification appears, the window stays open and you get a notification asking you to handle it.

</details>

<details>
<summary><b>Will I get too many notifications?</b></summary>

The first check only records manuscripts and sends no notifications. After that, newly found manuscripts trigger a notification only if they were submitted within the last 30 days. A manuscript that appears in both ScholarOne and IEEE Author Portal notifies you only once. If you resubmit under the same title after a decision such as Reject and Resubmit, the old manuscript is automatically counted as revised.

</details>

<details>
<summary><b>Is there a Tampermonkey userscript version?</b></summary>

No. A userscript runs only while you have the matching page open, so it can't check in the background after you close the page, sign in automatically or send desktop notifications. Those are the most useful parts of this tool. Installing the extension is as easy as installing a userscript.

</details>

<details>
<summary><b>How do I report a problem?</b></summary>

We recommend Settings → Report a problem → "Report on GitHub" in the dashboard: the extension copies the diagnostics and opens a [GitHub form](https://github.com/mituan-ai/manuscript-tracker/issues/new?template=bug.yml). To report privately, click "Email us" or write to mituan@eonmaze.com.

Either way, please include:

- The journal or submission site (e.g. Sensors / susy.mdpi.com)
- What you saw and what you expected; copy any message word for word
- Your steps, and whether it happens every time
- A screenshot of the extension and one of the submission site (cover titles, names and manuscript IDs)
- The diagnostics (copied by the button above; no accounts, passwords or titles)

A one-line "it doesn't work" is hard to track down; a couple more sentences save a round of questions. GitHub is public.

</details>

<details>
<summary><b>The extension was turned off after an update?</b></summary>

Version 0.7 added access to common submission systems in one go, and 0.8 added the Wiley and AIP Publishing sites. When an extension asks for new permissions, the browser turns it off until you confirm: open the extensions page (`edge://extensions` or `chrome://extensions`) and click "Enable" or "Accept permissions" on the mituan Manuscript Tracker card. Your accounts and records are kept.

</details>

## Development

Plain JavaScript (Manifest V3) with no build step. After making changes, click "Reload" on the extensions page.

```text
background.js        scheduling, notifications, message handling
adapters/            one file per platform: rex, scholarone, paperplaza, tcct, elsevier, iop, aps, mdpi, wiley, aip, snapp, web (generic recognition)
content/login.js     fills in forms in sign-in windows; remembers sign-ins in your tabs
content/capture.js   recognizes manuscripts when you open a site you've added
lib/scan.js          generic recognition: finds manuscript tables on any page
lib/vault.js         encrypted account storage
lib/http.js          requests, domain allowlist, block detection
lib/extract.js       page parsing (runs with DOMParser in an offscreen document)
lib/worker.js        minimized sign-in windows
lib/store.js         manuscript merging, status history, settings
lib/normalize.js     status classification, dates
lib/view.js          manuscript view for the UI: grouping by journal, filters, problem hints
ui/                  popup and dashboard
site/                website (product overview and install guide)
deploy/              website nginx config and deployment steps
```

```bash
npm install          # installs linkedom, used only by the tests
npm test             # parsers, generic recognition, status classification, merging, RSA encryption
npm run deploy       # for development: copies to a Windows folder (under WSL); then click "Reload"
npm run package      # packs dist/manuscript-tracker-<version>.zip for the extension stores (without the manifest key)
npm run build:site   # builds the website into dist/site/
npm run deploy:site  # publishes the website to the server; see deploy/README.md for first-time setup
```

Parser tests that use real pages read them from `test/fixtures.local/`. Those pages contain personal submission data and are listed in `.gitignore`; without them, the related tests are skipped. In the extension's service worker console, `tracker.runPlatform('scholarone', { force: true })` runs one platform manually. Run logs are at the bottom of the "Settings" tab.

## License

This project is licensed under [PolyForm Noncommercial 1.0.0](LICENSE). Personal study and research, and noncommercial use by universities, research institutions, charities and similar organizations, may use, modify and distribute it for free; distributions must keep the license and copyright notice. Commercial use of any kind is not permitted.

<p align="center"><sub>Made by <a href="https://mituan-ai.github.io/">mituan</a> · <a href="https://tracker.eonmaze.com/">tracker.eonmaze.com</a></sub></p>
