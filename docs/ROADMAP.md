# Reclone Pro — Roadmap (agreed order)

Done: background engine (rclone rcd, localhost + random password, restart on crash, fallback to plain commands, switch in Settings, RECLONE_NO_RCD=1 disables), performance (folder cache with stale-while-revalidate, virtual scrolling in list and grid, transfers kept out of React state, parallel stat for local folders), file tools (info, checksum, compress/extract, image & media convert, batch rename, folder-with-selection, duplicate scanner), file browser, top toolbar, transfers (bar, copy/move/upload, drag & drop, 100ms throttle), full sidebar, settings (4 tabs), Union wizard, folder compare, Rclone log drawer.

Next, in order:
1. More providers in Settings > Accounts (S3, WebDAV, SFTP need extra fields).
3. rcd for transfers: progress as structured data (core/stats) instead of parsing logs. Not done; the engine currently serves list/mkdir/delete/about/size/link only.

New ideas the user approved (2026-12-20):
- Show remaining space per cloud account.
- Direct cloud-to-cloud copy (server side, no download).
- Scheduled automatic sync / backup of a folder.
- Encrypted folder inside the cloud (rclone crypt).
- Quick Look preview on Space.
- Search across all accounts at once.

Cloud files: image (JPEG/PNG) and media (MP4/MP3/720p) conversion works in the cloud too (download, convert, upload next to the original). Share links for Google Drive come out as drive/folders/<ID> and file/d/<ID>/view when the item type is known.
Known: share link on Google Drive falls back to a direct link when rclone can't open public access (403).
Tests: `npm run test:e2e` (Playwright drives the built Electron app; uses /tmp/reclone-e2e only).

Publishing to GitHub (planned): decide how users get a Google Drive client_id (guided in-app wizard for a personal key vs. Reclone's own verified key), bundle rclone inside the app, README + screenshots, CI release workflow already exists.
Hardening done: all rclone/zip/ffmpeg/sips commands now use execFile with argument arrays (no shell), duplicate scanner hashes full files.

Saved cloud listings: cloud folder listings are kept on disk (reclone_dir_cache_v1), the last location of both panes is restored at start, account roots are pre-loaded in the background. Tests run in a throw-away profile (--user-data-dir) and never touch the real app's saved settings.

Look & layout (Dec 2026): system font, dark / light / follow-system theme (colour tokens in tailwind.config.js + index.css), folder colour, working see-through slider (macOS), slim top bar, per-pane action strip + view controls (list/grid, icon size per pane), column between the panes for copy / move / compare, Union wizard only in Settings and the sidebar.
