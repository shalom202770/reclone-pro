import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MainLayout } from './ui/layout/MainLayout';
import { Sidebar } from './ui/layout/Sidebar';
import { UnifiedToolbar } from './ui/components/UnifiedToolbar';
import { PaneBridge } from './ui/components/PaneBridge';
import { FileBrowser, FileBrowserHandle, SelectionInfo, ViewMode, DragPayload } from './ui/components/FileBrowser';
import { useTranslation } from './i18n/context';
import { Toast } from './ui/components/Dialogs';
import { PaneTabs, type TabInfo } from './ui/components/PaneTabs';
import { RcloneSetup } from './ui/components/RcloneSetup';
import { TransferBar } from './ui/components/TransferBar';
import { GlassSettings } from './ui/components/GlassSettings';
import { UnionWizard } from './ui/components/UnionWizard';
import { LogsDrawer } from './ui/components/LogsDrawer';
import { CompareModal, CompareSide } from './ui/components/CompareModal';
import { SearchModal } from './ui/components/SearchModal';
import { SyncModal, SyncSide } from './ui/components/SyncModal';
import { RulesModal } from './ui/components/RulesModal';
import { FfmpegSetup } from './ui/components/FfmpegSetup';
import { startRuleScheduler } from './ui/lib/rules';
import { applyGlass, loadFastEngine, loadGlass } from './ui/lib/appSettings';
import { clearLocal as clearLocalDirCache, getCached, putCached } from './ui/lib/dirCache';
import { initTransferListener, startTransfers, useFinishedCount } from './ui/lib/transferStore';
import { dirname, isLocalRemote, joinPath } from './ui/lib/paths';
import type { LogEntry, RcloneItem, RemoteInfo } from './types';

interface Loc { remote: string; path: string }
/** A pane remembers where it has been, so Back/Forward work per pane. */
interface PaneState { loc: Loc; history: Loc[]; index: number; search: string }

const LAST_PANES_KEY = 'reclone_last_panes';

const newPane = (start?: Loc): PaneState => {
  // an empty path on a local pane means "home folder" (resolved by the main process)
  const loc = start ?? { remote: 'Local Mac', path: '' };
  return { loc, history: [loc], index: 0, search: '' };
};

/** Where each pane was when the app was closed, so the next start opens right there (and the saved listing shows at once). */
const loadLastPanes = (): [Loc, Loc] | null => {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_PANES_KEY) || 'null');
    const ok = (l: any): l is Loc => l && typeof l.remote === 'string' && typeof l.path === 'string';
    return Array.isArray(v) && ok(v[0]) && ok(v[1]) ? [v[0], v[1]] : null;
  } catch { return null; }
};

interface Tab { id: number; state: PaneState }
const TABS_KEY = 'reclone_tabs_v1';
/** Saved tabs: only the locations, the active one per pane. */
const loadTabs = (): { locs: [Loc[], Loc[]]; act: [number, number] } | null => {
  try {
    const v = JSON.parse(localStorage.getItem(TABS_KEY) || 'null');
    const ok = (l: any): l is Loc => l && typeof l.remote === 'string' && typeof l.path === 'string';
    const good = (a: any): a is Loc[] => Array.isArray(a) && a.length > 0 && a.length <= 20 && a.every(ok);
    if (v && good(v.locs?.[0]) && good(v.locs?.[1])) {
      const clamp = (n: any, len: number) => (Number.isInteger(n) && n >= 0 && n < len ? n : 0);
      return { locs: [v.locs[0], v.locs[1]], act: [clamp(v.act?.[0], v.locs[0].length), clamp(v.act?.[1], v.locs[1].length)] };
    }
  } catch { /* ignore */ }
  return null;
};

const readStored = <T,>(key: string, fallback: T, parse: (v: string) => T | null): T => {
  try {
    const v = localStorage.getItem(key);
    const parsed = v === null ? null : parse(v);
    return parsed === null ? fallback : parsed;
  } catch { return fallback; }
};

