
# Reclone Pro — Project Context, Design System & Engineering Handoff

## 0. Communication Rules (MANDATORY)
- Always communicate with the user in **clear, simple, everyday Hebrew** (עברית פשוטה וברורה).
- Avoid heavy developer jargon in explanations; if a technical term is needed, explain it briefly in plain Hebrew.
- Keep all code, comments, file names, and Git commits in English, while all UI strings stay in Hebrew (`he.json`) with English fallback (`en.json`).

## 1. Project Identity & Mission
**Reclone Pro** (target release: `v1.0.7`, repo: `shalom202770/reclone-pro`, active branch: `ui-v1.0.7`) is a cross-platform desktop cloud & local file manager powered by **Rclone**.

- **Tech Stack:** Electron (Main + Preload IPC), React, TypeScript, Tailwind CSS, `lucide-react`, Rclone CLI/API, GitHub Releases Auto-Updater.
- **Target Platforms:** Developed on macOS, **must work cleanly on macOS, Windows, and Linux**.
- **Languages & Direction:** Primary UI is **Hebrew (RTL)**, secondary is English (`src/i18n/he.json`, `src/i18n/en.json`). File paths, Breadcrumbs, technical sizes, and URLs must be forced to `dir="ltr"` where appropriate to avoid reversed slashes/punctuation.

---

## 2. Current Repository Architecture (CRITICAL CONTEXT)
Before this handoff, an earlier UI refactor got stuck applying partial edits onto a bulky legacy UI (orange folder icons, glowing blue borders, cluttered settings with dozens of theme pickers). We therefore pivoted to a **Clean Slate UI Rewrite**:

- `electron/` — **DO NOT BREAK.** Contains working Electron Main process (`main.ts`), Preload bridge (`preload.ts`), Rclone wrapper (`rclone.ts`), and GitHub auto-updater logic.
- `src/legacy_ui/` — **REFERENCE ARCHIVE ONLY.** All original UI components (`FilePane.tsx`, `Toolbar.tsx`, `App.tsx`, Union Wizard, Account Manager, Folder Comparison, Transfer Manager, Settings, Logs) were moved here intact.
  - **Rule:** Never copy legacy CSS/styling from here, **always** inspect these files and `electron/preload.ts` to extract the exact working IPC calls, parameter shapes, and business logic.
- `src/ui/` — **ACTIVE NEW FRONTEND** (with `src/App.tsx` as the shell). Main pieces:
  - Layout: `layout/MainLayout.tsx`, `layout/Sidebar.tsx`; top bar `components/UnifiedToolbar.tsx`; per-pane tabs `PaneTabs.tsx`; the column between the panes `PaneBridge.tsx`.
  - Files: `FileBrowser.tsx` (list / grid, multi-select, drag & drop, context menu, virtual scroll), `FileIcon.tsx`, `FileTools.tsx`, `ContextMenu.tsx`, `Dialogs.tsx`.
  - Windows: `GlassSettings.tsx`, `UnionWizard.tsx`, `CompareModal.tsx`, `SyncModal.tsx`, `RulesModal.tsx`, `SearchModal.tsx`, `QuickLook.tsx` (+ `MediaPlayer.tsx`, `PdfView.tsx`, `ZoomImage.tsx`), `GoogleKeyWizard.tsx`, `RcloneSetup.tsx`, `FfmpegSetup.tsx`, `TransferBar.tsx`, `LogsDrawer.tsx`.
  - State / helpers in `src/ui/lib/`: `transferStore.ts` (transfers live outside React), `rules.ts` (automatic transfer rules + scheduler), `dirCache.ts`, `favorites.ts`, `appSettings.ts`, `paths.ts`.
- New main-process modules: `electron/rcd.ts` (background `rclone rcd` engine), `electron/shareLink.ts`, `electron/bwlimit.ts`, `electron/ffmpeg.ts`.
- Done features and the agreed order of next ones are tracked in `docs/ROADMAP.md`.

