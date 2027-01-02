<p align="center">
  <img src="assets/readme/hero.en.svg" width="100%" alt="mituan Manuscript Tracker. Checks IEEE, Elsevier and other submission systems in the background and notifies you when a status changes.">
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <b>English</b>
</p>

<p align="center">
  <a href="https://tracker.eonmaze.com/">Website</a> ·
  <a href="https://tracker.eonmaze.com/status.html">Status guide</a> ·
  <a href="#install">Install</a> ·
  <a href="#supported-platforms">Supported platforms</a> ·
  <a href="#feedback">Feedback</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.7.7-2b50c0" alt="Version 1.7.7">
  <img src="https://img.shields.io/badge/Edge%20%7C%20Chrome%20%7C%20Firefox-Manifest%20V3-9c7633" alt="Edge, Chrome and Firefox, Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Strict%201.0.0-596070" alt="License: PolyForm Strict 1.0.0"></a>
</p>

<p align="center">
  <img src="assets/readme/showcase.en.png" width="100%" alt="The dashboard groups manuscripts by journal. An expanded TPAMI manuscript shows its status timeline. The toolbar popup lists active manuscripts and their stages.">
  <br><sub>Dashboard on the left, toolbar popup on the right. Manuscript IDs, titles and names are fictional.</sub>
</p>

**mituan Manuscript Tracker** checks submission sites on a schedule in Edge, Chrome and Firefox and notifies you when a status changes. Checks run on your computer. You don’t need a mituan account.

## Install