interface PaneView { mode: ViewMode; iconSize: number }
const VIEWS_KEY = 'reclone_pane_views';
const clampIcon = (n: number) => Math.min(160, Math.max(64, Number.isFinite(n) ? n : 96));
const loadViews = (): [PaneView, PaneView] => {
  try {
    const v = JSON.parse(localStorage.getItem(VIEWS_KEY) || 'null');
    const ok = (x: any): x is PaneView => x && (x.mode === 'list' || x.mode === 'grid') && typeof x.iconSize === 'number';
    if (Array.isArray(v) && ok(v[0]) && ok(v[1])) return [{ ...v[0], iconSize: clampIcon(v[0].iconSize) }, { ...v[1], iconSize: clampIcon(v[1].iconSize) }];
    // older versions had one view for both panes
    const mode = localStorage.getItem('reclone_view_mode') === 'grid' ? 'grid' : 'list';
    const size = clampIcon(Number(localStorage.getItem('reclone_icon_size')));
    return [{ mode, iconSize: size }, { mode, iconSize: size }];
  } catch { return [{ mode: 'list', iconSize: 96 }, { mode: 'list', iconSize: 96 }]; }
};

const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
const stripSlash = (p: string) => (p.length > 1 ? p.replace(/[\\/]+$/, '') : p);

