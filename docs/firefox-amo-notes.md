# mituan Manuscript Tracker

mituan checks submissions and review assignments from the browser. It never submits, edits or withdraws papers or accepts review invitations.

## How to test

1. Install on Firefox Desktop 140 or later. From the toolbar popup, open Dashboard twice. Both actions should reuse the welcome tab. Try Accounts, the language and theme settings, and optional review tracking.
2. In Settings, open Feedback, disable diagnostics, enter a sample note and select Submit. Decline the permission request. The draft stays open and nothing is sent. Close it. Accepting sends a real report.
3. For a live check, use your own authorized author account with a submission, for example on Editorial Manager. Sign in, open the author menu and click the extension icon to connect. Allow site access, choose Check now in the dashboard and compare the result with the author list. Alerts start with the next change.

For an offline test with synthetic data, use WSL with Windows Firefox and geckodriver. Set FIREFOX_BIN and GECKODRIVER to their Windows paths and run `npm run test:firefox`. A disposable headless profile uses a local mock service to test both consent choices, HTTP page-only tracking, Elsevier and Editorial Manager results, and alarm wake-up.

## Data and permissions

Authentication information and website content are required. The extension uses cookies, saved sign-in details when enabled, and manuscript references to query the relevant sites. Records and encrypted passwords stay on the device. A background tab may handle sign-in. HTTP sites are read only when you click the icon on an open list.

Optional phone and WeChat alerts send the selected service a delivery key or private ntfy topic and the notification. The topic acts as a delivery credential. Alerts can include journal, manuscript number and status. A sign-in reminder may show a journal domain to identify the affected account.

Feedback requests optional data permissions based on the report. Technical and interaction data include the version and operating system even with diagnostics off. Notes, email and screenshots may contain personal communications and identifying information. Browsing activity such as a submitted URL, journal domains, page structure and addresses in logs helps identify the submission site and page where checks failed. Users can preview or disable diagnostics. No browser history permission is requested.

Privacy policy https://tracker.eonmaze.com/privacy.html

## Source

Run `npm run package -- --firefox` in https://github.com/mituan-ai/manuscript-tracker. Packaging overlays the manifest, replaces the distribution module and copies the Firefox icon. JavaScript ships as written. lib/qrcodegen.js is the unmodified MIT-licensed ES6 release from https://github.com/nayuki/QR-Code-generator/releases/tag/v1.8.0.
