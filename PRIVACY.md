# Pinned Tab Sync — Privacy Policy

Last updated: December 30, 2026

Pinned Tab Sync is a Chrome extension that keeps your pinned tabs the same across the computers where you are signed in to Chrome. This policy explains what data the extension handles, where that data goes, and what it is used for.

## What data the extension handles

To sync your pinned tabs, the extension records:

- The URL and page title of each tab you pin (titles are shortened to 80 characters), and the order of your pinned tabs.
- When a pinned tab was added, and a short removal record (a "tombstone" with the time of removal) when you unpin or close one, so the removal reaches your other computers. Removal records are deleted after 90 days, and at most 150 are kept.
- A random identifier for each computer, a generic device type label (for example "Mac", "Windows PC", "Chromebook", or "Linux PC"), and when that computer was last seen. This is used only so the extension's popup can show which computers are sharing your pinned-tab list.

On the same computer only, the extension also keeps bookkeeping data: which open tab corresponds to which synced pin, any pinned pages that could not sync (for example built-in chrome:// pages), and the last sync error, if there was one.

The extension does not read the content of the pages you visit. It does not collect your name, email address, passwords, browsing history beyond the tabs you pin, or any information about tabs you have not pinned.

## Where the data goes

The pinned-tab list and device check-in records are stored in Chrome's extension sync storage (chrome.storage.sync). Chrome copies that storage to Google's servers and to the other devices where you are signed in to the same Google account with Chrome sync turned on. That is how your pinned tabs reach your other computers.

The developer of Pinned Tab Sync has no server and never receives your data. The extension makes no network requests of its own, and contains no analytics, advertising, or tracking code.

Data that Chrome syncs is handled by Google under Google's Privacy Policy and the terms for Chrome sync. If you turn off Chrome sync, or exclude Extensions from what syncs, the extension can only work on the computer where it is installed.

## How the data is used

The data is used for one purpose only: keeping your pinned tabs the same across your computers, and showing you in the popup which pinned tabs are synced and which computers are sharing the list.

Your data is not sold. It is not shared with third parties by the developer, not used for advertising, and not used for any purpose unrelated to syncing your pinned tabs.

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Keeping and deleting your data

Your synced pinned-tab list stays in Chrome's sync storage for as long as you use the extension. To remove a page from the list, unpin or close its pinned tab; the removal syncs to your other computers. A removal record is kept for up to 90 days so that a computer that was offline still learns about the removal, and is then deleted.

To delete everything, unpin all synced tabs on one computer where the extension is installed, wait for the change to sync, and then uninstall the extension from each computer. Uninstalling also removes the extension's local bookkeeping data from that computer. You can also clear synced extension data through your Google account's Chrome sync settings.

## Children

Pinned Tab Sync is a general-purpose browser tool and is not directed at children. It collects no personal information from anyone, including children.

## Changes to this policy

If a future version of the extension handles data differently, this policy will be updated before that version is released, and the "Last updated" date above will change.

## Contact

Questions about this policy or the extension: [REPLACE WITH SUPPORT EMAIL BEFORE PUBLISHING]
