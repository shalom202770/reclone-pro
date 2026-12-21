import type { AppSettings } from '../../types';
import { backend } from './backend';

/** Same storage key the previous UI used, so people keep the values they already chose. */
const KEY = 'reclone_pro_settings';

export type PerfSettings = Pick<AppSettings, 'transfers' | 'checkers' | 'retries' | 'checksum' | 'bwlimitDownload' | 'bwlimitUpload' | 'bwSchedule' | 'fastList'>;

export const PERF_DEFAULTS: PerfSettings = {
  transfers: 8, checkers: 16, retries: 3, checksum: false, bwlimitDownload: '0', bwlimitUpload: '0', bwSchedule: { enabled: false, from: '08:00', to: '18:00', limit: '2M' }, fastList: true,
};

export const loadPerfSettings = (): PerfSettings => {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return { ...PERF_DEFAULTS, ...Object.fromEntries(Object.keys(PERF_DEFAULTS).filter((k) => parsed[k] !== undefined).map((k) => [k, parsed[k]])) } as PerfSettings;
  } catch { return PERF_DEFAULTS; }
};

/** Merges into the stored object so other (legacy) fields are never lost. */
export const savePerfSettings = (next: Partial<PerfSettings>) => {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    localStorage.setItem(KEY, JSON.stringify({ ...parsed, ...next }));
  } catch { /* storage unavailable */ }
};

// ---- glass transparency -------------------------------------------------
const GLASS_KEY = 'reclone_glass_opacity';
export const GLASS_DEFAULT = 12; // percent: 0 = solid, 100 = most see-through (still readable)

export const loadGlass = (): number => {
  try {
    const n = Number(localStorage.getItem(GLASS_KEY));
    return localStorage.getItem(GLASS_KEY) !== null && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : GLASS_DEFAULT;
  } catch { return GLASS_DEFAULT; }
};

/** Applies the slider value to CSS variables used by every surface, and stores it. */
export const applyGlass = (percent: number, persist = true) => {
  const alpha = 1 - (percent / 100) * 0.45; // never below 0.55 so text stays readable
  const root = document.documentElement.style;
  root.setProperty('--glass-opacity', alpha.toFixed(3));
  root.setProperty('--rc-alpha', alpha.toFixed(3));
  if (persist) { try { localStorage.setItem(GLASS_KEY, String(percent)); } catch { /* ignore */ } }
};

// ---- background engine (rclone rcd) ---------------------------------------
const ENGINE_KEY = 'reclone_fast_engine';
export const loadFastEngine = (): boolean => { try { return localStorage.getItem(ENGINE_KEY) !== '0'; } catch { return true; } };
export const saveFastEngine = (on: boolean) => { try { localStorage.setItem(ENGINE_KEY, on ? '1' : '0'); } catch { /* ignore */ } };

// ---- theme (dark / light / follow the system) ------------------------------
export type ThemeMode = 'dark' | 'light' | 'auto';
const THEME_KEY = 'reclone_theme';
export const loadTheme = (): ThemeMode => {
  try { const v = localStorage.getItem(THEME_KEY); return v === 'light' || v === 'auto' ? v : 'dark'; } catch { return 'dark'; }
};
let mediaCleanup: (() => void) | undefined;
/** Applies the theme to the page now, keeps following the system in "auto", and tells the window so the Mac glass matches. */
export const applyTheme = (mode: ThemeMode, persist = true) => {
  mediaCleanup?.();
  const mq = window.matchMedia('(prefers-color-scheme: light)');
  const paint = () => { document.documentElement.dataset.theme = mode === 'auto' ? (mq.matches ? 'light' : 'dark') : mode; };
  paint();
  if (mode === 'auto') { mq.addEventListener('change', paint); mediaCleanup = () => mq.removeEventListener('change', paint); } else mediaCleanup = undefined;
  if (persist) { try { localStorage.setItem(THEME_KEY, mode); } catch { /* ignore */ } }
  backend.setNativeTheme(mode).catch?.(() => {});
};

// ---- folder colour ---------------------------------------------------------
const FOLDER_KEY = 'reclone_folder_color';
/** '' = the theme's own default */
export const loadFolderColor = (): string => { try { return localStorage.getItem(FOLDER_KEY) || ''; } catch { return ''; } };
export const applyFolderColor = (hex: string, persist = true) => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  const root = document.documentElement.style;
  if (m) root.setProperty('--rc-folder-custom', `${parseInt(m[1].slice(0, 2), 16)} ${parseInt(m[1].slice(2, 4), 16)} ${parseInt(m[1].slice(4, 6), 16)}`);
  else root.removeProperty('--rc-folder-custom');
  if (persist) { try { if (m) localStorage.setItem(FOLDER_KEY, hex); else localStorage.removeItem(FOLDER_KEY); } catch { /* ignore */ } }
};

// ---- finished-transfer alert (sound + system notification) -------------------
const NOTIFY_KEY = 'reclone_notify_done';
export const loadNotifyDone = (): boolean => { try { return localStorage.getItem(NOTIFY_KEY) !== '0'; } catch { return true; } };
export const saveNotifyDone = (on: boolean) => { try { localStorage.setItem(NOTIFY_KEY, on ? '1' : '0'); } catch { /* ignore */ } };

/** A short, soft two-note chime made with the Web Audio API (no sound file to ship). */
export const playDoneChime = () => {
  try {
    const Ctx = window.AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    const t0 = ctx.currentTime;
    [[659.25, 0], [880, 0.14]].forEach(([f, d]) => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, t0 + d); g.gain.linearRampToValueAtTime(0.18, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t0 + d + 0.5);
      o.connect(g).connect(ctx.destination); o.start(t0 + d); o.stop(t0 + d + 0.55);
    });
    setTimeout(() => ctx.close().catch(() => {}), 1200);
  } catch { /* no audio available */ }
};
