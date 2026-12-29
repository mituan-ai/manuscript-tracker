<p align="center">
  <img src="assets/readme/hero.en.svg" width="100%" alt="mituan Manuscript Tracker: every manuscript, one tracker. Checks IEEE, Elsevier and other submission systems in the background and notifies you when a status changes.">
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://tracker.eonmaze.com/">Website</a> ·
  <a href="https://tracker.eonmaze.com/status.html">Status guide</a> ·
  <a href="https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd">Edge Add-ons</a> ·
  <a href="https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo">Chrome Web Store</a> ·
  <a href="#install">Install</a> ·
  <a href="#supported-platforms">Supported platforms</a> ·
  <a href="https://github.com/mituan-ai/manuscript-tracker/issues/new/choose">Feedback</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.6.7-2b50c0" alt="Version 1.6.7">
  <img src="https://img.shields.io/badge/Edge%20%7C%20Chrome-Manifest%20V3-9c7633" alt="Edge and Chrome, Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict%201.0.0-596070" alt="License: PolyForm Strict 1.0.0"></a>
</p>

<p align="center">
  <img src="assets/readme/showcase.en.png" width="100%" alt="The extension's interface: on the left, the dashboard lists manuscripts by journal, with an expanded TPAMI manuscript showing its status timeline; on the right, the toolbar popup lists active manuscripts and their stages.">
  <br><sub>Left: dashboard · Right: toolbar popup. Manuscript IDs, titles and names in the screenshot are fictional.</sub>
</p>

**mituan Manuscript Tracker** is an Edge / Chrome extension. It brings manuscript updates from different submission systems together in one place. Checks run locally without sign-up. Your accounts are stored encrypted on your computer only. The interface is available in English and Simplified Chinese; it follows your system language by default, and you can switch in "Settings".

## Features

- **Automatic sign-in, background checks**: Follow the prompts to enter your credentials or sign in on the submission site. Checks run in the background, so you can close the site. Where supported, the extension uses saved credentials to sign in again when a session expires.
- **Organized by journal**: Each journal gets its own card showing the stage of every manuscript: submitted, with editor, under review, awaiting decision, revision, accepted or rejected. Each manuscript has a status timeline. You can export the records as Markdown.
- **Notified on change**: When a status changes, you get a desktop alert and can also receive notifications via WeChat or on your phone. The toolbar icon shows the unread count.
- **Add other sites in one click**: On another submission site's manuscript list, click the extension icon. If manuscripts are found, choose "Track these manuscripts".

