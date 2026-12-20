import { useSyncExternalStore } from 'react';

/** Sidebar shortcuts. Built-in ones are named by `key` (translated, real OS folders); added ones carry their own label. */
export interface Favorite { id: string; key?: 'desktop' | 'documents' | 'downloads' | 'movies' | 'pictures'; label?: string; remote: string; path: string }

const KEY = 'reclone_favorites_v1';
const isMac = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent);
const home = (rel: string): Omit<Favorite, 'id' | 'key'> => ({ remote: 'Local Mac', path: rel });

const DEFAULTS: Favorite[] = [
  { id: 'd-downloads', key: 'downloads', ...home('Downloads') },
  { id: 'd-documents', key: 'documents', ...home('Documents') },
  { id: 'd-movies', key: 'movies', ...home(isMac ? 'Movies' : 'Videos') },
  { id: 'd-pictures', key: 'pictures', ...home('Pictures') },
  { id: 'd-desktop', key: 'desktop', ...home('Desktop') },
];

const load = (): Favorite[] => {
  try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (Array.isArray(v)) return v; } catch { /* ignore */ }
  return DEFAULTS;
};
let favs: Favorite[] = load();
const subs = new Set<() => void>();
const save = (next: Favorite[]) => { favs = next; try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ } subs.forEach((f) => f()); };

export const useFavorites = () => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => favs);

/** Returns false when this folder is already a favourite. */
export const addFavorite = (remote: string, path: string, label: string): boolean => {
  if (favs.some((f) => f.remote === remote && f.path === path)) return false;
  save([...favs, { id: `f-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, label, remote, path }]);
  return true;
};
export const removeFavorite = (id: string) => save(favs.filter((f) => f.id !== id));
export const resetFavorites = () => save(DEFAULTS);
