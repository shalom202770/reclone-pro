import { useVirtualizer } from '@tanstack/react-virtual';
import React, { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, ChevronDown, ChevronRight, Check, Cloud, Copy, ExternalLink, FolderPlus, HardDrive,
  Layers, Link2, Pencil, RefreshCw, Trash2, AlertTriangle, Info, Fingerprint, FileArchive, PackageOpen, Image as ImageIcon,
  Film, Music, FolderInput, ListOrdered, LayoutGrid, LayoutList, Upload, FileUp, FolderUp, ZoomIn, ZoomOut, MoveRight, Star, Eye,
} from 'lucide-react';
import type { RcloneItem, RemoteInfo } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes, getFileCategory } from '../../lib/utils';
import { FileIcon } from './FileIcon';
import { ContextMenu, MenuItem } from './ContextMenu';
import { ConfirmDialog, PromptDialog } from './Dialogs';
import { BatchRenameModal, ChecksumModal, DuplicatesModal, InfoModal } from './FileTools';
import { requestFfmpeg } from './FfmpegSetup';
import { addFavorite } from '../lib/favorites';
import { QuickLook } from './QuickLook';
import { displayExt, dirname, isLocalRemote, joinPath, resolveCurrentDir, toCrumbs } from '../lib/paths';
import { FRESH_MS, getCached, invalidateDir, invalidateRemote, putCached, signature } from '../lib/dirCache';
import { backend } from '../lib/backend';

export type ViewMode = 'list' | 'grid';
type SortKey = 'name' | 'size' | 'type' | 'date';

/** Actions the top toolbar can trigger on the active pane. */
export interface FileBrowserHandle {
  newFolder: () => void;
  rename: () => void;
  remove: () => void;
  shareLink: () => void;
  refresh: () => void;
  goUp: () => void;
  getSelected: () => RcloneItem[];
  getDir: () => string;
  getItems: () => RcloneItem[];
  scanDuplicates: () => void;
}

export interface SelectionInfo { count: number; shareable: boolean; local: boolean }

export interface FileBrowserProps {
  remote: string;
  path: string;
  remotes: RemoteInfo[];
  active: boolean;
  viewMode: ViewMode;
  iconSize: number;
  onActivate: () => void;
  onNavigate: (path: string) => void;
  onRemoteChange: (remote: string) => void;
  onToast: (message: string, kind?: 'ok' | 'error') => void;
  showHidden: boolean;
  filter: string;
  onSelectionChange: (info: SelectionInfo) => void;
  /** bumps when a transfer finishes, so the folder reloads */
  refreshToken: number;
  /** items dragged from a pane (or from the OS) dropped here */
  onDropItems: (payload: DragPayload, dstDir: string, move: boolean) => void;
  onDropOsFiles: (paths: string[], dstDir: string) => void;
  /** every pane has its own view: list or grid, and its own icon size */
  onViewChange: (patch: { mode?: ViewMode; iconSize?: number }) => void;
  onOpenInTab?: (path: string) => void;
  onUpload: (kind: 'files' | 'folder') => void;
  /** with two panes, selected items can be sent to the other pane */
  canSend: boolean;
  onSend: (op: 'copy' | 'move') => void;
}

export const DRAG_MIME = 'application/x-reclone-items';
export interface DragPayload { remote: string; items: Array<Pick<RcloneItem, 'Path' | 'Name' | 'Size' | 'IsDir'>> }

/** Selection key. Google Drive can hold two files with the SAME name in one folder: the ID keeps them apart. */
export const selKey = (i: RcloneItem) => (i.ID ? `${i.Path}\u0000${i.ID}` : i.Path);

/**
 * List columns by pane width. The name column never gets narrower than 180px (it used to vanish in a half-screen window):
 * when the pane is narrow, the type and then the date column are dropped instead. The name column also stops at 520px,
 * so in a single wide pane the size is not a screen away from the name.
 */
const colsFor = (w: number) => {
  const base = 'grid items-center gap-x-3 px-3 justify-start';
  if (w >= 560) return { cls: `${base} grid-cols-[minmax(180px,520px)_84px_92px_132px]`, type: true, date: true };
  if (w >= 450) return { cls: `${base} grid-cols-[minmax(180px,520px)_84px_132px]`, type: false, date: true };
  return { cls: `${base} grid-cols-[minmax(180px,520px)_84px]`, type: false, date: false };
};

const pad = (n: number) => String(n).padStart(2, '0');
const formatDateTime = (iso: string) => {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '--';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const errText = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e));

// Tiles come and go while scrolling (virtualization), so remember thumbnails we already have.
const thumbMemory = new Map<string, string>();
const thumbKey = (remote: string, item: RcloneItem) => `${remote}\u0000${item.Path}\u0000${item.ModTime}`;

/** One tile of the grid view; loads its thumbnail lazily once it scrolls into view. */
const GridTile = ({
  item, remote, iconSize, selected, dropHover, onDragStart, onMouseDown, onClick, onDoubleClick, onContextMenu,
}: {
  item: RcloneItem; remote: string; iconSize: number; selected: boolean; dropHover: boolean; onDragStart: (e: React.DragEvent) => void;
  onMouseDown: (e: React.MouseEvent) => void; onClick: (e: React.MouseEvent) => void;
  onDoubleClick: () => void; onContextMenu: (e: React.MouseEvent) => void;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<string | null>(() => thumbMemory.get(thumbKey(remote, item)) ?? null);
  const cat = getFileCategory(item.Name, item.IsDir);
  const wantsThumb = cat === 'image' || cat === 'video';

  useEffect(() => {
    const known = thumbMemory.get(thumbKey(remote, item));
    setThumb(known ?? null);
    if (known || !wantsThumb) return;
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting) return;
      io.disconnect();
      backend.getThumbnailUrl(remote, item.Path, item.ID)
        .then((url) => {
          if (!url) return;
          if (thumbMemory.size > 800) thumbMemory.clear();
          thumbMemory.set(thumbKey(remote, item), url);
          if (!cancelled) setThumb(url);
        })
        .catch(() => {});
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); };
  }, [remote, item.Path, item.ID, item.ModTime, wantsThumb]);

  return (
    <div
      ref={ref}
      data-path={item.Path}
      data-dir={item.IsDir ? '1' : undefined}
      draggable
      onDragStart={onDragStart}
      onMouseDown={onMouseDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      className={`flex cursor-default flex-col items-center gap-1.5 rounded-lg border p-2 transition-colors ${
        dropHover ? 'border-sky-400/60 bg-sky-500/25' : selected ? 'border-sky-400/40 bg-sky-500/15' : 'border-transparent hover:bg-white/[0.05]'
      }`}
    >
      <div className="flex w-full items-center justify-center overflow-hidden rounded-md" style={{ height: iconSize }}>
        {thumb ? (
          <img src={thumb} alt="" draggable={false} className="max-h-full max-w-full rounded-md object-contain" onError={() => setThumb(null)} />
        ) : (
          <FileIcon name={item.Name} isDir={item.IsDir} size={Math.round(iconSize * 0.92)} />
        )}
      </div>
      <div dir="auto" title={item.Name} className="line-clamp-2 w-full break-words text-center text-[12px] leading-tight text-zinc-300">
        {item.Name}
      </div>
    </div>
  );
};