const App = () => {
  const { t } = useTranslation();
  const finishedCount = useFinishedCount();
  useEffect(() => initTransferListener(), []);
  useEffect(() => startRuleScheduler(), []);
  const nextTabId = useRef(1);
  const savedTabs = useRef(loadTabs());
  const [panes, setPanes] = useState<[PaneState, PaneState]>(() => {
    const st = savedTabs.current;
    if (st) return [newPane(st.locs[0][st.act[0]]), newPane(st.locs[1][st.act[1]])];
    const last = loadLastPanes(); return [newPane(last?.[0]), newPane(last?.[1])];
  });
  // Tabs of each pane. The entry of the ACTIVE tab is only a placeholder: its live state is panes[i].
  const [tabState, setTabState] = useState<{ tabs: [Tab[], Tab[]]; act: [number, number] }>(() => {
    const st = savedTabs.current;
    const mk = (locs: Loc[]) => locs.map((l) => ({ id: nextTabId.current++, state: newPane(l) }));
    if (st) return { tabs: [mk(st.locs[0]), mk(st.locs[1])], act: st.act };
    return { tabs: [mk([panes[0].loc]), mk([panes[1].loc])], act: [0, 0] };
  });
  const [active, setActive] = useState<0 | 1>(0);
  const [remotes, setRemotes] = useState<RemoteInfo[]>([]);
  const [selection, setSelection] = useState<[SelectionInfo, SelectionInfo]>([{ count: 0, shareable: false, local: true }, { count: 0, shareable: false, local: true }]);
  // each pane has its own view (list or grid) and its own icon size
  const [views, setViews] = useState<[PaneView, PaneView]>(loadViews);
  const [showHidden, setShowHidden] = useState<boolean>(() => readStored('reclone_show_hidden', false, (v) => v === '1'));
  const [dual, setDual] = useState<boolean>(() => readStored('reclone_dual_pane', true, (v) => v !== '0'));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'appearance' | 'accounts'>('appearance');
  const [unionOpen, setUnionOpen] = useState(false);
  const [rcloneSetup, setRcloneSetup] = useState<null | 'missing' | 'reinstall'>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [syncSides, setSyncSides] = useState<[SyncSide, SyncSide] | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [ffmpegAsk, setFfmpegAsk] = useState(false);
  useEffect(() => { const on = () => setFfmpegAsk(true); window.addEventListener('reclone:need-ffmpeg', on); return () => window.removeEventListener('reclone:need-ffmpeg', on); }, []);
  const paneSides = (): [SyncSide, SyncSide] => [0, 1].map((i) => ({ remote: panes[i].loc.remote, dir: paneRefs[i].current?.getDir() ?? panes[i].loc.path })) as [SyncSide, SyncSide];
  const [compare, setCompare] = useState<{ a: CompareSide; b: CompareSide } | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: 'ok' | 'error'; id: number } | null>(null);
  const paneRefs = [useRef<FileBrowserHandle>(null), useRef<FileBrowserHandle>(null)];

  const loadRemotes = useCallback(() => { window.electronAPI?.listRemotes().then((r) => setRemotes(r || [])).catch(() => {}); }, []);
  useEffect(() => { loadRemotes(); }, [loadRemotes]);
  useEffect(() => { window.electronAPI?.getSettings().then((s) => { if (!s.rcloneDetected) setRcloneSetup('missing'); }).catch(() => {}); }, []);
  useEffect(() => { applyGlass(loadGlass(), false); }, []);
  useEffect(() => { window.electronAPI?.setFastEngine(loadFastEngine()).catch(() => {}); }, []);
  // coming back to the app after the user worked in Finder or another program: what we remembered may be out of date
  useEffect(() => {
    window.addEventListener('focus', clearLocalDirCache);
    return () => window.removeEventListener('focus', clearLocalDirCache);
  }, []);
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;
    // lines written before the screen was ready (e.g. engine start-up), then the live ones without duplicates
    api.getLogBacklog().then((old) => setLogs((cur) => {
      const have = new Set(cur.map((l) => l.id));
      return [...old.filter((l) => !have.has(l.id)), ...cur].slice(-500);
    })).catch(() => {});
    return api.onLog((entry) => setLogs((prev) => (prev.some((l) => l.id === entry.id) ? prev : [...prev.slice(-499), entry])));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); setSettingsTab('appearance'); setSettingsOpen(true); }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { try { localStorage.setItem(VIEWS_KEY, JSON.stringify(views)); } catch { /* ignore */ } }, [views]);
  useEffect(() => { try { localStorage.setItem('reclone_show_hidden', showHidden ? '1' : '0'); } catch {} }, [showHidden]);
  useEffect(() => { try { localStorage.setItem('reclone_dual_pane', dual ? '1' : '0'); } catch {} }, [dual]);

  // if the second pane is hidden, the first one is the one the toolbar acts on
  const current: 0 | 1 = dual ? active : 0;
  const cur = panes[current];

  useEffect(() => {
    try { localStorage.setItem(LAST_PANES_KEY, JSON.stringify([panes[0].loc, panes[1].loc])); } catch { /* ignore */ }
  }, [panes[0].loc, panes[1].loc]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try {
      const locs = ([0, 1] as const).map((i) => tabState.tabs[i].map((tb, k) => (k === tabState.act[i] ? panes[i].loc : tb.state.loc)));
      localStorage.setItem(TABS_KEY, JSON.stringify({ locs, act: tabState.act }));
    } catch { /* ignore */ }
  }, [tabState, panes[0].loc, panes[1].loc]); // eslint-disable-line react-hooks/exhaustive-deps

  const go = useCallback((i: 0 | 1, loc: Loc) => {
    setPanes((prev) => {
      const next: [PaneState, PaneState] = [prev[0], prev[1]];
      const p = prev[i];
      const history = [...p.history.slice(0, p.index + 1), loc].slice(-50);
      next[i] = { loc, history, index: history.length - 1, search: '' };
      return next;
    });
  }, []);

  // an account that no longer exists (deleted since last time): go back to the local disk
  useEffect(() => {
    if (remotes.length === 0) return;
    ([0, 1] as const).forEach((i) => {
      const r = panes[i].loc.remote;
      if (!isLocalRemote(r) && !remotes.some((x) => x.name === r)) go(i, { remote: 'Local Mac', path: '' });
    });
  }, [remotes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Warm the cache: shortly after start, read the top folder of every cloud account (one at a time, in the background),
  // so clicking an account shows its files at once.
  const prefetched = useRef(new Set<string>());
  useEffect(() => {
    const api = window.electronAPI;
    const cloud = remotes.filter((r) => !(r.isLocal || isLocalRemote(r.name)) && !prefetched.current.has(r.name));
    if (!api || cloud.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      for (const r of cloud) {
        if (cancelled) return;
        prefetched.current.add(r.name);
        const hit = getCached(r.name, '', showHidden);
        if (hit && hit.age < 60_000) continue;
        try { putCached(r.name, '', showHidden, (await api.listItems(r.name, '', showHidden)) || []); } catch { /* the account may be offline */ }
      }
    }, 3000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [remotes]); // eslint-disable-line react-hooks/exhaustive-deps

  const step = useCallback((i: 0 | 1, delta: -1 | 1) => {
    setPanes((prev) => {
      const p = prev[i];
      const index = p.index + delta;
      if (index < 0 || index >= p.history.length) return prev;
      const next: [PaneState, PaneState] = [prev[0], prev[1]];
      next[i] = { ...p, loc: p.history[index], index, search: '' };
      return next;
    });
  }, []);

  const setSearch = useCallback((i: 0 | 1, search: string) => {
    setPanes((prev) => {
      const next: [PaneState, PaneState] = [prev[0], prev[1]];
      next[i] = { ...prev[i], search };
      return next;
    });
  }, []);

  const showToast = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => setToast({ message, kind, id: Date.now() }), []);

  type Entry = { Path: string; Name: string; Size: number; IsDir: boolean };

  /** Queue copy/move of items into dstDir of dstRemote, skipping impossible ones (same folder, folder into itself). */
  const enqueue = useCallback((srcRemote: string, items: Entry[], dstRemote: string, dstDir: string, op: 'copy' | 'move') => {
    const sameRemote = srcRemote === dstRemote;
    const dstLocal = isLocalRemote(dstRemote);
    const dst = stripSlash(dstDir);
    const requests = [];
    let blocked: string | null = null;
    for (const it of items) {
      if (sameRemote && stripSlash(dirname(it.Path)) === dst) { blocked = t('browser.sameFolder'); continue; }
      if (sameRemote && it.IsDir && (dst === it.Path || dst.startsWith(stripSlash(it.Path) + '/') || dst.startsWith(stripSlash(it.Path) + '\\'))) { blocked = t('browser.intoItself'); continue; }
      requests.push({ name: it.Name, srcRemote, srcPath: it.Path, dstRemote, dstPath: joinPath(dstDir, it.Name, dstLocal), size: it.Size, isDir: it.IsDir, op });
    }
    if (requests.length) {
      startTransfers(requests);
      showToast(t('browser.filesAdded', { count: requests.length }));
    } else if (blocked) {
      showToast(blocked, 'error');
    }
  }, [showToast, t]);

  /** Send what is selected in pane `src` to the other pane. */
  const transferFrom = (src: 0 | 1, op: 'copy' | 'move') => {
    if (!dual) { showToast(t('browser.needTwoPanes'), 'error'); return; }
    const dst: 0 | 1 = src === 0 ? 1 : 0;
    const items = paneRefs[src].current?.getSelected() ?? [];
    const dstDir = paneRefs[dst].current?.getDir() ?? panes[dst].loc.path;
    if (items.length) enqueue(panes[src].loc.remote, items, panes[dst].loc.remote, dstDir, op);
  };

  const openCompare = () => {
    if (!dual) { showToast(t('uiTools.compareNeedsTwo'), 'error'); return; }
    const side = (i: 0 | 1): CompareSide => ({
      remote: panes[i].loc.remote,
      dir: paneRefs[i].current?.getDir() ?? panes[i].loc.path,
      items: paneRefs[i].current?.getItems() ?? [],
    });
    setCompare({ a: side(0), b: side(1) });
  };

  const compareCopy = (from: 'a' | 'b', items: RcloneItem[]) => {
    if (!compare) return;
    const [src, dst] = from === 'a' ? [compare.a, compare.b] : [compare.b, compare.a];
    enqueue(src.remote, items, dst.remote, dst.dir, 'copy');
  };

  const uploadToPane = async (i: 0 | 1, kind: 'files' | 'folder') => {
    const api = window.electronAPI;
    if (!api) return;
    const picked = kind === 'files' ? await api.pickFilesForUpload() : await api.pickFolderForUpload();
    const list = Array.isArray(picked) ? picked : picked ? [picked] : [];
    if (!list.length) return;
    const remote = panes[i].loc.remote;
    const dstDir = paneRefs[i].current?.getDir() ?? panes[i].loc.path;
    startTransfers(list.map((f) => ({
      name: f.name, srcRemote: 'Local Mac', srcPath: f.path, dstRemote: remote,
      dstPath: joinPath(dstDir, f.name, isLocalRemote(remote)), size: f.size, isDir: f.isDir, op: 'copy' as const,
    })));
    showToast(t('browser.filesAdded', { count: list.length }));
  };

  // Handlers given to the panes never change identity (they read the latest state through refs),
  // so React.memo can skip re-rendering a pane when only the toolbar or the other pane changed.
  const latest = useRef({ panes, enqueue, showToast, t, transferFrom, uploadToPane, dual, active });
  latest.current = { panes, enqueue, showToast, t, transferFrom, uploadToPane, dual, active };
  const tabsRef = useRef(tabState);
  tabsRef.current = tabState;
  /** Change the tabs of one pane. `fn` gets the tabs (active one already holding the live state) and returns the new list, active index and which state to show. */
  const editTabs = useCallback((i: 0 | 1, fn: (tabs: Tab[], act: number) => { tabs: Tab[]; act: number }) => {
    const ts = tabsRef.current;
    const live = latest.current.panes[i];
    const saved = ts.tabs[i].map((tb, k) => (k === ts.act[i] ? { ...tb, state: live } : tb));
    const r = fn(saved, ts.act[i]);
    const nextTabs: [Tab[], Tab[]] = [ts.tabs[0], ts.tabs[1]]; nextTabs[i] = r.tabs;
    const nextAct: [number, number] = [ts.act[0], ts.act[1]]; nextAct[i] = r.act;
    tabsRef.current = { tabs: nextTabs, act: nextAct };
    setTabState(tabsRef.current);
    const show = r.tabs[r.act].state;
    if (show !== live) setPanes((prev) => { const n: [PaneState, PaneState] = [prev[0], prev[1]]; n[i] = show; return n; });
  }, []);
  const addTab = useCallback((i: 0 | 1, loc?: Loc) => editTabs(i, (tabs) => {
    const fresh = { id: nextTabId.current++, state: newPane(loc ?? latest.current.panes[i].loc) };
    return { tabs: [...tabs, fresh], act: tabs.length };
  }), [editTabs]);
  const selectTab = useCallback((i: 0 | 1, idx: number) => editTabs(i, (tabs, act) => (idx === act || !tabs[idx] ? { tabs, act } : { tabs, act: idx })), [editTabs]);
  const closeTab = useCallback((i: 0 | 1, idx: number) => editTabs(i, (tabs, act) => {
    if (tabs.length <= 1 || !tabs[idx]) return { tabs, act };
    const rest = tabs.filter((_, k) => k !== idx);
    const nextAct = idx === act ? Math.min(idx, rest.length - 1) : idx < act ? act - 1 : act;
    return { tabs: rest, act: nextAct };
  }), [editTabs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      const i = (latest.current.dual ? latest.current.active : 0) as 0 | 1;
      const k = e.key.toLowerCase();
      if (k === 't') { e.preventDefault(); addTab(i); }
      else if (k === 'w' && tabsRef.current.tabs[i].length > 1) { e.preventDefault(); closeTab(i, tabsRef.current.act[i]); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addTab, closeTab]);

  const paneHandlers = useMemo(() => ([0, 1] as const).map((i) => ({
    onOpenInTab: (path: string) => addTab(i, { remote: latest.current.panes[i].loc.remote, path }),
    onActivate: () => setActive(i),
    onViewChange: (patch: { mode?: ViewMode; iconSize?: number }) => setViews((prev) => {
      const next: [PaneView, PaneView] = [prev[0], prev[1]];
      next[i] = { mode: patch.mode ?? prev[i].mode, iconSize: patch.iconSize !== undefined ? clampIcon(patch.iconSize) : prev[i].iconSize };
      return next;
    }),
    onUpload: (kind: 'files' | 'folder') => { void latest.current.uploadToPane(i, kind); },
    onSend: (op: 'copy' | 'move') => latest.current.transferFrom(i, op),
    onNavigate: (path: string) => go(i, { remote: latest.current.panes[i].loc.remote, path }),
    onRemoteChange: (remote: string) => go(i, { remote, path: '' }),
    onDropItems: (payload: DragPayload, dstDir: string, move: boolean) =>
      latest.current.enqueue(payload.remote, payload.items, latest.current.panes[i].loc.remote, dstDir, move ? 'move' : 'copy'),
    onDropOsFiles: (paths: string[], dstDir: string) => {
      const remote = latest.current.panes[i].loc.remote;
      startTransfers(paths.map((p) => ({
        name: baseName(p), srcRemote: 'Local Mac', srcPath: p, dstRemote: remote,
        dstPath: joinPath(dstDir, baseName(p), isLocalRemote(remote)), op: 'copy' as const,
      })));
      latest.current.showToast(latest.current.t('browser.filesAdded', { count: paths.length }));
    },
  })), [go, addTab]);

  const onSelection0 = useCallback((s: SelectionInfo) => setSelection((p) => [s, p[1]]), []);
  const onSelection1 = useCallback((s: SelectionInfo) => setSelection((p) => [p[0], s]), []);

  const canUp = cur.loc.path !== '' && cur.loc.path !== '/' && dirname(cur.loc.path) !== cur.loc.path;
  const sel = selection[current];

  const renderPane = (i: 0 | 1) => (
    <FileBrowser
      key={i}
      ref={paneRefs[i]}
      remote={panes[i].loc.remote}
      path={panes[i].loc.path}
      remotes={remotes}
      active={current === i}
      viewMode={views[i].mode}
      iconSize={views[i].iconSize}
      canSend={dual}
      onOpenInTab={paneHandlers[i].onOpenInTab}
      onViewChange={paneHandlers[i].onViewChange}
      onUpload={paneHandlers[i].onUpload}
      onSend={paneHandlers[i].onSend}
      showHidden={showHidden}
      filter={panes[i].search}
      onActivate={paneHandlers[i].onActivate}
      onNavigate={paneHandlers[i].onNavigate}
      onRemoteChange={paneHandlers[i].onRemoteChange}
      onToast={showToast}
      onSelectionChange={i === 0 ? onSelection0 : onSelection1}
      refreshToken={finishedCount}
      onDropItems={paneHandlers[i].onDropItems}
      onDropOsFiles={paneHandlers[i].onDropOsFiles}
    />
  );

  const tabLabel = (loc: Loc) => (loc.path === '' || loc.path === '/' ? (isLocalRemote(loc.remote) ? t('uiSidebar.local') : loc.remote) : baseName(loc.path));
  const tabInfos = (i: 0 | 1): TabInfo[] => tabState.tabs[i].map((tb, k) => {
    const loc = k === tabState.act[i] ? panes[i].loc : tb.state.loc;
    return { id: tb.id, label: tabLabel(loc), title: isLocalRemote(loc.remote) ? loc.path : `${loc.remote}:${loc.path}`, active: k === tabState.act[i] };
  });
  const withTabs = (i: 0 | 1) => (
    <div className="flex min-w-0 flex-1 flex-col">
      <PaneTabs tabs={tabInfos(i)} onSelect={(k) => selectTab(i, k)} onClose={(k) => closeTab(i, k)} onAdd={() => addTab(i)} />
      <div className="flex min-h-0 flex-1">{renderPane(i)}</div>
    </div>
  );

  return (
    <>
      <MainLayout
        sidebar={<Sidebar remotes={remotes} activeRemote={cur.loc.remote} activePath={cur.loc.path} refreshToken={finishedCount} onSelect={(remote, path) => go(current, { remote, path })} onOpenSettings={() => { setSettingsTab('appearance'); setSettingsOpen(true); }} onOpenUnion={() => setUnionOpen(true)} onToggleLogs={() => setLogsOpen((v) => !v)} logsOpen={logsOpen} onOpenRules={() => setRulesOpen(true)} />}
        bottom={<>
          {logsOpen && <LogsDrawer logs={logs} onClose={() => setLogsOpen(false)} onClear={() => setLogs([])} />}
          <TransferBar />
        </>}
        toolbar={
          <UnifiedToolbar
            canBack={cur.index > 0} canForward={cur.index < cur.history.length - 1} canUp={canUp}
            onBack={() => step(current, -1)} onForward={() => step(current, 1)}
            onUp={() => paneRefs[current].current?.goUp()} onHome={() => go(current, { remote: cur.loc.remote, path: '' })}
            search={cur.search} onSearch={(q) => setSearch(current, q)}
            showHidden={showHidden} onToggleHidden={() => setShowHidden((v) => !v)}
            onRefresh={() => paneRefs[current].current?.refresh()}
            dual={dual} onSetDual={setDual}
            onGlobalSearch={() => setSearchOpen(true)}
          />
        }
      >
        {withTabs(0)}
        {/* the second pane stays mounted (hidden) so its folder and selection survive toggling */}
        <div className={dual ? 'flex' : 'hidden'}>
          <PaneBridge
            selected={[selection[0].count, selection[1].count]}
            onSend={transferFrom} onCompare={openCompare}
            onSync={() => setSyncSides(paneSides())}
          />
        </div>
        <div className={`min-w-0 flex-1 ${dual ? 'flex' : 'hidden'}`}>{withTabs(1)}</div>
      </MainLayout>
      {settingsOpen && <GlassSettings initialTab={settingsTab} remotes={remotes} onClose={() => setSettingsOpen(false)} onRemotesChanged={loadRemotes} onToast={showToast} onOpenUnion={() => setUnionOpen(true)} onRcloneDownload={() => setRcloneSetup('reinstall')} />}
      {rcloneSetup && <RcloneSetup reinstall={rcloneSetup === 'reinstall'} onClose={() => setRcloneSetup(null)} onDone={() => { setRcloneSetup(null); loadRemotes(); setToast({ message: t('rcloneSetup.stage_done'), kind: 'ok', id: Date.now() }); }} />}
      {unionOpen && <UnionWizard remotes={remotes} onClose={() => setUnionOpen(false)} onToast={showToast} onOpenAccounts={() => { setSettingsTab('accounts'); setSettingsOpen(true); }} onCreated={(name) => { loadRemotes(); go(current, { remote: name, path: '' }); }} />}
      {searchOpen && <SearchModal remote={cur.loc.remote} path={cur.loc.path} isLocal={isLocalRemote(cur.loc.remote)} onShow={(folder) => go(current, { remote: cur.loc.remote, path: folder })} onClose={() => setSearchOpen(false)} />}
      {ffmpegAsk && <FfmpegSetup onClose={() => setFfmpegAsk(false)} onDone={(v) => { setFfmpegAsk(false); showToast(t('ffmpegSetup.readyRetry', { version: v })); }} />}
      {rulesOpen && <RulesModal remotes={remotes} panes={paneSides()} onClose={() => setRulesOpen(false)} onToast={showToast} />}
      {syncSides && <SyncModal sides={syncSides} onClose={() => setSyncSides(null)} onToast={showToast} />}
      {compare && <CompareModal a={compare.a} b={compare.b} onCopy={compareCopy} onClose={() => setCompare(null)} />}
      {toast && <Toast key={toast.id} message={toast.message} kind={toast.kind} onDone={() => setToast(null)} />}
    </>
  );
};
export default App;
