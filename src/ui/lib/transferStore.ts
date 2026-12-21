import { useSyncExternalStore } from 'react';
import type { SyncFilters, SyncMode, TransferOperation, TransferTask } from '../../types';
import { loadNotifyDone, loadPerfSettings, playDoneChime } from './appSettings';
import { backend } from './backend';

/**
 * Transfers live OUTSIDE React state on purpose. Progress arrives ~10 times a second; if it were App state, every tick
 * would re-render the whole app, including both file lists. Now only the components that read the store re-render,
 * and updates are grouped into one per animation frame.
 */
export interface TransferRequest {
  name: string;
  srcRemote: string;
  srcPath: string;
  dstRemote: string;
  dstPath: string;
  size?: number;
  /** undefined = let the main process look at the source (used for files dropped from the OS) */
  isDir?: boolean;
  op: 'copy' | 'move';
}

/** Finished / failed / cancelled transfers are kept between launches, so the history survives a restart. */
const HISTORY_KEY = 'reclone_transfer_history';
const HISTORY_MAX = 200;
const isEnded = (t: TransferTask) => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled';
const loadHistory = (): TransferTask[] => {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(list) ? list.filter((t: TransferTask) => t && t.id && isEnded(t)) : [];
  } catch { return []; }
};
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let lastSaved = '';
/** Saved a moment after a change, and only when the ended set actually changed (progress ticks do not write). */
const saveHistorySoon = () => {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    const ended = tasks.filter(isEnded).slice(-HISTORY_MAX).map(({ subFiles: _sub, ...rest }) => rest);
    const json = JSON.stringify(ended);
    if (json === lastSaved) return;
    lastSaved = json;
    try { localStorage.setItem(HISTORY_KEY, json); } catch { /* storage full: history is a nice-to-have */ }
  }, 800);
};

let tasks: TransferTask[] = loadHistory();
let finished = 0;
const listeners = new Set<() => void>();
const doneIds = new Set<string>();
let frame = 0;

let doneSinceIdle = 0;
let failedSinceIdle = 0;
/** When the whole queue goes quiet: one chime, and a system notification if the window is in the background. */
const maybeAnnounce = () => {
  if (tasks.some((t) => t.status === 'running' || t.status === 'queued')) return;
  const ok = doneSinceIdle; const bad = failedSinceIdle;
  doneSinceIdle = 0; failedSinceIdle = 0;
  if (!ok && !bad) return;
  if (!loadNotifyDone()) return;
  playDoneChime();
  if (!document.hasFocus()) {
    let he = true; try { he = localStorage.getItem('reclone_language') !== 'en'; } catch { /* default Hebrew */ }
    const title = he ? 'ההעברות הסתיימו' : 'Transfers finished';
    const body = he ? `${ok} הסתיימו${bad ? `, ${bad} נכשלו` : ''}` : `${ok} done${bad ? `, ${bad} failed` : ''}`;
    backend.showNotification(title, body);
  }
};

const emitNow = () => { frame = 0; listeners.forEach((l) => l()); saveHistorySoon(); };
const emitSoon = () => { if (!frame) frame = requestAnimationFrame(emitNow); };

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const getTasks = () => tasks;
/** for code outside React (the rules scheduler) */
export const getTasksNow = () => tasks;
export const subscribeTasks = (l: () => void) => subscribe(l);
const getFinished = () => finished;

export const useTransferTasks = () => useSyncExternalStore(subscribe, getTasks);
/** Changes only when a transfer completes, so reading it does not re-render on every progress tick. */
export const useFinishedCount = () => useSyncExternalStore(subscribe, getFinished);

/** Start listening to progress from the main process. Returns the stop function. */
export const initTransferListener = (): (() => void) | undefined => {
  const api = backend;
  return api.onTransferProgress((data) => {
    let changed = false;
    tasks = tasks.map((t) => {
      if (t.id !== data.id) return t;
      changed = true;
      return { ...t, ...data };
    });
    if (!changed) return;
    if (data.status === 'completed' && !doneIds.has(data.id)) {
      doneIds.add(data.id);
      finished += 1;
      const done = tasks.find((t) => t.id === data.id);
      // an automatic rule that found nothing to do is not worth a sound
      if (!(done?.ruleId && !done.totalTransfersCount && !done.transferred)) doneSinceIdle += 1;
      emitNow(); // a completion is rare and other parts of the UI (folders, free space) react to it at once
      maybeAnnounce();
    } else if (data.status && data.status !== 'running') {
      if (data.status === 'failed') failedSinceIdle += 1;
      emitNow(); // state changes (failed, paused, cancelled) are shown without delay
      maybeAnnounce();
    } else {
      emitSoon();
    }
  });
};