const StripBtn = ({ icon, label, text, onClick, disabled, danger, compact, pressed, title }: {
  icon: React.ReactNode; label: string; text?: string; onClick: () => void; disabled?: boolean; danger?: boolean; compact?: boolean; pressed?: boolean; title?: string;
}) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title || label}
    aria-label={label}
    aria-expanded={pressed}
    className={`flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] transition-colors disabled:opacity-[0.55] ${
      danger ? 'text-zinc-300 enabled:hover:bg-red-500/15 enabled:hover:text-red-300' : 'text-zinc-300 enabled:hover:bg-white/[0.07] enabled:hover:text-white'
    } ${pressed ? 'bg-white/[0.07]' : ''}`}
  >
    <span className="text-zinc-400">{icon}</span>
    {!compact && <span className="whitespace-nowrap">{text ?? label}</span>}
  </button>
);

/** List / grid switch and the icon-size slider of ONE pane. */
const ViewControls = ({ mode, size, onMode, onSize, labels }: {
  mode: ViewMode; size: number; onMode: (m: ViewMode) => void; onSize: (n: number) => void; labels: { list: string; grid: string; size: string };
}) => (
  <div className="flex shrink-0 items-center gap-2">
    {mode === 'grid' && (
      <div dir="ltr" className="flex items-center gap-1.5 text-zinc-500">
        <ZoomOut size={12} strokeWidth={1.5} />
        <input type="range" min={64} max={200} step={4} value={size} onChange={(e) => onSize(Number(e.target.value))} aria-label={labels.size} title={labels.size} className="rc-range w-20" />
        <ZoomIn size={14} strokeWidth={1.5} />
      </div>
    )}
    <div className="flex rounded-md bg-white/[0.06] p-0.5">
      {([['list', labels.list, <LayoutList key="l" size={14} strokeWidth={1.5} />], ['grid', labels.grid, <LayoutGrid key="g" size={14} strokeWidth={1.5} />]] as const).map(([m, label, icon]) => (
        <button key={m} onClick={() => onMode(m)} aria-label={label} title={label} aria-pressed={mode === m}
          className={`rounded px-1.5 py-1 transition-colors ${mode === m ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-100'}`}>{icon}</button>
      ))}
    </div>
  </div>
);