- Open [Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/hkljgniplahnifceaoaehfkefbcilmpd) and click **Get → Add extension**.
- In Chrome or another compatible Chromium browser, open the [Chrome Web Store](https://chromewebstore.google.com/detail/cgegoafnapldoacegnnapjbhpfnmjijo) and click **Add to Chrome → Add extension**. If you can’t open the store, try Edge.
- Once the extension is listed, use Firefox Desktop 140 or later to open [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/manuscript-tracker/) and click **Add to Firefox → Add**.

On the **Installed** page, choose a publisher, **Conferences** or **More platforms** and follow the prompts.

To return, click the mituan icon in the toolbar and open **Dashboard**. Use **Accounts → Add a platform** to connect another site or **Settings → Language** to switch between English and Simplified Chinese.

Store installations update automatically. In Edge and Chrome, you can also select **Check for updates** in **Settings**. Once the download finishes, select **Reload to update**. The extension waits for any checks to finish before reloading.

## Supported platforms

Find the submission system your journal or conference uses. To connect from an author page, sign in, click the mituan toolbar icon and choose **Connect** or **Track these manuscripts** as prompted. Allow access to the site.

For other sites, try clicking the icon on the manuscript list. If the page lists manuscripts directly, you can reopen it and click the icon to update them even without background access. In Firefox, this is the only way to update manuscripts on HTTP-only sites.

### Supported

| Submission system | How to connect |
| --- | --- |
| ScholarOne (including IEEE, Wiley and Taylor & Francis) | Sign in to the journal site and open the Author Center. For Sage, Oxford, Cambridge, The BMJ, SciELO and Duke UP, only journals using ScholarOne are supported. |
| IEEE Author Portal, Wiley author dashboard, MDPI, AIP | Sign in and open the author dashboard or manuscript list. For AIP, sign in to each journal separately. |
| Springer Nature | Sign in and open Your submissions. For older Nature MTS submissions, open your cross-journal account page or click the icon on the journal site. |
| Classic Editorial Manager (including Elsevier and Springer) | Click the icon on the Author Main Menu. For PLOS, Cell Press and Wolters Kluwer, only journals using Editorial Manager are supported. |
| Elsevier Submit your manuscript and tracking links | Sign in and open Submissions. Tracking links require no sign-in. Paste the link from your email under **Accounts → Elsevier**, or open it, click the icon and choose **Track this manuscript**. |
| IEEE PaperCept | Enter your credentials under **Conferences** on the **Accounts** tab. Choose IEEE CSS for TAC, CDC or ACC, and IEEE RAS for RA-L, ICRA or IROS. |
| IFAC PaperPlaza, TCCT | Enter your credentials under **Accounts → Conferences**. Choose IFAC PaperPlaza for Automatica, IFAC World Congress or SYSID, and TCCT for CCC or CCDC. |
| IEEE EDS / IES conferences | Sign in and click the icon, or add your EDS or IES account under **Accounts**. |
| OpenReview (ICLR, NeurIPS, ICML, TMLR), EasyChair | Sign in at `openreview.net` or `easychair.org` and click the icon. |
| IOP, APS | Enter the manuscript ID under **Accounts**. For APS, add the surname of one of the first three authors, as in `LL12345 Smith`, or paste the status URL. |
| AMS | Open the EditFlow link in your email and click the icon. After acceptance you can also enter your AMS ID and Article ID. |
| Science, Frontiers, ACS, Taylor & Francis Submission Portal, PeerJ, Optica Prism, JCI / JCI Insight, A&A NESTOR | Sign in and click the icon on the author dashboard. |
| PNAS, SIAM, AGU, ASM, GSA, Inderscience, Editorial System, Dove Medical Press, Ivyspring | Click the icon on the journal’s author page or manuscript status page. Use the English interface for Editorial System. |
| Magtech (including Acta Geographica Sinica and Journal of Mechanical Engineering) | Click the icon on the dashboard or in an author folder in the new version, or on the author home page in the classic version. Allow background updates if prompted. |
| Microsoft CMT, OJS 3.4 / 3.5 | Click the icon on the author submissions page. |

### In testing

| Submission system | How to connect |
| --- | --- |
| Elsevier China manuscript lookup | Allow access under **Accounts → Elsevier** or click the icon on the [query page](https://webapps.elsevier.cn/st-wechat/manuscript-query). No sign-in required. For each update, enter the manuscript number and corresponding author’s name and complete the CAPTCHA. |
| CNKI submission system, Science Press SciCloud | Click the icon on each journal’s author submissions page. |
| Chinese Medical Association journals | Sign in to the author center, open My Manuscripts and click the icon. |
| Qinyun (China Soft Science), Magtech JournalX3 (Transactions of China Electrotechnical Society) | For Qinyun, click the icon in the author center or on the manuscript list. For JournalX3, click the icon on the dashboard or in an author folder. Allow background updates. |
| SPIE AuthorHub, SSPH+, AME, OJS 2.x (including Journal of Environmental Informatics) | Click the icon on the author dashboard or manuscript list. Manage your SSPH+ account under **Frontiers**. |
| OJS 3.3 | Click the icon on your submissions list or an individual submission and allow background updates. |
| Tech Science Press IJS (including CMC) | Open the Submitted list and click the icon. |
| OAE Publishing, EDAS (including IEEE ISIT) | Sign in and complete verification at `www.oaecenter.com` or `edas.info`, then click the icon. Sign in again when the session expires. |
| ManuscriptManager | Sign in at the journal site, such as [Annals, Academy of Medicine, Singapore](https://aams.manuscriptmanager.net/aams), choose Author and click the icon on the dashboard. Connect and save accounts separately for each journal. |
| IMR Press (ProPub Submit) | Sign in on the [submission site](https://submit.imrpress.com/author/submitted-manuscripts) and click the icon. All journals share one account. The extension uses your browser session first. Save your account under Accounts → IMR Press for automatic sign-in when the session expires and all IMR submission tabs are closed. |
| Scholastica | Sign in at `app.scholasticahq.com` and click the icon. |
| Research Square | Sign in and click the icon on [My Articles](https://www.researchsquare.com/home). Save your Research Square email and password to try automatic sign-in. Sign in manually if you use Springer Nature. |
| INSTICC Primoris | Sign in and click the icon on the [author dashboard](https://www.insticc.org/Primoris/person/author/AuthorsHome.aspx). Save your credentials under Accounts for automatic sign-in. |
| HotCRP | Click the icon on the conference site and allow background updates. You can add a local conference account in the dashboard. For federated sign-in, sign in on the site and click the icon again. |
| IEICE | Under **Accounts**, enter the ID and password from the “Receipt of Manuscript” email. |
| cmsworkshops (including ICASSP) | Under **Accounts**, enter the conference code (e.g. `ICASSP2027`) or Paper Status URL, then the paper ID and access password from your email. On the results page, click the icon and enter just the password. |

## Manage tracking

- **Check progress** Click the icon to see active submissions and unread decisions. Click the refresh button at the top right to check now. Open **Dashboard** and expand a manuscript under its journal to see the timeline.
- **Edit** Expand a manuscript and click **Edit** to change its title, journal name or shared journal abbreviation on this device. Clear a field to restore the automatic value. Only after you click **Send** in the abbreviation prompt does report.eonmaze.com store the journal name and abbreviation for 90 days and copy them to a private GitHub issue that only mituan can see and may keep longer.
- **Review assignments** Turn on **Settings → Reviews** (experimental), then click **Reviews** at the top of the popup. ScholarOne, Frontiers and MDPI use your connected accounts. For classic Editorial Manager and Elsevier Reviewer Hub, click the icon on the reviewer page or the journal login page to connect.
- **Schedule checks** Go to **Settings → Check frequency**. The default is every 4 hours and the shortest interval is 10 minutes. You can close the submission site. In Edge and Chrome, to keep checking after closing all windows, go to **Settings → Background checks → Open settings** and allow background apps in your browser. Keep Firefox running. To skip a platform or journal, click **Pause automatic checks** on its card under **Accounts** or on an expanded manuscript. Its records stay.
- **Notifications** The first check records manuscripts silently. In **Settings**, toggle desktop notifications or set up WeChat, iPhone or Android notifications. WeChat and phone alerts use third-party services.
- **Stop tracking** Expand a manuscript and click **Stop tracking** to keep its history. To resume, expand the removed manuscripts at the bottom of **Settings** and click **Restore**.
- **Export records** Under **Settings → Export manuscripts**, click **Copy** or **Download** to save records as Markdown.

## Accounts and privacy

The extension encrypts your credentials and stores them in your browser. It reads status information and never submits, edits or withdraws manuscripts. See the [privacy policy](https://tracker.eonmaze.com/privacy.html).

- **Sign-in** You can turn off **Remember sign-ins** in **Settings**. Tabs opened for checks usually close automatically. If prompted, complete verification in that tab. If a password is rejected, update it under **Accounts**.
- **Multiple accounts** You can save several accounts for ScholarOne, IEEE Author Portal and Editorial Manager (including the new Elsevier system). Close all ScholarOne tabs to let the extension check those accounts in turn. Other systems check the current account and keep the last results for the rest.
- **Move to another computer** Under **Settings → Backup and restore**, click **Export** and set a backup password. On the new computer, click **Restore**, select the file and enter the password. The password can’t be recovered. Set up WeChat and phone notifications again.
- **Clear data** Go to **Settings → Clear all data → Clear all**. Uninstalling also deletes local accounts and records.

## Feedback

- If manuscripts are missing, click the icon on the site’s manuscript list and choose **Report a problem**. You can preview or omit diagnostics. Cover titles, names and manuscript IDs in screenshots.
- For a new site, click **Request a site** at the bottom of **Accounts** and enter the submission URL. You can also ask on [GitHub](https://github.com/mituan-ai/manuscript-tracker/issues/new?template=journal.yml) or by [email][request].
- For other issues, go to **Settings → Report a problem → Submit** or [open a GitHub issue](https://github.com/mituan-ai/manuscript-tracker/issues/new/choose). For reports sent through the extension, click **Track feedback**, then **Resolved** to read a reply if available.

[Platform coverage and verification](docs/platform-coverage.md) · [Development, tests and releases](deploy/README.md) · [Star on GitHub](https://github.com/mituan-ai/manuscript-tracker)

## License

This project is licensed under [PolyForm Strict 1.0.0](LICENSE). Personal study and research, and noncommercial use by universities, research institutions, charities and similar organizations, are free. Modifying, redistributing or any commercial use is not permitted.

<p align="center"><sub>Made by <a href="https://mituan-ai.github.io/">mituan</a> · <a href="https://tracker.eonmaze.com/">tracker.eonmaze.com</a></sub></p>

[request]: mailto:mituan@eonmaze.com?subject=Support%20request%3A%20%28journal%20name%29&body=Hi%2C%20I%20would%20like%20mituan%20Manuscript%20Tracker%20to%20support%20this%20journal.%0A%0AJournal%3A%0APublisher%3A%0ASubmission%20site%20URL%20%28the%20sign-in%20or%20home%20page%3B%20not%20a%20manuscript%20page%29%3A%0A%0AMy%20manuscripts%20on%20this%20site%20%28how%20many%2C%20under%20which%20tab%2C%20current%20status%29%3A%0A%0AWhat%20the%20popup%20said%20when%20I%20clicked%20the%20mituan%20icon%20on%20the%20manuscript%20list%3A%0A%0AA%20screenshot%20of%20the%20manuscript%20list%20%28please%20cover%20titles%2C%20names%20and%20manuscript%20IDs%29%3A%0A
