# Pinned Tab Sync

A Chrome extension that keeps your pinned tabs the same on every computer where you're signed in to Chrome.

Pin a tab on one computer and it opens, pinned, on your others. Unpin or close it and it goes away everywhere. Reorder your pinned tabs and the order follows. There is no account to create and no server: the list lives in Chrome's own extension sync storage (`chrome.storage.sync`), which Chrome copies between your devices.

## How it works

- The extension watches pinned tabs in normal Chrome windows.
- The shared list (URL, title, order) is stored in `chrome.storage.sync`, keyed by a hash of the URL so two computers pinning the same page at the same moment agree on one pin.
- Removals are explicit tombstones, kept for 90 days, so a computer that was offline still learns about them. A key that simply disappears is never treated as a removal, because Chrome drops local keys on first sync and clears extension keys on uninstall.
- The merge is three-way: what this computer last had, the tabs open here now, and the shared list. The decision logic lives in `core.js` with no Chrome calls in it, so it can be tested on its own.
- The popup shows which pinned tabs are synced and which computers are sharing the list, which is also how you can tell Chrome sync is really on.

Only `http://` and `https://` pages sync. Built-in pages such as `chrome://` pages, and second copies of an already-synced page, stay local and are listed in the popup under "Pinned here only."

## Requirements

- Chrome 120 or later.
- Signed in to the same Google account on each computer, with Chrome sync on and Extensions included in what syncs (Settings → You and Google → Sync and Google services).

## Privacy

Pinned tab URLs and titles are stored in Chrome's sync storage and copied by Chrome to Google's servers and your other signed-in devices. The developer has no server and never receives your data. See [PRIVACY.md](PRIVACY.md) for the full policy.

## Development

Load the folder as an unpacked extension at `chrome://extensions` with Developer mode on. Note that an unpacked copy and the Chrome Web Store copy have different extension IDs, so they keep separate sync lists; install the store version everywhere, verify the popup, then remove the unpacked copy.

## License

MIT