### Current Live State (Dec 2026)
- Everything in section 4 is built and wired, plus: per-pane tabs, Quick Look (Space), search across a whole account, sound + notification when transfers finish, time-based speed limits, folder sync with a dry-run preview, automatic transfer rules, Rclone and ffmpeg download on demand.
- Checks: `npm run build` passes; `npm run test:e2e` (Playwright on the built Electron app) passes in full.
- Next: the fix round from `docs/qa-baseline/QA-REPORT.md` (critical + medium items) and the `src/ui/lib/backend.ts` bridge are done, and the new black-and-white logo is in (`scripts/gen-logo-icons.py` rebuilds every icon from `resources/logo-source/`). The Electron edition is locked at the local git tag `electron-locked`. Next is a separate parallel edition in Rust + Tauri in its own folder / branch, without replacing or deleting the Electron version (details in `docs/ROADMAP.md`); both editions share the same UI through `backend.ts`. Still open: editing an existing account (needs a new IPC).
- Not yet verified on real cloud accounts: search, sync and rules (tested on local folders only); Windows / Linux downloads of Rclone and ffmpeg (tested on macOS only).

---

## 3. Visual Design Language (STRICT RULES)
The user refined the aesthetic through multiple mockups and live tests and settled on a **Deep Obsidian Modern Finder** look with **very subtle Liquid Glass accents**:

1. **Color Palette (KEEP DEEP DARK — User Loves This):**
   - Deep dark / Obsidian primary canvas (keep the dark elegance currently in `src/ui/`, e.g., `#0c0d10` / `#111216` main panes, `#090a0c` or `#14161b` sidebar & unified toolbar).
   - **Subtle Glass ONLY:** Do NOT use loud purple/neon "AI-slop" gradients or overly washed-out transparency. Use refined `backdrop-blur-md` / `backdrop-blur-xl` with crisp `1px` borders (`border-white/[0.08]` or `border-white/10`) and soft hover surfaces (`hover:bg-white/[0.05]`).
   - Glass transparency must remain user-controllable via CSS variable `--glass-opacity` (saved in `localStorage`, slider in Settings from `0%` solid opaque to subtle glass, defaulting to subtle/clean).
   - **Themes:** dark (the default, and it must stay the default) / light / follow-system, plus a user folder colour. Colours are CSS-variable tokens (`src/index.css` + `tailwind.config.js`). In the light theme Tailwind `white` means ink (dark) and `black` means paper, so `bg-white/5`-style tints work in both themes. For a surface that must stay dark in both themes use literal `neutral-*` colours or the `.rc-dark-scope` class (used by Quick Look), never `text-white` / `bg-white`.
   - **Light theme surfaces (user decision):** the file area (`--c-main`) and the top bar / pane header row (`--c-bar`, class `rc-bg-bar`) are pure white; chrome and sidebar are a very light grey. The dark theme was deliberately left as it is.
2. **Icons & Accents:**
   - Use `lucide-react` exclusively (`strokeWidth={1.5}`).
   - Folders: **macOS Sky Blue** (`text-sky-400` / `fill-sky-400/20`).
   - Selected rows/items: subtle sky accent (`bg-sky-500/15` with crisp border/highlight).
   - File icons are our own SVGs in `FileIcon.tsx` (two-tone folder, file page with a colour label per kind: video, audio, image, pdf, sheet, slides, doc, archive with a zipper, code). The user rejected generic icons as looking "AI".
   - **BANNED STYLES:** Zero orange/amber legacy folder colors, zero glowing blue drop-shadows (`box-shadow` glows), zero bulky double-bordered buttons, zero legacy multi-theme color pickers in Settings.
