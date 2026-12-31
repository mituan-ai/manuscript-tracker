# Reviewer notes for mituan Manuscript Tracker

mituan checks the status of manuscripts and review assignments from the user's browser. It does not submit, edit or withdraw papers or accept review invitations.

## How to test

1. Install the extension on Firefox Desktop 140 or later. The welcome page opens automatically. Open the toolbar popup and choose Dashboard twice. Both actions should take you to the same tab.
2. Open Accounts to see connection options. In Settings, switch between English and Simplified Chinese, change the check interval and try the theme selector. Review tracking is optional and off by default.
3. In Settings, open Feedback. Turn off diagnostics, enter a sample note, then select Submit and decline the permission request. The draft stays open and nothing is sent. Close the draft. Accepting the prompt sends a real report to the developer.
4. To check a live submission, use an authorized author account with a submission on a supported system, such as Editorial Manager. Sign in on the journal's website, open the author menu and click the toolbar icon to connect the journal. Allow the requested site access, then choose Check now in the dashboard. Compare the status with the author list. The first check establishes a baseline. Later changes trigger notifications.

Publisher access is controlled by the journals. The offline tests use synthetic data. From WSL with Windows Firefox and geckodriver, set FIREFOX_BIN and GECKODRIVER to their Windows paths and run `npm run test:firefox`. It installs the packaged extension in a disposable headless profile and directs requests to a local mock service. It tests both consent choices, HTTP page-only tracking, Elsevier and Editorial Manager results, and a scheduled check after the background page goes to sleep.

## Data and permissions

- Authentication information and website content are required for status checks. The extension uses session cookies, saved login details when enabled, and manuscript references to query the corresponding submission systems. Records and encrypted passwords are kept on the device. Some sites require a temporary background sign-in tab. For HTTP sites, click the toolbar icon to read the open list.
- Phone and WeChat notifications are optional. Only a channel the user sets up receives its delivery key or private ntfy topic and an alert. The topic functions as a delivery credential. A status alert includes the journal, manuscript number and status. A sign-in alert may identify a journal by its domain so the user knows which account needs attention.
- The feedback form requests optional data permissions based on the report. Even with diagnostics off, the report includes technical information such as the extension version and operating system. The user's note, optional contact email and screenshot can contain communications and identifying information. A screenshot can also show visited URLs.
- Browsing activity in a report helps identify the affected submission system, journal and page layout when a status check fails. A report can include a submitted URL, page structure, connected journal domains and addresses in diagnostic logs. Users can preview diagnostics or turn them off. The extension does not request access to browser history. Refusing permission leaves the draft unsent.

See the [privacy policy](https://tracker.eonmaze.com/privacy.html).

## Source and packaging

The [repository](https://github.com/mituan-ai/manuscript-tracker) contains the source and packaging scripts.

Run `npm run package -- --firefox` from the repository root. The packager applies scripts/firefox/overlay.json to manifest.json, swaps the distribution module and copies the Firefox icon. The extension's own JavaScript is shipped as written. lib/qrcodegen.js is the unmodified ES6 file from Project Nayuki's MIT-licensed QR Code generator v1.8.0 release at https://github.com/nayuki/QR-Code-generator/releases/tag/v1.8.0.
