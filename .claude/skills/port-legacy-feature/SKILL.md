---
name: port-legacy-feature
description: Port a feature from src/legacy_ui/ into the new clean UI in src/ui/. Use whenever a legacy component, modal, or behavior (FilePane, Toolbar, Union Wizard, Compare, Transfers, Settings, Logs) must be rebuilt in the Deep Obsidian design.
---

# Port a legacy feature to src/ui/

Communicate with the user in simple everyday Hebrew. Code, comments, file names and commits stay in English; UI strings go in `src/i18n/he.json` (with `en.json` fallback).

## Procedure (follow in order)

1. **Read first, never guess.**
   - Read the legacy source in `src/legacy_ui/` for the feature.
   - Read `electron/preload.ts` (exact IPC names and payload shapes), and `src/types/`.
   - Read `electron/main.ts` / `electron/rclone.ts` only if a payload or behavior is unclear.
   - Write down (briefly, in the reply) which IPC calls and which legacy behaviors will be reused.
   - Never copy legacy CSS/classes. Take logic only.

2. **Write the new component from scratch in `src/ui/`.** Follow the design rules in `CLAUDE.md`:
   - Deep obsidian dark (`#0c0d10` / `#111216` panes, `#090a0c` / `#14161b` sidebar/toolbar). Subtle glass only: `backdrop-blur-md`, `border-white/[0.08]`, `hover:bg-white/[0.05]`, opacity via `--glass-opacity`.
   - `lucide-react` only, `strokeWidth={1.5}`. Folders `text-sky-400 fill-sky-400/20`. Selected `bg-sky-500/15`.
   - Banned: orange/amber, glowing box-shadows, bulky double borders, loud gradients.
   - RTL layout, but paths, breadcrumbs, sizes, dates and URLs get `dir="ltr"` and `whitespace-nowrap`.
   - Keep traffic-light safe area (`pt-9`/`pt-10` or a drag bar).
   - Use the `frontend-design` skill for polish, without leaving the palette above.
   - Cross-platform: no hardcoded `/Users/...`; check `platform` from `electronAPI`.

3. **Zero placeholders.** Every visible button/menu item must work for real. If its backend piece is not ready yet, do not render it. No `// TODO`, no dummy text.

4. **Verify.** Run `npm run build` (plus `npm run build:electron` if `electron/` changed). Fix all errors before reporting.

5. **Report in simple Hebrew:** what was done, what was verified, what is intentionally left for later slices.

## Guardrails
- Never break `electron/` — change it only when the slice requires it.
- Do not drop legacy capabilities; if a slice skips one, list it explicitly as "later".
- Invalidate any directory cache after mutations (copy, move, delete, rename, mkdir).