If it saves you time, [a star on GitHub](https://github.com/mituan-ai/manuscript-tracker) helps others find it.

## Supported platforms

**IEEE** (TPAMI, TII, ICRA, CDC), **Elsevier**, **Springer Nature**, **Science**, **Cell Press**, **PLOS**, **Frontiers**, **Wiley**, **MDPI**, **Taylor & Francis**, **ACS**, **PNAS**, **OpenReview** (ICLR, NeurIPS, ICML, TMLR), **IOP**, **AIP**, **APS**, **Sage**, **Oxford**, **Cambridge**, **IFAC** (Automatica, Control Engineering Practice, IFAC World Congress, IFAC SYSID).

Also supported are The BMJ, Wolters Kluwer, AMS, SIAM, AGU, ASM, GSA, A&A, Inderscience, Editorial System, Dove Medical Press, Ivyspring (including IJMS and Theranostics), PeerJ, Optica, JCI (including JCI Insight), Magtech (including Acta Geographica Sinica and Journal of Mechanical Engineering), TCCT (Chinese Control Conference), EasyChair, IEEE EDS/IES conferences, SciELO and Duke UP.

**In testing** CNKI submission system (`*.cbpt.cnki.net`), Science Press SciCloud, Chinese Medical Association journals, Qinyun (China Soft Science), Transactions of China Electrotechnical Society (Magtech JournalX3), IEICE, SPIE, OAE Publishing, SSPH+ (including International Journal of Public Health), AME, Scholastica, OJS 2.x (including Journal of Environmental Informatics), Tech Science Press IJS (including CMC), cmsworkshops (including ICASSP), HotCRP and EDAS (including IEEE ISIT)

### How to connect

For Sage, Oxford, Cambridge, The BMJ, SciELO and Duke UP, only journals using ScholarOne are supported. For PLOS, Cell Press and Wolters Kluwer, only journals using Editorial Manager are supported.

| Submission system | How to connect |
| --- | --- |
| IEEE Author Portal, ScholarOne, new Elsevier submissions, Springer Nature, Wiley, MDPI, AIP | Sign in and open the author dashboard or manuscript list |
| Editorial Manager | Click the extension icon on the Author Main Menu |
| PaperCept, IFAC PaperPlaza, TCCT | Enter your credentials under Accounts |
| IEEE EDS/IES conferences | Sign in and click the extension icon, or enter your credentials under Accounts |
| IOP, APS | Enter your manuscript ID. APS also needs the surname of one of the first three authors |
| IEICE | Enter the manuscript ID and password from your “Receipt of Manuscript” email |
| cmsworkshops | Enter the conference code (e.g. ICASSP2027) or Paper Status URL, paper ID and access password from your confirmation email. On the results page, click the extension icon and enter just the access password |
| EDAS (in testing) | Sign in at edas.info, click the extension icon and choose “Track these manuscripts”. Each sign-in requires verification. The extension does not save credentials or sign you in automatically. |
| Elsevier tracking links, AMS | Open the link in your submission email and click the extension icon. After acceptance, you can also enter your AMS ID and Article ID for AMS journals |
| Ivyspring | Sign in to each journal site and click the extension icon on the manuscript status page |
| Magtech | Click the extension icon on the dashboard or in an author folder (new version), or on the author home page (classic). Allow background updates to read the folders |
| Qinyun | Each sign-in requires a CAPTCHA. Sign in on the website, click the extension icon in the author center or manuscript list, choose “Track these manuscripts” and allow background updates |
| Science Press SciCloud | Click the extension icon on each journal’s author page |
| AME | Click the extension icon on a journal’s author list. Once access is granted, open another journal’s author list to add it. |
| OJS 2.x (in testing) | On the author submissions page, click the extension icon → “Track these manuscripts”. Sign-ins are saved per journal. |
| OAE Publishing MESAS | Sign in at www.oaecenter.com, then click the extension icon to connect |
| Scholastica | Sign in at app.scholasticahq.com and click the extension icon to connect. Once you grant access, the extension connects automatically when you open any page while signed in. |
| CNKI, OJS 3 and other sites that list manuscripts in a table | Click the extension icon on the manuscript list page |
| SPIE AuthorHub, PeerJ, Optica Prism, JCI and other platforms | Click the extension icon on the author page |

Don't see your journal? Choose “Request a site” under Settings → Report a problem, or tell us on [GitHub](https://github.com/mituan-ai/manuscript-tracker/issues/new?template=journal.yml) or by [email](mailto:mituan@eonmaze.com?subject=Support%20request%3A%20%28journal%20name%29&body=Hi%2C%20I%20would%20like%20mituan%20Manuscript%20Tracker%20to%20support%20this%20journal.%0A%0AJournal%3A%0APublisher%3A%0ASubmission%20site%20URL%20%28the%20sign-in%20or%20home%20page%3B%20not%20a%20manuscript%20page%29%3A%0A%0AMy%20manuscripts%20on%20this%20site%20%28how%20many%2C%20under%20which%20tab%2C%20current%20status%29%3A%0A%0AWhat%20the%20popup%20said%20when%20I%20clicked%20the%20mituan%20icon%20on%20the%20manuscript%20list%3A%0A%0AA%20screenshot%20of%20the%20manuscript%20list%20%28please%20cover%20titles%2C%20names%20and%20manuscript%20IDs%29%3A%0A).

## Install

Install from your browser's extension store. Updates are automatic.

- **Edge**: open [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd), click "Get", then "Add extension".
- **Chrome**: open the [Chrome Web Store](https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo), click "Add to Chrome", then "Add extension". If it doesn't open (as is usual in mainland China), install with Edge instead.
- **Brave, Vivaldi, Opera**: can usually install straight from the Chrome Web Store.

When the extension is installed, the browser opens the “Installed” page. Select a publisher, “Conferences” or “More platforms” and follow the prompts to connect.

## Usage

Click the mituan icon on the toolbar and open "Dashboard". Find your submission system under [Supported platforms](#supported-platforms) and follow the connection instructions.

- Under **Accounts → Add a platform**, choose a platform from Publishers, Conferences or Chinese journals. If prompted for credentials, enter them and click “Save” or “Save and verify”.
- Paste the **Elsevier tracking link** from the confirmation email under "Accounts", or open the link, click the extension icon and choose "Track this manuscript".
- Open the Author Main Menu in Editorial Manager or the **manuscript list** on another site. Click the extension icon and choose "Track these manuscripts" if manuscripts are found. The browser may ask for access to the site.

Checks run every 4 hours by default, and you can set them to run as often as every 10 minutes in Settings. Click the toolbar icon to see active manuscripts and unread decisions. Choosing “Stop tracking” on the dashboard keeps the manuscript and its history. Expand the list of removed manuscripts at the bottom of Settings and click “Restore” next to a manuscript.

The extension can remember your sign-ins (you can turn this off in Settings). You can save multiple accounts for ScholarOne, IEEE Author Portal and Editorial Manager (including the new Elsevier submission system). Only ScholarOne checks them in turn. Other platforms check the current account and keep the last results for the others. For sites added through generic detection (except Editorial Manager, OJS and classic Magtech), the extension saves no password. Sign in again when your session expires. On sites that list manuscripts directly, you can still refresh the list without background access by opening it and clicking the extension icon.

## Accounts and privacy

- **Encrypted storage**: Passwords are encrypted with AES-GCM and kept in the browser's extension storage. The key is generated by the browser, cannot be exported, and stays on your computer.
- **Sent only to their own platform**: Credentials go only to the sign-in address of their platform (see `credentialOriginOk` in `lib/http.js`). Your IEICE manuscript password goes only to `review.ieice.org`. Your cmsworkshops access password goes only to your conference’s status page on `cmsworkshops.com`.
- **Read-only**: The extension opens only the pages needed to read status. It never submits, edits or withdraws a manuscript.
- **Local checks**: Your browser contacts the submission platforms directly. mituan receives your note and diagnostics only when you submit feedback; you can preview or leave out diagnostics. See the [privacy policy](https://tracker.eonmaze.com/privacy.html).
- **No repeated password attempts**: If a platform rejects a password once, the extension stops retrying automatically until you update it, so your account doesn't get locked or hit a CAPTCHA.
- **Encrypted backup**: “Export” under Settings → Backup and restore saves a file encrypted with a password you choose, to restore your accounts and records on another computer. The password cannot be recovered.
- **Clear everything**: "Clear all" in "Settings" deletes all accounts, keys and records. Uninstalling the extension deletes them too.

## FAQ

<details>
<summary><b>Do I need to keep the submission sites open?</b></summary>

No. To keep checking after you close all windows, go to Settings → Background checks in the extension, click “Open settings” and turn on “Continue running background apps” in your browser. Missed checks run when you restart the browser.

</details>

<details>
<summary><b>Why does ScholarOne keep signing me out?</b></summary>

ScholarOne journal sites on the same server share one session, so opening any site's home page from a bookmark or the address bar signs you out of all of them. The extension first opens the sign-in pages of every site it needs, then submits the accounts one by one, so all sites stay signed in at once. If you have used ScholarOne in the last 10 minutes, or you are on a ScholarOne page right now, the extension checks only the journals that don't need a new sign-in and signs in to the rest later, so it doesn't interrupt you.

</details>

<details>
<summary><b>Why did the submission site open automatically?</b></summary>

Some sites require a web page for sign-in or status checks. The extension opens a background tab and keeps your current tab selected. It opens a minimized window only if no regular window is available. The tab closes when the check finishes. If you need to complete verification, the tab stays open and you get a notification.

</details>

<details>
<summary><b>Will I get too many notifications?</b></summary>

The first check only records manuscripts and sends no notifications. After that, newly found manuscripts trigger a notification only if they were submitted within the last 30 days. A manuscript that appears in both ScholarOne and IEEE Author Portal notifies you only once. When the extension identifies a revision or resubmission, it marks the old manuscript “Revised” or “Resubmitted” and stops sending alerts for it.

</details>

<details>
<summary><b>Is there a Tampermonkey userscript version?</b></summary>

No. A userscript runs only while you have the matching page open, so it can't check in the background after you close the page, sign in automatically or send desktop notifications. Those are the most useful parts of this tool. Installing the extension is as easy as installing a userscript.

</details>

<details>
<summary><b>How do I report a problem?</b></summary>

Use Settings → Report a problem in the dashboard. If manuscripts are missing, open the site's manuscript list and report from the extension icon. Under “Track feedback”, click “Resolved” to read a reply when one is available.

mituan@eonmaze.com

</details>

## Development

Plain JavaScript (Manifest V3) with no build step. After making changes, click "Reload" on the extensions page. See [platform coverage](docs/platform-coverage.md) for verification details.

```text
background.js        scheduling, notifications, message handling
adapters/            submission system adapters and generic web page recognition
content/login.js     fills in forms in background tabs and remembers sign-ins in your tabs
content/capture.js   recognizes manuscripts when you open a site you've added
lib/scan.js          generic recognition: finds manuscript tables on any page
lib/vault.js         encrypted account storage
lib/http.js          requests, domain allowlist, block detection
lib/extract.js       page parsing (runs with DOMParser in an offscreen document)
lib/worker.js        background tabs for sign-in and status checks
lib/store.js         manuscript merging, status history, settings
lib/normalize.js     status classification, dates
lib/view.js          manuscript view for the UI: grouping by journal, filters, problem hints
ui/                  popup and dashboard
site/                website (product overview and install guide)
deploy/              website nginx config and deployment steps
```

```bash
npm install          # installs linkedom and playwright-core for testing
npm test             # parsers, generic recognition, status classification, merging, RSA encryption
npm run test:browser # isolated offline test, set CHROME_BIN to your Chrome for Testing executable
npm run deploy       # for development: copies to a Windows folder (under WSL); then click "Reload"
npm run package      # packs dist/manuscript-tracker-<version>.zip for the extension stores (without the manifest key)
npm run build:site   # builds the website into dist/site/
npm run deploy:site  # publishes the website to the server; see deploy/README.md for first-time setup
```

Parser tests that use real pages read them from `test/fixtures.local/`. Those pages contain personal submission data and are listed in `.gitignore`; without them, the related tests are skipped. In the extension's service worker console, `tracker.runPlatform('scholarone')` runs one platform manually. See Settings → Activity log for recent checks.

## License

This project is licensed under [PolyForm Strict 1.0.0](LICENSE). Personal study and research, and noncommercial use by universities, research institutions, charities and similar organizations, are free. Modifying, redistributing or any commercial use is not permitted.

<p align="center"><sub>Made by <a href="https://mituan-ai.github.io/">mituan</a> · <a href="https://tracker.eonmaze.com/">tracker.eonmaze.com</a></sub></p>