const FileBrowserInner = forwardRef<FileBrowserHandle, FileBrowserProps>(({
  remote, path, remotes, active, viewMode, iconSize, onActivate, onNavigate, onRemoteChange, onToast,
  showHidden, filter, onSelectionChange, refreshToken, onDropItems, onDropOsFiles, onOpenInTab, onViewChange, onUpload, canSend, onSend,
}, handleRef) => {
  const { t } = useTranslation();
  const local = isLocalRemote(remote);
  const currentInfo = remotes.find((r) => r.name === remote);

  const [items, setItems] = useState<RcloneItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<number>(-1);
  const [focusIdx, setFocusIdx] = useState<number>(-1);
  const [sort, setSort] = useState<{ key: SortKey; order: 'asc' | 'desc' }>({ key: 'name', order: 'asc' });
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<
    | { kind: 'rename'; item: RcloneItem }
    | { kind: 'newFolder' }
    | { kind: 'delete'; targets: RcloneItem[] }
    | { kind: 'info'; item: RcloneItem }
    | { kind: 'checksum'; item: RcloneItem }
    | { kind: 'batch'; items: RcloneItem[] }
    | { kind: 'folderWith'; items: RcloneItem[] }
    | { kind: 'duplicates' }
    | null
  >(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const uploadRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const bodyRef = useRef<HTMLDivElement>(null);
  const crumbsRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);
  const lastRemote = useRef(remote);
  const [slow, setSlow] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const forceRef = useRef(false); // set by reload(): skip the cache once
  const itemsRef = useRef<RcloneItem[]>([]);
  itemsRef.current = items;

  // ---- loading ---------------------------------------------------------
  useEffect(() => {
    if (!remote) return;
    const id = ++reqId.current;
    const force = forceRef.current;
    forceRef.current = false;
    const remoteChanged = lastRemote.current !== remote;
    if (remoteChanged) {
      // switching account: drop the old account's files right away instead of showing them behind a spinner
      lastRemote.current = remote;
      setItems([]);
      setSelected(new Set());
    }
    setError(null);

    const hit = force ? null : getCached(remote, path, showHidden);
    if (hit) {
      // instant: show the remembered listing; navigation starts with a clean selection
      setItems(hit.items);
      itemsRef.current = hit.items;
      setLoading(false);
      setSelected(new Set());
      setAnchor(-1);
      setFocusIdx(-1);
      if (hit.age < FRESH_MS) return;
      setRevalidating(true);
    } else {
      setLoading(true);
    }

    const silent = !!hit;
    backend.listItems(remote, path, showHidden)
      .then((data) => {
        if (id !== reqId.current) return;
        const fresh = data || [];
        putCached(remote, path, showHidden, fresh);
        if (silent && signature(fresh) === signature(itemsRef.current)) return; // nothing changed: touch nothing
        setItems(fresh);
        if (silent) {
          // keep the selection of items that still exist
          const names = new Set(fresh.map(selKey));
          setSelected((prev) => new Set([...prev].filter((p) => names.has(p))));
        } else {
          setSelected(new Set());
          setAnchor(-1);
          setFocusIdx(-1);
        }
      })
      .catch((e) => {
        if (id !== reqId.current) return;
        if (silent) return; // a failed quiet refresh must not wipe what the user already sees
        setItems([]);
        setError(errText(e));
      })
      .finally(() => { if (id === reqId.current) { setLoading(false); setRevalidating(false); } });
  }, [remote, path, reloadKey, showHidden]);

  /** Refresh now, ignoring the cache. Also what every change (create, rename, delete...) calls afterwards. */
  const reload = useCallback(() => {
    invalidateDir(remote, resolveCurrentDirRef.current);
    forceRef.current = true;
    setReloadKey((k) => k + 1);
  }, [remote]);

  // a finished transfer may have changed this account: forget it and reload
  const firstToken = useRef(true);
  useEffect(() => {
    if (firstToken.current) { firstToken.current = false; return; }
    invalidateRemote(remote);
    forceRef.current = true;
    setReloadKey((k) => k + 1);
  }, [refreshToken]); // eslint-disable-line react-hooks/exhaustive-deps

  // only show the placeholder if loading takes a moment, so quick folders don't flash
  useEffect(() => {
    if (!loading) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), 140);
    return () => clearTimeout(timer);
  }, [loading]);

  const currentDir = useMemo(() => resolveCurrentDir(path, local, items), [path, local, items]);
  const resolveCurrentDirRef = useRef(currentDir);
  resolveCurrentDirRef.current = currentDir;
  const crumbs = useMemo(() => toCrumbs(currentDir, local), [currentDir, local]);

  // keep the end of the breadcrumb visible
  useEffect(() => {
    const el = crumbsRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [crumbs]);

  useEffect(() => {
    if (!uploadOpen) return;
    const close = (e: MouseEvent) => { if (!uploadRef.current?.contains(e.target as Node)) setUploadOpen(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [uploadOpen]);

  // close account popover on outside click
  useEffect(() => {
    if (!accountOpen) return;
    const close = (e: MouseEvent) => { if (!accountRef.current?.contains(e.target as Node)) setAccountOpen(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [accountOpen]);

  // ---- sorting ---------------------------------------------------------
  const sorted = useMemo(() => {
    const dir = sort.order === 'asc' ? 1 : -1;
    const val = (i: RcloneItem): string | number => {
      switch (sort.key) {
        case 'size': return i.Size;
        case 'date': return new Date(i.ModTime).getTime() || 0;
        case 'type': return i.IsDir ? '' : displayExt(i.Name).toLowerCase();
        default: return i.Name.toLowerCase();
      }
    };
    const q = filter.trim().toLowerCase();
    const visible = q ? items.filter((i) => i.Name.toLowerCase().includes(q)) : items;
    return [...visible].sort((a, b) => {
      if (a.IsDir !== b.IsDir) return a.IsDir ? -1 : 1;
      const va = val(a); const vb = val(b);
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.Name.localeCompare(b.Name, undefined, { numeric: true });
    });
  }, [items, sort, filter]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, order: s.order === 'asc' ? 'desc' : 'asc' } : { key, order: 'asc' }));

  // ---- selection -------------------------------------------------------
  const selectIndex = useCallback((idx: number, mods: { meta: boolean; shift: boolean }) => {
    const item = sorted[idx];
    if (!item) return;
    setFocusIdx(idx);
    if (mods.shift && anchor >= 0) {
      const [from, to] = anchor < idx ? [anchor, idx] : [idx, anchor];
      const range = sorted.slice(from, to + 1).map(selKey);
      setSelected((prev) => (mods.meta ? new Set([...prev, ...range]) : new Set(range)));
      return;
    }
    setAnchor(idx);
    setSelected((prev) => {
      if (mods.meta) {
        const next = new Set(prev);
        const k = selKey(item);
        if (next.has(k)) next.delete(k); else next.add(k);
        return next;
      }
      return new Set([selKey(item)]);
    });
  }, [sorted, anchor]);

  const openItem = useCallback((item: RcloneItem) => {
    if (item.IsDir) { onNavigate(item.Path); return; }
    if (local) backend.openPath(item.Path, remote).catch((e) => onToast(errText(e), 'error'));
  }, [local, remote, onNavigate, onToast]);

  const selectedItems = useMemo(() => sorted.filter((i) => selected.has(selKey(i))), [sorted, selected]);

  // ---- quick look (Space) ------------------------------------------------
  const [lookAt, setLookAt] = useState<string | null>(null);
  const lookFiles = sorted; // folders too: they show an info card
  const lookIndex = lookAt ? lookFiles.findIndex((i) => selKey(i) === lookAt) : -1;
  const openLook = () => {
    const start = (focusIdx >= 0 && sorted[focusIdx] && selected.has(selKey(sorted[focusIdx])) ? sorted[focusIdx] : null) ?? selectedItems[0];
    if (start) setLookAt(selKey(start));
  };
  const lookGo = useCallback((i: number) => {
    const it = lookFiles[i];
    if (!it) return;
    setLookAt(selKey(it));
    setSelected(new Set([selKey(it)]));
    const idx = sorted.indexOf(it);
    if (idx >= 0) { setFocusIdx(idx); setAnchor(idx); }
  }, [lookFiles, sorted]);

  useEffect(() => {
    onSelectionChange({ count: selectedItems.length, shareable: !local && selectedItems.length === 1, local });
  }, [selectedItems.length, local, onSelectionChange]);

  // ---- actions ---------------------------------------------------------
  const goUp = () => {
    if (crumbs.length === 0) return;
    onNavigate(dirname(currentDir));
  };

  const copyPath = (item: RcloneItem) => {
    const text = local ? item.Path : `${remote}:${item.Path}`;
    navigator.clipboard.writeText(text).then(() => onToast(t('browser.pathCopied')), () => onToast(t('browser.actionFailed'), 'error'));
  };

  /** Direct Google Drive link built from the item ID (the same clean format Drive itself uses). */
  const driveDirectLink = (item: RcloneItem) =>
    item.IsDir ? `https://drive.google.com/drive/folders/${item.ID}` : `https://drive.google.com/file/d/${item.ID}/view`;

  const shareLink = async (item: RcloneItem) => {
    if (local) { onToast(t('browser.shareLocalOnly'), 'error'); return; } // rclone cannot make a link for a file on this computer
    const copy = (text: string) => navigator.clipboard.writeText(text);
    try {
      const res = await backend.getShareLink(remote, item.Path, item.IsDir);
      if (res.success && res.url) {
        await copy(res.url);
        onToast(t('browser.linkCopied'));
        return;
      }
      // Could not open public access (e.g. 403: not the owner/editor). On Google Drive fall back to the plain link.
      if (currentInfo?.type === 'drive' && item.ID) {
        await copy(driveDirectLink(item));
        onToast(t('browser.linkCopiedNoPublic'));
        return;
      }
      onToast(/403|insufficientFilePermissions/i.test(res.error || '') ? t('browser.shareNoPermission') : t('browser.linkFailed'), 'error');
    } catch (e) {
      if (currentInfo?.type === 'drive' && item.ID) {
        await copy(driveDirectLink(item)).catch(() => {});
        onToast(t('browser.linkCopiedNoPublic'));
        return;
      }
      onToast(t('browser.linkFailed'), 'error');
    }
  };

  const doRename = async (item: RcloneItem, newName: string) => {
    setDialog(null);
    if (newName === item.Name) return;
    setBusy(t('browser.busyRename'));
    try {
      await backend.renameItem(remote, item.Path, joinPath(dirname(item.Path), newName, local));
      reload();
    } catch (e) { onToast(errText(e), 'error'); }
    finally { setBusy(null); }
  };

  const doCreateFolder = async (name: string) => {
    setDialog(null);
    setBusy(t('browser.busyCreate'));
    try {
      await backend.createFolder(remote, currentDir, name);
      // show it right away; the reload below confirms it from the server
      setItems((prev) => [...prev, { Path: joinPath(currentDir, name, local), Name: name, Size: 0, ModTime: new Date().toISOString(), IsDir: true }]);
      onToast(t('browser.folderCreated'));
      reload();
    } catch (e) { onToast(errText(e), 'error'); }
    finally { setBusy(null); }
  };

  const doDelete = async (targets: RcloneItem[]) => {
    setDialog(null);
    setBusy(t('browser.busyDelete'));
    try {
      for (const it of targets) await backend.deleteItem(remote, it.Path, it.IsDir);
    } catch (e) { onToast(errText(e), 'error'); }
    finally { setBusy(null); }
    reload();
  };

  useImperativeHandle(handleRef, () => ({
    newFolder: () => setDialog({ kind: 'newFolder' }),
    rename: () => { if (selectedItems.length === 1) setDialog({ kind: 'rename', item: selectedItems[0] }); },
    remove: () => { if (selectedItems.length > 0) setDialog({ kind: 'delete', targets: selectedItems }); },
    shareLink: () => { if (selectedItems.length === 1) shareLink(selectedItems[0]); },
    refresh: reload,
    goUp,
    getSelected: () => selectedItems,
    getDir: () => currentDir,
    getItems: () => items,
    scanDuplicates: () => { if (local) setDialog({ kind: 'duplicates' }); },
  }));

  // ---- file tools (compress, convert, ...) ------------------------------
  const ARCHIVE_RE = /\.(zip|7z|rar|tar|tgz|tar\.gz)$/i;
  const runTool = async (busyText: string, job: () => Promise<{ success: boolean; error?: string } | void>) => {
    setBusy(busyText);
    try {
      const res = await job();
      if (res && res.success === false) {
        if (res.error === 'ffmpeg-missing') requestFfmpeg();
        else onToast(res.error ? `${t('uiFiles.toolFailed')}: ${res.error.split('\n')[0].slice(0, 140)}` : t('uiFiles.toolFailed'), 'error');
      }
      else onToast(t('uiFiles.done'));
    } catch (e) { onToast(errText(e) || t('uiFiles.toolFailed'), 'error'); }
    finally { setBusy(null); reload(); }
  };

  // never put a result where something with that name already exists (extracting "A.mov.zip" would otherwise target the file "A.mov")
  const takenNames = () => new Set(items.map((i) => i.Name));
  const uniqueName = (wanted: string, suffix = '') => {
    const taken = takenNames();
    if (!taken.has(wanted + suffix)) return wanted + suffix;
    for (let n = 2; n < 1000; n++) if (!taken.has(`${wanted} ${n}${suffix}`)) return `${wanted} ${n}${suffix}`;
    return `${wanted} ${Date.now()}${suffix}`;
  };
  const compress = (item: RcloneItem) =>
    runTool(t('uiFiles.busyCompress'), () => backend.archiveCompress(item.Path, joinPath(dirname(item.Path), uniqueName(item.Name, '.zip'), local), remote));
  const extract = (item: RcloneItem) =>
    runTool(t('uiFiles.busyExtract'), () => backend.archiveExtract(item.Path, joinPath(dirname(item.Path), uniqueName(item.Name.replace(ARCHIVE_RE, '')), local), remote));
  const convertImage = (item: RcloneItem, fmt: 'jpeg' | 'png') => runTool(t(local ? 'uiFiles.busyConvert' : 'uiFiles.busyConvertCloud'), () => backend.imageConvert(item.Path, fmt, remote));
  const convertMedia = (item: RcloneItem, preset: 'mp4' | 'mp3' | 'web') =>
    runTool(t(local ? 'uiFiles.busyConvert' : 'uiFiles.busyConvertCloud'), () => backend.mediaConvert(item.Path, item.Path.replace(/\.[^.\\/]+$/, `_converted.${preset === 'mp3' ? 'mp3' : 'mp4'}`), preset, remote));

  const applyBatchRename = async (renames: Array<{ item: RcloneItem; newName: string }>) => {
    setDialog(null);
    setBusy(t('browser.busyRename'));
    try {
      for (const r of renames) await backend.renameItem(remote, r.item.Path, joinPath(dirname(r.item.Path), r.newName, local));
      onToast(t('uiFiles.renamed', { count: renames.length }));
    } catch (e) { onToast(errText(e), 'error'); }
    finally { setBusy(null); reload(); }
  };

  const moveIntoNewFolder = async (targets: RcloneItem[], name: string) => {
    setDialog(null);
    setBusy(t('uiFiles.busyMove'));
    try {
      await backend.createFolder(remote, currentDir, name);
      const res = await backend.moveItems(targets.map((i) => i.Path), joinPath(currentDir, name, true), remote);
      if (!res.success) onToast(res.error || t('uiFiles.toolFailed'), 'error');
    } catch (e) { onToast(errText(e), 'error'); }
    finally { setBusy(null); reload(); }
  };

  const deleteMany = async (paths: string[]) => {
    setDialog(null);
    setBusy(t('browser.busyDelete'));
    try {
      for (const p of paths) await backend.deleteItem(remote, p, false);
      onToast(t('uiFiles.dupDeleted', { count: paths.length }));
    } catch (e) { onToast(errText(e), 'error'); }
    finally { setBusy(null); reload(); }
  };

  // ---- context menu ----------------------------------------------------
  const menuForItems = (targets: RcloneItem[]): MenuItem[] => {
    const one = targets.length === 1 ? targets[0] : null;
    const out: MenuItem[] = [];
    if (one && (one.IsDir || local)) {
      out.push({ key: 'open', label: t('browser.open'), icon: <ExternalLink size={14} strokeWidth={1.5} />, onSelect: () => openItem(one) });
    }
    if (one && one.IsDir && onOpenInTab) {
      out.push({ key: 'newTab', label: t('tabs.openInTab'), icon: <ExternalLink size={14} strokeWidth={1.5} />, onSelect: () => onOpenInTab(one.Path) });
    }
    if (one && one.IsDir) {
      out.push({ key: 'fav', label: t('uiSidebar.addFavorite'), icon: <Star size={14} strokeWidth={1.5} />, onSelect: () => onToast(addFavorite(remote, one.Path, one.Name) ? t('uiSidebar.favoriteAdded', { name: one.Name }) : t('uiSidebar.favoriteExists')) });
    }
    if (one && !one.IsDir) {
      out.push({ key: 'look', label: t('preview.menu'), icon: <Eye size={14} strokeWidth={1.5} />, onSelect: () => setLookAt(selKey(one)) });
    }
    if (one) {
      out.push({ key: 'share', label: t('browser.shareLink'), icon: <Link2 size={14} strokeWidth={1.5} />, onSelect: () => shareLink(one) });
    }
    if (one) {
      out.push({ key: 'copyPath', label: t('browser.copyPath'), icon: <Copy size={14} strokeWidth={1.5} />, onSelect: () => copyPath(one) });
      out.push({ key: 'rename', label: t('browser.rename'), icon: <Pencil size={14} strokeWidth={1.5} />, onSelect: () => setDialog({ kind: 'rename', item: one }) });
      out.push({ key: 'info', label: t('uiFiles.info'), icon: <Info size={14} strokeWidth={1.5} />, onSelect: () => setDialog({ kind: 'info', item: one }) });
    }
    if (canSend && targets.length > 0) {
      out.push({ key: 'sendCopy', label: t('browser.sendCopy'), icon: <Copy size={14} strokeWidth={1.5} />, onSelect: () => onSend('copy') });
      out.push({ key: 'sendMove', label: t('browser.sendMove'), icon: <MoveRight size={14} strokeWidth={1.5} />, onSelect: () => onSend('move') });
    }
    if (targets.length > 1) {
      out.push({ key: 'batch', label: t('uiFiles.batchRename'), icon: <ListOrdered size={14} strokeWidth={1.5} />, onSelect: () => setDialog({ kind: 'batch', items: targets }) });
    }
    if (local) {
      out.push({ key: 'folderWith', label: t('uiFiles.folderWithSelection'), icon: <FolderInput size={14} strokeWidth={1.5} />, onSelect: () => setDialog({ kind: 'folderWith', items: targets }) });
    }
    if (one) {
      const ext = one.Name.split('.').pop()?.toLowerCase() || '';
      const cat = getFileCategory(one.Name, one.IsDir);
      out.push('separator');
      out.push({ key: 'compress', label: t('uiFiles.compress'), icon: <FileArchive size={14} strokeWidth={1.5} />, onSelect: () => compress(one) });
      if (!one.IsDir && ARCHIVE_RE.test(one.Name)) out.push({ key: 'extract', label: t('uiFiles.extract'), icon: <PackageOpen size={14} strokeWidth={1.5} />, onSelect: () => extract(one) });
      if (local && !one.IsDir) {
        out.push({ key: 'checksum', label: t('uiFiles.checksum'), icon: <Fingerprint size={14} strokeWidth={1.5} />, onSelect: () => setDialog({ kind: 'checksum', item: one }) });
      }
      if (!one.IsDir) {
        // conversions work on the local disk and in the cloud (a cloud file is downloaded, converted and uploaded next to the original)
        if (cat === 'image' && ext !== 'svg') {
          if (ext !== 'jpg' && ext !== 'jpeg') out.push({ key: 'toJpeg', label: t('uiFiles.toJpeg'), icon: <ImageIcon size={14} strokeWidth={1.5} />, onSelect: () => convertImage(one, 'jpeg') });
          if (ext !== 'png') out.push({ key: 'toPng', label: t('uiFiles.toPng'), icon: <ImageIcon size={14} strokeWidth={1.5} />, onSelect: () => convertImage(one, 'png') });
        }
        if (cat === 'video') {
          out.push({ key: 'toMp4', label: t('uiFiles.toMp4'), icon: <Film size={14} strokeWidth={1.5} />, onSelect: () => convertMedia(one, 'mp4') });
          out.push({ key: 'toWeb', label: t('uiFiles.toWeb'), icon: <Film size={14} strokeWidth={1.5} />, onSelect: () => convertMedia(one, 'web') });
        }
        if (cat === 'video' || cat === 'audio') out.push({ key: 'toMp3', label: t('uiFiles.toMp3'), icon: <Music size={14} strokeWidth={1.5} />, onSelect: () => convertMedia(one, 'mp3') });
      }
    }
    if (out.length) out.push('separator');
    out.push({ key: 'delete', label: t('browser.delete'), icon: <Trash2 size={14} strokeWidth={1.5} />, danger: true, onSelect: () => setDialog({ kind: 'delete', targets }) });
    return out;
  };

  const menuForBackground = (): MenuItem[] => [
    { key: 'newFolder', label: t('browser.newFolder'), icon: <FolderPlus size={14} strokeWidth={1.5} />, onSelect: () => setDialog({ kind: 'newFolder' }) },
    { key: 'upFiles', label: t('browser.uploadFiles'), icon: <FileUp size={14} strokeWidth={1.5} />, onSelect: () => onUpload('files') },
    { key: 'upFolder', label: t('browser.uploadFolder'), icon: <FolderUp size={14} strokeWidth={1.5} />, onSelect: () => onUpload('folder') },
    ...(local ? [{ key: 'dups', label: t('uiFiles.scanDuplicates'), icon: <Copy size={14} strokeWidth={1.5} />, onSelect: () => setDialog({ kind: 'duplicates' as const }) }] : []),
    'separator' as const,
    { key: 'refresh', label: t('browser.refresh'), icon: <RefreshCw size={14} strokeWidth={1.5} />, onSelect: reload },
  ];

  const onItemContextMenu = (e: React.MouseEvent, idx: number) => {
    e.preventDefault();
    e.stopPropagation();
    onActivate();
    const item = sorted[idx];
    let targets = selectedItems;
    if (!selected.has(selKey(item))) {
      targets = [item];
      setSelected(new Set([selKey(item)]));
      setAnchor(idx);
      setFocusIdx(idx);
    }
    setMenu({ x: e.clientX, y: e.clientY, items: menuForItems(targets) });
  };

  const onBackgroundContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    onActivate();
    setSelected(new Set());
    setMenu({ x: e.clientX, y: e.clientY, items: menuForBackground() });
  };

  // ---- drag & drop -----------------------------------------------------
  const onItemDragStart = (e: React.DragEvent, item: RcloneItem) => {
    const dragged = selected.has(selKey(item)) ? selectedItems : [item];
    const payload: DragPayload = { remote, items: dragged.map(({ Path, Name, Size, IsDir }) => ({ Path, Name, Size, IsDir })) };
    e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const acceptsDrag = (e: React.DragEvent) => e.dataTransfer.types.includes(DRAG_MIME) || e.dataTransfer.types.includes('Files');

  const onPaneDragOver = (e: React.DragEvent) => {
    if (!acceptsDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.shiftKey && e.dataTransfer.types.includes(DRAG_MIME) ? 'move' : 'copy';
    if (!dragOver) setDragOver(true);
    const folder = (e.target as HTMLElement).closest('[data-dir="1"]')?.getAttribute('data-path') ?? null;
    if (folder !== dropTarget) setDropTarget(folder);
  };

  const onPaneDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDragOver(false);
    setDropTarget(null);
  };

  const onPaneDrop = (e: React.DragEvent) => {
    if (!acceptsDrag(e)) return;
    e.preventDefault();
    const target = dropTarget ?? currentDir;
    setDragOver(false);
    setDropTarget(null);
    onActivate();
    const raw = e.dataTransfer.getData(DRAG_MIME);
    if (raw) {
      try { onDropItems(JSON.parse(raw) as DragPayload, target, e.shiftKey); } catch { /* ignore malformed drag data */ }
      return;
    }
    const paths = Array.from(e.dataTransfer.files).map((f) => backend.getPathForFile(f) || '').filter(Boolean);
    if (paths.length) onDropOsFiles(paths, target);
  };

  // ---- keyboard --------------------------------------------------------
  // ---- virtual scrolling: only the rows on screen exist in the page ---------
  const [bodyWidth, setBodyWidth] = useState(0);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBodyWidth(el.clientWidth));
    ro.observe(el);
    setBodyWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const GRID_GAP = 4;
  const GRID_PAD = 12;
  const gridCols = viewMode === 'grid' ? Math.max(1, Math.floor((bodyWidth - GRID_PAD * 2 + GRID_GAP) / (iconSize + 16 + GRID_GAP))) : 1;
  const gridRowH = iconSize + 54;
  const rowCount = viewMode === 'list' ? sorted.length : Math.ceil(sorted.length / gridCols);
  const virt = useVirtualizer({
    count: rowCount,
    getScrollElement: () => bodyRef.current,
    estimateSize: () => (viewMode === 'list' ? 30 : gridRowH),
    overscan: viewMode === 'list' ? 12 : 3,
    getItemKey: (i) => (viewMode === 'list' ? sorted[i]?.Path ?? i : `row-${i}`),
  });
  useEffect(() => { virt.measure(); }, [viewMode, iconSize, gridCols]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (bodyRef.current) bodyRef.current.scrollTop = 0; }, [remote, path]); // new folder starts at the top

  const scrollToIndex = (idx: number) => {
    if (!sorted[idx]) return;
    virt.scrollToIndex(viewMode === 'list' ? idx : Math.floor(idx / gridCols), { align: 'auto' });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (dialog || menu) return;
    const meta = e.metaKey || e.ctrlKey;
    const n = sorted.length;
    const cols = viewMode === 'grid' ? gridCols : 1;
    let next = -1;
    switch (e.key) {
      case 'ArrowDown': next = Math.min(n - 1, (focusIdx < 0 ? -cols : focusIdx) + cols); break;
      case 'ArrowUp': next = Math.max(0, (focusIdx < 0 ? cols : focusIdx) - cols); break;
      case 'ArrowLeft': if (viewMode === 'grid') next = Math.min(n - 1, focusIdx + 1); break; // RTL: left is "next"
      case 'ArrowRight': if (viewMode === 'grid') next = Math.max(0, focusIdx - 1); break;
      case 'Enter': {
        if (selectedItems.length === 1) { e.preventDefault(); openItem(selectedItems[0]); }
        return;
      }
      case 'Escape': setSelected(new Set()); return;
      case ' ':
        if (!meta && selectedItems.length > 0) { e.preventDefault(); openLook(); }
        return;
      case 'a': case 'A':
        if (meta) { e.preventDefault(); setSelected(new Set(sorted.map(selKey))); }
        return;
      case 'Delete': case 'Backspace':
        if ((e.key === 'Delete' || meta) && selectedItems.length) { e.preventDefault(); setDialog({ kind: 'delete', targets: selectedItems }); }
        return;
      default: return;
    }
    if (next < 0 || n === 0) return;
    e.preventDefault();
    selectIndex(next, { meta: false, shift: e.shiftKey });
    scrollToIndex(next);
  };

  // ---- render helpers --------------------------------------------------
  const sortArrow = (key: SortKey) =>
    sort.key === key ? (sort.order === 'asc' ? <ArrowUp size={11} className="text-sky-400" /> : <ArrowDown size={11} className="text-sky-400" />) : null;

  const cols = colsFor(bodyWidth);
  const headerCell = (key: SortKey, label: string, align = '') => (
    <button
      onClick={() => toggleSort(key)}
      className={`flex items-center gap-1 whitespace-nowrap text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-300 ${align}`}
    >
      {label}{sortArrow(key)}
    </button>
  );

  const typeLabel = (i: RcloneItem) => {
    if (i.IsDir) return t('browser.folder');
    const ext = displayExt(i.Name);
    return ext ? t('browser.fileOf', { ext }) : t('browser.file');
  };

  const remoteLabel = (r: string) => (isLocalRemote(r) ? t('browser.localDisk') : r);
  const AccountIcon = ({ info, name }: { info?: RemoteInfo; name: string }) =>
    isLocalRemote(name) || info?.isLocal ? <HardDrive size={14} strokeWidth={1.5} /> :
    info?.isUnion ? <Layers size={14} strokeWidth={1.5} /> : <Cloud size={14} strokeWidth={1.5} />;

  const selectedBytes = selectedItems.reduce((s, i) => s + (i.IsDir ? 0 : i.Size), 0);
  // free space of this pane's account: the sidebar reads it (one account at a time) and caches it; here we only show it
  const readFree = useCallback((): number | null => {
    try { const v = JSON.parse(localStorage.getItem('reclone_space_cache') || '{}')[remote]; return v && v.total > 0 ? v.free : null; } catch { return null; }
  }, [remote]);
  const [freeBytes, setFreeBytes] = useState<number | null>(readFree);
  useEffect(() => {
    setFreeBytes(readFree());
    const on = () => setFreeBytes(readFree());
    window.addEventListener('reclone-space', on);
    return () => window.removeEventListener('reclone-space', on);
  }, [readFree]);

  return (
    <div
      className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden rc-bg-main outline-none"
      onMouseDown={onActivate}
      onKeyDown={onKeyDown}
      onDragOver={onPaneDragOver}
      onDragLeave={onPaneDragLeave}
      onDrop={onPaneDrop}
      tabIndex={0}
    >
      {dragOver && !dropTarget && (
        <div className="pointer-events-none absolute inset-1 z-20 flex items-end justify-center rounded-lg border border-dashed border-sky-400/50 bg-sky-500/[0.06] pb-8 text-[13px] text-sky-200/90">
          {t('transfers.dropHint')}
        </div>
      )}
      {/* header: account switcher + up + breadcrumbs */}
      <div className={`flex h-10 shrink-0 items-center gap-2 border-b border-white/[0.08] border-t-2 px-2 ${active ? 'border-t-sky-400/60 rc-bg-bar' : 'border-t-transparent rc-bg-bar'}`}>
        <div ref={accountRef} className="relative">
          <button
            onClick={() => setAccountOpen((o) => !o)}
            title={t('browser.account')}
            className="flex max-w-[170px] items-center gap-1.5 rounded-md px-2 py-1 text-[13px] text-zinc-100 transition-colors hover:bg-white/[0.06]"
          >
            <span className="text-sky-400"><AccountIcon info={currentInfo} name={remote} /></span>
            <span className="truncate">{remoteLabel(remote)}</span>
            <ChevronDown size={13} className="shrink-0 text-zinc-500" />
          </button>
          {accountOpen && (
            <div className="absolute start-0 top-full z-50 mt-1 max-h-72 min-w-[210px] overflow-auto rounded-lg border border-white/10 bg-pop/95 p-1 backdrop-blur-xl">
              {remotes.map((r) => (
                <button
                  key={r.name}
                  onClick={() => { setAccountOpen(false); if (r.name !== remote) onRemoteChange(r.name); }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-[13px] text-zinc-200 transition-colors hover:bg-sky-500/15"
                >
                  <span className="text-zinc-400"><AccountIcon info={r} name={r.name} /></span>
                  <span className="flex-1 truncate">{remoteLabel(r.name)}</span>
                  {r.isUnion && <span className="rounded bg-white/[0.08] px-1.5 text-[10px] text-zinc-400">{t('browser.union')}</span>}
                  {r.name === remote && <Check size={13} className="text-sky-400" />}
                </button>
              ))}
            </div>
          )}
        </div>

        <div ref={crumbsRef} dir="ltr" className="flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap tabular text-[12px] [scrollbar-width:none]">
          <button
            onClick={() => onNavigate(local ? '/' : '')}
            className="rounded px-1.5 py-0.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
          >
            {local ? '/' : `${remote}:`}
          </button>
          {crumbs.map((c, i) => (
            <React.Fragment key={c.path}>
              {i > 0 || !local ? <ChevronRight size={12} className="shrink-0 text-zinc-600" /> : null}
              <button
                onClick={() => onNavigate(c.path)}
                className={`max-w-[160px] truncate rounded px-1.5 py-0.5 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 ${i === crumbs.length - 1 ? 'text-zinc-100' : 'text-zinc-400'}`}
              >
                {c.label}
              </button>
            </React.Fragment>
          ))}
        </div>

        <ViewControls
          mode={viewMode} size={iconSize}
          onMode={(mode) => onViewChange({ mode })} onSize={(n) => onViewChange({ iconSize: n })}
          labels={{ list: t('browser.viewList'), grid: t('browser.viewGrid'), size: t('browser.iconSize') }}
        />
      </div>

      {/* actions for this pane: they always act on the files selected here */}
      <div className="relative flex h-8 shrink-0 items-center gap-0.5 border-b border-white/[0.06] rc-bg-chrome px-1.5">
        <StripBtn compact={bodyWidth < 440} label={t('browser.newFolder')} icon={<FolderPlus size={14} strokeWidth={1.5} />} onClick={() => setDialog({ kind: 'newFolder' })} />
        <div ref={uploadRef} className="relative">
          <StripBtn compact={bodyWidth < 440} label={t('browser.upload')} icon={<Upload size={14} strokeWidth={1.5} />} onClick={() => setUploadOpen((o) => !o)} pressed={uploadOpen} />
          {uploadOpen && (
            <div className="absolute start-0 top-full z-40 mt-1 min-w-[170px] rounded-lg border border-white/10 bg-pop/95 p-1 shadow-xl backdrop-blur-xl">
              <button onClick={() => { setUploadOpen(false); onUpload('files'); }} className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start text-[13px] text-zinc-200 hover:bg-sky-500/15"><FileUp size={14} strokeWidth={1.5} className="text-zinc-400" />{t('browser.uploadFiles')}</button>
              <button onClick={() => { setUploadOpen(false); onUpload('folder'); }} className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start text-[13px] text-zinc-200 hover:bg-sky-500/15"><FolderUp size={14} strokeWidth={1.5} className="text-zinc-400" />{t('browser.uploadFolder')}</button>
            </div>
          )}
        </div>
        <div className="mx-1 h-4 w-px shrink-0 bg-white/[0.1]" />
        <StripBtn compact={bodyWidth < 440} label={t('browser.renameShort')} icon={<Pencil size={14} strokeWidth={1.5} />} disabled={selectedItems.length !== 1} onClick={() => selectedItems[0] && setDialog({ kind: 'rename', item: selectedItems[0] })} />
        <StripBtn compact={bodyWidth < 440} label={t('browser.shareLink')} text={t('browser.shareShort')} icon={<Link2 size={14} strokeWidth={1.5} />} disabled={selectedItems.length !== 1 || local} title={local && selectedItems.length === 1 ? t('browser.shareLocalOnly') : undefined} onClick={() => selectedItems[0] && shareLink(selectedItems[0])} />
        <StripBtn compact={bodyWidth < 440} label={t('browser.delete')} icon={<Trash2 size={14} strokeWidth={1.5} />} danger disabled={selectedItems.length === 0} onClick={() => setDialog({ kind: 'delete', targets: selectedItems })} />
      </div>

      {/* column headers (list view) */}
      {viewMode === 'list' && (
        <div className={`${cols.cls} h-7 shrink-0 border-b border-white/[0.06] rc-bg-chrome`}>
          {headerCell('name', t('browser.name'))}
          {headerCell('size', t('browser.size'))}
          {cols.type && headerCell('type', t('browser.type'))}
          {cols.date && headerCell('date', t('browser.modified'))}
        </div>
      )}

      {/* body */}
      <div className={`rc-progress h-[2px] shrink-0 ${(loading && slow) || busy ? 'opacity-100' : 'opacity-0'}`} />
      <div ref={bodyRef} className={`relative min-h-0 flex-1 overflow-auto transition-opacity duration-150 ${loading && items.length > 0 ? 'opacity-50' : 'opacity-100'}`} onContextMenu={onBackgroundContextMenu}
        onMouseDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.bg) { setSelected(new Set()); } }}>
        {loading && items.length === 0 && slow && (
          viewMode === 'list' ? (
            <div aria-hidden>
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className={`${cols.cls} h-[30px]`}>
                  <div className="flex items-center gap-2"><div className="rc-shimmer h-4 w-4 rounded" /><div className="rc-shimmer h-3 rounded" style={{ width: `${30 + ((i * 37) % 45)}%` }} /></div>
                  <div className="rc-shimmer h-3 w-12 rounded" />{cols.type && <div className="rc-shimmer h-3 w-14 rounded" />}{cols.date && <div className="rc-shimmer h-3 w-24 rounded" />}
                </div>
              ))}
            </div>
          ) : (
            <div aria-hidden className="grid gap-1 p-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${iconSize + 16}px, 1fr))` }}>
              {Array.from({ length: 14 }).map((_, i) => (
                <div key={i} className="flex flex-col items-center gap-2 p-2">
                  <div className="rc-shimmer w-full rounded-md" style={{ height: iconSize }} /><div className="rc-shimmer h-3 w-3/4 rounded" />
                </div>
              ))}
            </div>
          )
        )}
        {error && !loading && (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-[13px] text-zinc-400">
            <AlertTriangle size={22} strokeWidth={1.5} className="text-zinc-500" />
            <div>{t('browser.loadFailed')}</div>
            <div dir="auto" className="max-w-md break-words text-xs text-zinc-500">{error}</div>
            <button onClick={reload} className="rounded-md bg-white/[0.06] px-3 py-1.5 text-zinc-200 hover:bg-white/10">{t('browser.retry')}</button>
          </div>
        )}
        {!error && !loading && sorted.length === 0 && (
          <div data-bg="1" className="flex h-full items-center justify-center text-[13px] text-zinc-600">{t('browser.empty')}</div>
        )}

        {!error && sorted.length > 0 && (
          <div data-bg="1" style={{ height: virt.getTotalSize() + (viewMode === 'grid' ? GRID_PAD * 2 : 0), position: 'relative', width: '100%' }}>
            {virt.getVirtualItems().map((v) => {
              if (viewMode === 'list') {
                const idx = v.index;
                const item = sorted[idx];
                if (!item) return null;
                const sel = selected.has(selKey(item));
                return (
                  <div
                    key={v.key}
                    data-path={item.Path}
                    data-dir={item.IsDir ? '1' : undefined}
                    draggable
                    style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: v.size, transform: `translateY(${v.start}px)` }}
                    onDragStart={(e) => onItemDragStart(e, item)}
                    onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
                    onClick={(e) => { e.stopPropagation(); selectIndex(idx, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey }); }}
                    onDoubleClick={() => openItem(item)}
                    onContextMenu={(e) => onItemContextMenu(e, idx)}
                    className={`${cols.cls} cursor-default text-[13px] ${
                      dropTarget === item.Path ? 'bg-sky-500/25 text-white ring-1 ring-inset ring-sky-400/50' : sel ? 'bg-sky-500/15 text-white' : `text-zinc-300 hover:bg-white/[0.05] ${idx % 2 ? 'bg-white/[0.015]' : ''}`
                    } ${focusIdx === idx && active ? 'shadow-[inset_0_0_0_1px_rgba(56,189,248,0.35)]' : ''}`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <FileIcon name={item.Name} isDir={item.IsDir} size={16} />
                      <span dir="auto" className="truncate" title={item.Name}>{item.Name}</span>
                    </div>
                    <div dir="ltr" className="whitespace-nowrap text-end tabular text-[12px] text-zinc-400">{item.IsDir ? '--' : formatBytes(item.Size, 1)}</div>
                    {cols.type && <div className="truncate whitespace-nowrap text-[12px] text-zinc-500">{typeLabel(item)}</div>}
                    {cols.date && <div dir="ltr" className="whitespace-nowrap text-end tabular text-[12px] text-zinc-500">{formatDateTime(item.ModTime)}</div>}
                  </div>
                );
              }
              // grid: one virtual row holds `gridCols` tiles
              const first = v.index * gridCols;
              return (
                <div
                  key={v.key}
                  data-bg="1"
                  style={{
                    position: 'absolute', top: 0, left: 0, width: '100%', height: v.size, transform: `translateY(${v.start + GRID_PAD}px)`,
                    display: 'grid', gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`, gap: GRID_GAP, padding: `0 ${GRID_PAD}px`, alignContent: 'start',
                  }}
                >
                  {sorted.slice(first, first + gridCols).map((item, k) => {
                    const idx = first + k;
                    return (
                      <GridTile
                        key={selKey(item)}
                        item={item}
                        remote={remote}
                        iconSize={iconSize}
                        selected={selected.has(selKey(item))}
                        dropHover={dropTarget === item.Path}
                        onDragStart={(e) => onItemDragStart(e, item)}
                        onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
                        onClick={(e) => { e.stopPropagation(); selectIndex(idx, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey }); }}
                        onDoubleClick={() => openItem(item)}
                        onContextMenu={(e) => onItemContextMenu(e, idx)}
                      />
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* footer */}
      <div className="flex h-7 shrink-0 items-center gap-3 border-t border-white/[0.08] rc-bg-chrome px-3 text-[11px] text-zinc-500">
        {revalidating && !busy && <span title="refreshing" className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-500" />}
        {busy && <span className="flex items-center gap-1.5 text-sky-300"><span className="h-2 w-2 animate-pulse rounded-full bg-sky-400" />{busy}</span>}
        <span>{t('browser.items', { count: sorted.length })}</span>
        {selected.size > 0 && (
          <>
            <span className="text-zinc-700">|</span>
            <span className="text-sky-300/80">{t('browser.selected', { count: selected.size })}</span>
            {selectedBytes > 0 && <span dir="ltr" className="tabular">{formatBytes(selectedBytes, 1)}</span>}
          </>
        )}
        {freeBytes !== null && (
          // the size is isolated as LTR so "57.2 GB" keeps its order inside the Hebrew sentence
          <span className="ms-auto whitespace-nowrap">{t('uiSidebar.free', { size: '\u0001' }).split('\u0001').flatMap((part, i) => (i ? [<bdi key={i} dir="ltr" className="tabular">{formatBytes(freeBytes, 1)}</bdi>, part] : [part]))}</span>
        )}
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}

      {dialog?.kind === 'rename' && (
        <PromptDialog
          title={t('browser.renameTitle')}
          initial={dialog.item.Name}
          selectBase={!dialog.item.IsDir}
          confirmLabel={t('browser.confirm')}
          cancelLabel={t('browser.cancel')}
          onSubmit={(v) => doRename(dialog.item, v)}
          onClose={() => setDialog(null)}
        />
      )}
      {lookAt && lookIndex >= 0 && (
        <QuickLook
          remote={remote} items={lookFiles} index={lookIndex} local={local}
          onIndex={lookGo} onClose={() => setLookAt(null)} onOpen={openItem}
          origin={(it) => {
            const el = Array.from(bodyRef.current?.querySelectorAll<HTMLElement>('[data-path]') ?? []).find((x) => x.dataset.path === it.Path);
            return el ? (el.querySelector('img, svg') ?? el).getBoundingClientRect() : null;
          }}
        />
      )}
      {dialog?.kind === 'info' && <InfoModal remote={remote} item={dialog.item} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'checksum' && <ChecksumModal remote={remote} item={dialog.item} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'batch' && <BatchRenameModal items={dialog.items} existingNames={new Set(items.map((i) => i.Name))} onApply={applyBatchRename} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'duplicates' && <DuplicatesModal remote={remote} dir={currentDir} onDelete={deleteMany} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'folderWith' && (
        <PromptDialog
          title={t('uiFiles.folderWithSelection')}
          placeholder={t('uiFiles.newFolderName')}
          confirmLabel={t('browser.create')}
          cancelLabel={t('browser.cancel')}
          onSubmit={(v) => moveIntoNewFolder(dialog.items, v)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'newFolder' && (
        <PromptDialog
          title={t('browser.newFolderTitle')}
          placeholder={t('browser.namePlaceholder')}
          confirmLabel={t('browser.create')}
          cancelLabel={t('browser.cancel')}
          onSubmit={doCreateFolder}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          danger
          title={t('browser.deleteTitle')}
          message={dialog.targets.length === 1
            ? t('browser.deleteOne', { name: dialog.targets[0].Name })
            : t('browser.deleteMany', { count: dialog.targets.length })}
          confirmLabel={t('browser.delete')}
          cancelLabel={t('browser.cancel')}
          onConfirm={() => doDelete(dialog.targets)}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
});
FileBrowserInner.displayName = 'FileBrowser';
/** memo: a pane re-renders only when its own props change, not on every change elsewhere in the app */
export const FileBrowser = memo(FileBrowserInner);
export default FileBrowser;