3. **Typography & Layout:**
   - Native system font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Inter, sans-serif`).
   - **macOS Traffic Lights Safe Area:** In RTL mode, macOS window buttons sit top-right/top-left depending on OS config — always maintain proper header padding (`pt-9`/`pt-10` or dedicated drag bar) so traffic lights NEVER overlap sidebar labels like `מועדפים`.
   - **List View (Default):** Dense Finder-like `28px`–`32px` rows, subtle Zebra striping (`bg-white/[0.015]`), crisp sortable column headers (`שם`, `גודל`, `סוג`, `תאריך שינוי`), and a clean footer status bar per pane (item count, selected count, free space).
   - **Grid View:** Compact clean square cards with a smooth **icon size slider** in the toolbar/view bar.

---

## 4. Complete Feature Specification (Must Preserve 100% of Legacy Capabilities)

### A. Sidebar (Fixed Right in RTL)
- Sections with clean icons:
  1. **מועדפים (Favorites):** Desktop, Documents, Downloads (wired to real OS paths).
  2. **חשבונות ענן (Cloud Remotes):** Dynamic list from Rclone (`Local Mac`, `שלום_רגיל`, `שלום_מורחב`, Google Drive, Dropbox, OneDrive, S3, etc.).
  3. **שרתי Union:** Clearly distinguished Union remotes + quick trigger to Union Wizard.
  4. **דיסק מקומי:** OS-aware local filesystem root / home.
  5. **Bottom Fixed Footer:** Settings (`הגדרות`), Account Management, Notifications / Activity Log.
- Clicking a remote navigates the currently active pane. Each pane also has its own header remote/path switcher so left & right panes can easily point to different accounts simultaneously.

### B. Unified Top Toolbar & File Actions
- Navigation arrows (Back, Forward, Up) + clickable `dir="ltr"` Breadcrumbs.
- Live Search input (filters current pane in real time).
- Clear, functional action buttons (icon + short Hebrew label or crisp tooltip so the interface is immediately intuitive):
  - **העתק (Copy)** & **העבר (Move)** between active pane and opposite pane.
  - **מחק (Delete)** with clean dark confirmation dialog.
  - **תיקייה חדשה (New Folder)** & **שם חדש (Rename)**.
  - **קישור שיתוף (Clean Share Link — Air Explorer Style):**
    - Available in both the top toolbar and Right-Click Context Menu.
    - Executes `rclone link <remote:path>` (which grants public reader permission via Google Drive API).
    - **Crucial URL Cleaning:** Automatically strips Google tracking parameters like `?usp=sharing`, `?usp=drive_link`, `?usp=drivesdk` (e.g., `url.split('?')[0]`) to produce clean canonical links like `https://drive.google.com/drive/folders/<ID>`.
    - Copies automatically to clipboard and shows a sleek Hebrew toast notification confirming the clean link is copied.
  - **אשף Union (Union Wizard)** & **השוואת תיקיות (Folder Compare)** — wire the full logic from `src/legacy_ui/` inside clean dark modals.
  - **View Controls:** Dual/Single Pane Segmented Control, List/Grid toggle, and Grid Size Slider.

### C. Smart Transfer Manager (`src/ui/components/TransferBar.tsx`)
- Docked slim bottom bar that stays unobtrusive (1 compact row showing overall progress bar, active transfer count, aggregate speed in MB/s, ETA).
- Click to expand upward like a smooth drawer/accordion showing:
  - Individual active transfers with Pause / Resume / Cancel controls.
  - Completed / Failed history tab with "Clear History".

### D. Clean 4-Tab Settings Modal (`src/ui/components/GlassSettings.tsx`)
Completely replaces the bloated legacy Settings modal. Structured like modern macOS System Settings with **4 clean tabs only**:
1. **מראה ושפה (Appearance & Language):** Subtle Glass Opacity slider (`0%–100%` updating `--glass-opacity` live + saved to `localStorage`), Hebrew/English switcher.
2. **חשבונות ו-Union (Accounts & Union):** Add/edit/remove Rclone remotes + launch Union Wizard.
3. **ביצועים ורשת (Performance & Network):** Parallel transfers count, bandwidth limit, cache settings.
4. **עדכוני תוכנה (GitHub Auto-Updater):** Displays current version (`v1.0.7`), checks `shalom202770/reclone-pro` GitHub Releases, shows Release Notes, download progress bar, and "Install & Restart" button.

### E. Performance Optimizations (Electron + Rclone)
1. **Virtual Scrolling** in `FileBrowser.tsx` for folders with 500+ items (preserving multi-select & keyboard navigation).
2. **Short-Lived In-Memory Directory Cache (20s TTL)** for instant 0ms Back/Forward navigation, immediately invalidated on any mutation (copy, move, delete, rename, mkdir).
3. **IPC Progress Throttling (`100ms`)** in `electron/main.ts` / `electron/rclone.ts` so high-speed transfers never freeze the React UI thread.

---

## 5. Strict Engineering Rules for Claude
1. **Read before writing:** Always inspect `electron/preload.ts`, `electron/main.ts`, `src/types/`, and the relevant file in `src/legacy_ui/` BEFORE implementing any IPC call or modal. Never guess IPC method names or payload shapes.
2. **Zero Placeholders:** Never ship stub buttons, `// TODO`, or dummy paths like `/ Storage`. Every visible button must be wired and functional.
3. **Preserve All Legacy Functionality:** Do not drop Rclone features (Union, Compare, Logs, Notifications, Auto-Updater) when modernizing the UI.
4. **Cross-Platform Guardrails:** Never hardcode macOS-only paths (`/Users/...`) or macOS-only window assumptions without checking `process.platform` / OS fallbacks for Windows & Linux.
5. **Verify Every Slice:** After each implementation step, run `npm run build` (and `npm run build:electron` if `electron/` was touched) and fix all TypeScript/CSS errors before reporting completion.

