import type { RcloneItem } from '../../types';
import { dirname, isLocalRemote } from './paths';

/**
 * Cache of folder listings, so folders open instantly (stale-while-revalidate):
 *   age < FRESH_MS   -> show it, no network at all
 *   otherwise        -> show it at once and refresh quietly in the background
 *
 * Cloud listings are also saved on disk (localStorage), so the next time the app starts the account is already
 * on screen while the real listing loads in the background (which can take 30+ seconds on a busy Google Drive).
 * Local folders are never saved: they are fast, and they change outside the app.
 */
export const FRESH_MS = 10_000;
const MAX_AGE_LOCAL_MS = 10 * 60_000;
const MAX_AGE_CLOUD_MS = 14 * 24 * 3600_000;
const MAX_ENTRIES = 100;
const MAX_SAVED_ENTRIES = 60;
const MAX_SAVED_CHARS = 3_000_000; // stay well inside the ~5 MB browser storage limit
const STORAGE_KEY = 'reclone_dir_cache_v1';

interface Entry { items: RcloneItem[]; at: number }
const store = new Map<string, Entry>();

const keyOf = (remote: string, path: string, hidden: boolean) => `${remote}\u0000${path}\u0000${hidden ? 1 : 0}`;
const remoteOfKey = (k: string) => k.split('\u0000')[0];
const isCloudKey = (k: string) => !isLocalRemote(remoteOfKey(k));

// ---- saving / loading ------------------------------------------------------
const slim = (i: RcloneItem): RcloneItem => ({ Path: i.Path, Name: i.Name, Size: i.Size, ModTime: i.ModTime, IsDir: i.IsDir, ...(i.ID ? { ID: i.ID } : {}), ...(i.MimeType ? { MimeType: i.MimeType } : {}) });

let saveTimer: ReturnType<typeof setTimeout> | undefined;
const saveNow = () => {
  saveTimer = undefined;
  try {
    const cloud = [...store.entries()].filter(([k]) => isCloudKey(k)).slice(-MAX_SAVED_ENTRIES); // newest are last
    const out: Array<[string, Entry]> = [];
    let size = 0;
    for (const [k, e] of cloud.reverse()) { // newest first, stop when the budget is used
      const entry: Entry = { at: e.at, items: e.items.map(slim) };
      size += JSON.stringify(entry).length + k.length;
      if (size > MAX_SAVED_CHARS) break;
      out.push([k, entry]);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, entries: out.reverse() }));
  } catch { /* storage full or unavailable: the in-memory cache still works */ }
};
const scheduleSave = () => { if (!saveTimer) saveTimer = setTimeout(saveNow, 800); };

const loadSaved = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data?.v !== 1 || !Array.isArray(data.entries)) return;
    for (const [k, e] of data.entries as Array<[string, Entry]>) {
      if (typeof k === 'string' && e && Array.isArray(e.items) && typeof e.at === 'number' && isCloudKey(k)) store.set(k, e);
    }
  } catch { /* damaged data: start empty */ }
};
loadSaved();
if (typeof window !== 'undefined') window.addEventListener('beforeunload', () => { if (saveTimer) { clearTimeout(saveTimer); saveNow(); } });

// ---- API ---------------------------------------------------------------------
export const getCached = (remote: string, path: string, hidden: boolean): { items: RcloneItem[]; age: number } | null => {
  const k = keyOf(remote, path, hidden);
  const e = store.get(k);
  if (!e) return null;
  const age = Date.now() - e.at;
  if (age > (isLocalRemote(remote) ? MAX_AGE_LOCAL_MS : MAX_AGE_CLOUD_MS)) { store.delete(k); return null; }
  store.delete(k); store.set(k, e); // most recently used goes last
  return { items: e.items, age };
};

export const putCached = (remote: string, path: string, hidden: boolean, items: RcloneItem[]) => {
  store.set(keyOf(remote, path, hidden), { items, at: Date.now() });
  while (store.size > MAX_ENTRIES) store.delete(store.keys().next().value as string);
  if (!isLocalRemote(remote)) scheduleSave();
};

/** Cheap fingerprint to tell whether a background refresh actually changed anything. */
export const signature = (items: RcloneItem[]): string => {
  let s = String(items.length);
  for (const i of items) s += `|${i.Path}:${i.Size}:${i.ModTime}`;
  return s;
};

/**
 * Forget what we know after a change. Cloud paths are consistent, so only the folder and its parent are dropped.
 * Local paths can be written several ways (relative, absolute), so every local listing is dropped to be safe.
 */
export const invalidateDir = (remote: string, dir: string) => {
  const local = isLocalRemote(remote);
  const parent = dir ? dirname(dir) : '';
  for (const k of [...store.keys()]) {
    const [r, p] = k.split('\u0000');
    if (local ? isLocalRemote(r) : r === remote && (p === dir || p === parent || p === '')) store.delete(k);
  }
  if (!local) scheduleSave();
};

export const invalidateRemote = (remote: string) => {
  for (const k of [...store.keys()]) if (remoteOfKey(k) === remote) store.delete(k);
  if (!isLocalRemote(remote)) scheduleSave();
};

/** Coming back from another program: local folders may have changed. Cloud entries stay (they refresh quietly anyway). */
export const clearLocal = () => { for (const k of [...store.keys()]) if (!isCloudKey(k)) store.delete(k); };

/** Everything, also what is saved on disk (Settings > clear). */
export const clearAll = () => {
  store.clear();
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = undefined; }
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
};
