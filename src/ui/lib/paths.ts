import { RcloneItem } from '../../types';

const LOCAL_NAMES = ['', 'local', 'Local Mac', 'Local PC', 'Local Disk', 'Local Storage', 'Local'];

/** Mirrors electron/rclone.ts isLocalRemote so UI and main process agree. */
export const isLocalRemote = (remote: string): boolean => {
  const r = (remote || '').trim();
  return LOCAL_NAMES.includes(r) || r.startsWith('/') || r.startsWith('\\') || /^[a-zA-Z]:([\\/]|$)/.test(r);
};

const sepOf = (p: string) => (p.includes('\\') && !p.includes('/') ? '\\' : '/');

/** Parent folder of a path. Works for local (absolute, / or \) and cloud (relative) paths. */
export const dirname = (p: string): string => {
  const sep = sepOf(p);
  const trimmed = p.length > 1 ? p.replace(/[\\/]+$/, '') : p;
  const idx = trimmed.lastIndexOf(sep);
  if (idx < 0) return '';
  if (idx === 0) return sep; // "/foo" -> "/"
  const parent = trimmed.slice(0, idx);
  return /^[a-zA-Z]:$/.test(parent) ? parent + sep : parent; // "C:\foo" -> "C:\"
};

export const joinPath = (dir: string, name: string, local: boolean): string => {
  if (!dir) return name;
  const sep = local ? sepOf(dir) : '/';
  return dir.endsWith(sep) ? dir + name : dir + sep + name;
};

export interface Crumb { label: string; path: string }

/** Clickable breadcrumb segments for a directory path. */
export const toCrumbs = (dir: string, local: boolean): Crumb[] => {
  const sep = local ? sepOf(dir) : '/';
  const parts = dir.split(/[\\/]/).filter(Boolean);
  const crumbs: Crumb[] = [];
  let acc = local && sep === '/' ? '' : '';
  parts.forEach((part, i) => {
    if (local) {
      if (sep === '\\') acc = i === 0 ? (/^[a-zA-Z]:$/.test(part) ? part + '\\' : part) : joinPath(acc, part, true);
      else acc = acc + '/' + part;
    } else {
      acc = acc ? acc + '/' + part : part;
    }
    crumbs.push({ label: part, path: acc });
  });
  return crumbs;
};

/** The real folder being shown: local panes may start with '' or a relative name, so derive it from listed items. */
export const resolveCurrentDir = (path: string, local: boolean, items: RcloneItem[]): string => {
  if (local && items.length > 0) return dirname(items[0].Path);
  return path;
};

export const displayExt = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i > 0 && i < name.length - 1 ? name.slice(i + 1).toUpperCase() : '';
};
