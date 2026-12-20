# Reclone Pro — Roadmap (agreed order)

## Done
- Core: file browser (list / grid, multi-select, drag & drop, context menu), top toolbar, per-pane action strip and view controls, full sidebar with favorites (Finder defaults, add by right-click or drag), settings (4 tabs), Union wizard, folder compare, Rclone log drawer, clean share links, file tools (info, checksum, compress / extract, image & media convert also in the cloud, batch rename, duplicate scanner).
- Engine and speed: background `rclone rcd` engine (localhost + random password, restart on crash, fallback to plain commands, switch in Settings, `RECLONE_NO_RCD=1` disables), folder cache with stale-while-revalidate (kept on disk), virtual scrolling, transfers kept out of React state, 100 ms progress throttle, parallel stat for local folders, all commands via `execFile` (no shell).
- Look: system font, dark (default) / light / follow-system theme, folder colour, see-through slider, own file icons, Air-Explorer-style column between the panes (copy, compare, sync).
- Transfers: Air-Explorer-style table, expandable rows, right-click menu, resizable drawer, green when finished, sound + system notification when the queue finishes.
- Dec 2026:
  - Per-pane tabs (Cmd/Ctrl+T / W).
  - Quick Look on Space: images (pinch zoom), video / audio (own player), PDF (own viewer with page thumbnails), text; info card for folders and archives; cloud files streamed through the engine.
  - Search by name across a whole account or the current folder (Cmd/Ctrl+Shift+F).
  - Free space per account in the sidebar.
  - Speed limit during set hours (rclone `--bwlimit` timetable).
  - Folder sync with a dry-run preview ("add and update" / "exact mirror", guarded against same / nested folders and drive roots).
  - Automatic transfer rules (copy or move, file-type and age filters, schedule; check required before saving; run while the app is open).
  - Rclone and ffmpeg downloaded on demand into the app folder, SHA256-verified.

## Next, in order
1. **Fix round + backend preparation.** Fix the findings in `docs/qa-baseline/QA-REPORT.md`, and add the bridge layer `src/ui/lib/backend.ts` (one `backend` object; components stop calling `window.electronAPI` directly; neutral types in `src/types/backend.ts` that the preload implements).
2. **A separate parallel edition in Rust + Tauri**, behind the same `backend` interface, without replacing or deleting the Electron version (which stays complete and working).
   Order: first finish step 1 (fix round + `backend.ts`) in this Electron project; only then open a separate folder / branch for the Rust copy, so both editions use the same UI.

## Later (approved, not started)
- More providers in Settings > Accounts (S3, WebDAV, SFTP need extra fields).
- Transfer progress from the engine (`core/stats`) instead of parsing logs.
- Search all accounts at once.
- Direct cloud-to-cloud copy (server side).
- Encrypted folder in the cloud (rclone crypt).

## Notes
- Known: a Google Drive share link falls back to a direct link when rclone can't open public access (403).
- Not yet checked on real cloud accounts: search, sync, rules. Rclone / ffmpeg downloads checked on macOS only.
- Tests: `npm run test:e2e` (Playwright on the built Electron app, throw-away profile, fixtures in /tmp/reclone-e2e only).
- Publishing to GitHub (planned): how users get a Google Drive client_id (in-app wizard for a personal key vs. Reclone's own verified key), README + screenshots; the CI release workflow already exists.
