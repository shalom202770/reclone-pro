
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
- `src/ui/` — **ACTIVE NEW FRONTEND.** Currently contains a working skeleton:
  - `src/ui/layout/MainLayout.tsx`
  - `src/ui/layout/Sidebar.tsx`
  - `src/ui/components/UnifiedToolbar.tsx`
  - `src/ui/components/FileBrowser.tsx`

### Current Live State (What Works vs. What Is Broken/Missing)
- **Works:** `npm run build` passes. App opens in dark Dual Pane mode showing live files from `Local Mac` and cloud remotes (e.g., `שלום_מורחב`, `שלום_רגיל`). Right-side RTL Sidebar loads remotes via IPC. Folder icons are updated to macOS Sky Blue.
- **Broken / Needs Immediate Fix:**
  1. **Toolbar buttons are dead/incomplete:** Top toolbar only renders a few unlinked icons; core file actions (Copy, Move, Delete, New Folder, Rename, Search, Clean Share Link, Union Wizard, Folder Compare, Dual/Single pane toggle, Grid/List + Size Slider) are not wired yet.
  2. **File table formatting bugs:**
     - Sizes display raw KB (e.g. `KB 1967786.4`) and wrap onto 2 lines. Must format automatically to human-readable `B / KB / MB / GB / TB` with `whitespace-nowrap` and fixed column widths.
     - Date column clips on the left edge in RTL dual pane.
     - Breadcrumbs show reversed slashes (`// Local Mac`) because they lack `dir="ltr"`.
  3. **Missing file interactions:** Multi-selection (Click, Cmd/Ctrl+Click, Shift+Click), double-click navigation/open, Drag & Drop between panes, Right-Click Context Menu, and Grid View with icon size slider.
  4. **Missing Settings & Modals:** Bottom-right Settings button (`הגדרות`) is not wired to the new 4-tab Settings modal; Union Wizard, Account Manager, and Folder Compare modals need to be ported/wrapped in the new dark aesthetic.
  5. **Missing Transfer Manager:** Bottom `TransferBar` is not built/wired yet.
  6. **Performance optimizations (Phase 3):** Not implemented yet.

---

## 3. Visual Design Language (STRICT RULES)
The user refined the aesthetic through multiple mockups and live tests and settled on a **Deep Obsidian Modern Finder** look with **very subtle Liquid Glass accents**:

1. **Color Palette (KEEP DEEP DARK — User Loves This):**
   - Deep dark / Obsidian primary canvas (keep the dark elegance currently in `src/ui/`, e.g., `#0c0d10` / `#111216` main panes, `#090a0c` or `#14161b` sidebar & unified toolbar).
   - **Subtle Glass ONLY:** Do NOT use loud purple/neon "AI-slop" gradients or overly washed-out transparency. Use refined `backdrop-blur-md` / `backdrop-blur-xl` with crisp `1px` borders (`border-white/[0.08]` or `border-white/10`) and soft hover surfaces (`hover:bg-white/[0.05]`).
   - Glass transparency must remain user-controllable via CSS variable `--glass-opacity` (saved in `localStorage`, slider in Settings from `0%` solid opaque to subtle glass, defaulting to subtle/clean).
2. **Icons & Accents:**
   - Use `lucide-react` exclusively (`strokeWidth={1.5}`).
   - Folders: **macOS Sky Blue** (`text-sky-400` / `fill-sky-400/20`).
   - Selected rows/items: subtle sky accent (`bg-sky-500/15` with crisp border/highlight).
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