export const startTransfers = (requests: TransferRequest[]) => {
  const api = backend;
  if (!api || requests.length === 0) return;
  const created: TransferTask[] = requests.map((r) => {
    const dir = r.isDir === true;
    const operation: TransferOperation = r.op === 'move' ? (dir ? 'move' : 'moveto') : (dir ? 'copy' : 'copyto');
    return {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: r.name,
      srcRemote: r.srcRemote,
      srcPath: r.srcPath,
      dstRemote: r.dstRemote,
      dstPath: r.dstPath,
      size: r.size || 0,
      transferred: 0,
      percentage: 0,
      speed: '0 B/s',
      speedBytes: 0,
      eta: '--',
      status: 'queued',
      operation,
      startTime: Date.now(),
      isDir: r.isDir,
    };
  });
  tasks = [...created, ...tasks];
  emitNow();
  const settings = loadPerfSettings(); // read at start time so changes in Settings apply to the next transfer
  created.forEach((task) => { api.startTransfer(task, settings).catch(() => {}); });
};

/** Start a folder sync the user approved after seeing the dry run. Shows in the transfers list like any transfer. */
export const startSync = (r: { name: string; srcRemote: string; srcPath: string; dstRemote: string; dstPath: string; mode: SyncMode; size: number; filters?: SyncFilters; ruleId?: string }): string | undefined => {
  const api = backend;
  const task: TransferTask = {
    id: `sync-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: r.name, srcRemote: r.srcRemote, srcPath: r.srcPath, dstRemote: r.dstRemote, dstPath: r.dstPath,
    size: r.size, transferred: 0, percentage: 0, speed: '0 B/s', speedBytes: 0, eta: '--',
    status: 'queued', operation: r.mode === 'mirror' ? 'sync' : r.mode === 'move' ? 'move' : 'copy', startTime: Date.now(), isDir: true, syncMode: r.mode,
    filters: r.filters, ruleId: r.ruleId,
  };
  tasks = [task, ...tasks];
  emitNow();
  api.startTransfer(task, loadPerfSettings()).catch(() => {});
  return task.id;
};

const patch = (id: string, status: TransferTask['status']) => { tasks = tasks.map((t) => (t.id === id ? { ...t, status } : t)); emitNow(); };
export const pauseTransfer = (id: string) => { backend.pauseTransfer(id); patch(id, 'paused'); };
export const resumeTransfer = (id: string) => { backend.resumeTransfer(id); patch(id, 'running'); };
export const cancelTransfer = (id: string) => { backend.cancelTransfer(id); patch(id, 'cancelled'); };
/** Remove one row from the list. */
export const removeTransfer = (id: string) => { tasks = tasks.filter((t) => t.id !== id); emitNow(); };
/** Remove everything that is done (finished OK). Failed and cancelled ones stay until cleared on their own. */
export const clearFinishedTransfers = () => { tasks = tasks.filter((t) => t.status !== 'completed'); emitNow(); };
export const clearFailedTransfers = () => { tasks = tasks.filter((t) => t.status !== 'failed' && t.status !== 'cancelled'); emitNow(); };
/** Start the same job again (used for failed or cancelled transfers). The old row is replaced by the new one. */
export const retryTransfer = (id: string) => {
  const old = tasks.find((t) => t.id === id);
  if (!old) return;
  tasks = tasks.filter((t) => t.id !== id);
  if (old.syncMode) {
    startSync({ name: old.name, srcRemote: old.srcRemote, srcPath: old.srcPath, dstRemote: old.dstRemote, dstPath: old.dstPath, mode: old.syncMode, size: old.size, filters: old.filters, ruleId: old.ruleId });
    return;
  }
  startTransfers([{
    name: old.name, srcRemote: old.srcRemote, srcPath: old.srcPath, dstRemote: old.dstRemote, dstPath: old.dstPath,
    size: old.size, isDir: old.isDir, op: old.operation.startsWith('move') ? 'move' : 'copy',
  }]);
};

export const clearTransferHistory = () => {
  tasks = tasks.filter((t) => t.status === 'queued' || t.status === 'running' || t.status === 'paused');
  emitNow();
};