---

## 6. Decisions Made With the User (keep following them)
### Look and feel
- The user's most repeated feedback: designs that look "AI" are rejected. Keep things plain and normal, modelled on real macOS apps (Finder, Quick Look, Preview) and on Air Explorer. No blur reveals, no dimmed backdrops behind Quick Look, no browser-like or Google-styled viewers, no decorative glows.
- When unsure what the user means by a visual change, restate it in plain Hebrew and wait for a yes before changing (they asked for this explicitly).
- Quick Look (Space): a plain grey window (always grey, also in the light theme), about 90% of the screen, grows out of the file icon and shrinks back into it, a loading ring then a short zoom-in (no blur). Title bar: round close button, centred name, icon-only "open in app". Previous / next arrows appear on the picture edges only on hover. Folders and archives (and any file without a preview) show a large info card: size, contents, created, modified. Own video/audio player (±10s, speed, repeat, volume, PiP, fullscreen; its bar uses fixed light colours), own PDF viewer with a page-thumbnail column, pinch zoom in images and PDFs.
- The column between the panes: plain square buttons without captions: copy right→left, copy left→right, compare, sync. Shift+click moves instead of copying.
- Rename is labelled "שנה שם" (not "שם חדש").
- Transfers drawer is one Air-Explorer-style table (action, source, target, status, size, progress, speed, ETA), expandable rows, right-click menu, resizable height. Finished transfers turn green.
- Favorites default to the Finder set: Downloads, Documents, Movies (Videos off macOS), Pictures, Desktop; folders can be added by right-click or by dragging to the sidebar.
- Declined idea: a full keyboard-shortcut system. Only the existing shortcuts (Space, Cmd/Ctrl+T/W, Cmd/Ctrl+F, Cmd/Ctrl+Shift+F, Cmd/Ctrl+,).

### Safety rules for features that change files
- Folder sync always runs a dry run first (`rclone sync|copy --dry-run --combined -`) and shows what will be copied / updated / deleted; anything that deletes needs a red button plus a confirm dialog. Changing an option throws the old preview away.
- Sync is refused when source and target are the same folder or one is inside the other; "exact mirror" onto the root of a drive, `/` or the home folder is refused (`syncProblem` in `electron/rclone.ts`, checked again when the transfer starts).
- Plain copies keep `--ignore-existing` (never overwrite); only syncs the user approved update changed files.
- Automatic rules offer only "copy (add and update)" and "move", never mirror. A rule can be saved only after a check of its current source / target / mode / filters. Rules run only while the app is open (overdue rules run at start); a run that found nothing leaves no row and makes no sound.
- Google Drive allows two files with the same name in one folder: selection and keys use `Path + "\u0000" + ID`, never the path alone.

### Downloads of outside tools
- Rclone and ffmpeg are not bundled. They are downloaded on request into the app's own folder (`userData/bin`), over https only, and verified against the publisher's SHA256 before unpacking. Rclone: downloads.rclone.org. ffmpeg: ffmpeg.martin-riedl.de (macOS, Linux), BtbN FFmpeg-Builds on GitHub (Windows, `gpl-shared`). The app prefers its own copy, then one installed on the computer.

### Working with the user
- Before starting a large or complex stage, tell the user first so they can switch the model (they move to Opus for the hard parts).
- Commit to git only when the user asks. The user has declined committing for now; all work is uncommitted on `ui-v1.0.7`.
- Never ask for, repeat or store a Google Client Secret or any other secret. A client secret was once exposed in a screenshot: never repeat it, advise rotating it.
- Do not change sharing permissions or write to the user's real cloud accounts unless asked.

### Testing
- Playwright drives the built app with a throw-away `--user-data-dir` and fixtures under `/tmp/reclone-e2e`; tests must never touch the real profile (`~/Library/Application Support/reclone-pro`) or real folders. Pure helpers (`shareLink.ts`, `bwlimit.ts`) have plain unit specs.
- Real download checks (Rclone, ffmpeg) must run inside Electron with a temp profile: `extract-zip` hangs under plain Node 26, so a Node-only test gives a false failure.
