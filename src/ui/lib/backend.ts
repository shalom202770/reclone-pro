import type { Backend } from '../../types/backend';

/**
 * The one door from the interface to the engine side of the app (Rclone, files, windows, updates).
 * Every component imports `backend` from here and never touches `window.electronAPI` itself, so another edition
 * (for example Rust + Tauri) only has to provide a different implementation of `Backend` (see `src/types/backend.ts`).
 *
 * Today the implementation is the Electron preload object. It is looked up on every call, so it still works if the
 * preload finishes a moment later. If no engine is there (the page opened in a plain browser):
 *  - functions return a rejected promise (calls that return nothing do nothing),
 *  - `on…` subscriptions return a no-op unsubscribe,
 *  - `isMac` / `isWindows` are false.
 */
const impl = (): Backend | undefined => window.electronAPI;

/** Calls that return nothing, so a missing engine cannot turn them into an unhandled rejection. */
const FIRE_AND_FORGET = new Set(['windowMinimize', 'windowMaximize', 'windowClose', 'windowControl', 'installUpdate']);

export const backend: Backend = new Proxy({} as Backend, {
  get(_target, prop) {
    if (typeof prop !== 'string') return undefined;
    const api = impl() as unknown as Record<string, unknown> | undefined;
    const value = api?.[prop];
    if (typeof value === 'function') return (...args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(api, args);
    if (value !== undefined) return value; // plain values: isMac, isWindows, platform
    if (prop.startsWith('on')) return () => () => {};
    if (prop === 'getPathForFile') return () => '';
    if (prop === 'platform') return '';
    if (prop === 'isMac' || prop === 'isWindows') return false;
    if (FIRE_AND_FORGET.has(prop)) return () => {};
    return () => Promise.reject(new Error(`backend.${prop}: no engine is available`));
  },
});

/** True when an engine is attached (false only when the page is opened in a plain browser). */
export const hasBackend = (): boolean => !!impl();
