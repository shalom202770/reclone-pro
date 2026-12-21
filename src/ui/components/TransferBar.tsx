import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowDownUp, Check, ChevronDown, ChevronLeft, ChevronUp, Cloud, HardDrive, Loader2, Pause, Clock, X } from 'lucide-react';
import type { TransferTask } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes, formatETA, formatSpeed } from '../../lib/utils';
import { isLocalRemote } from '../lib/paths';
import {
  cancelTransfer, clearFailedTransfers, clearFinishedTransfers, pauseTransfer, removeTransfer, resumeTransfer, retryTransfer, useTransferTasks,
} from '../lib/transferStore';
import { ContextMenu, MenuItem } from './ContextMenu';

const isActive = (t: TransferTask) => t.status === 'queued' || t.status === 'running' || t.status === 'paused';

/** One place decides how a job is called: upload, download, copy in the cloud... */
const kindOf = (t: TransferTask): 'upload' | 'download' | 'cloud' | 'local' | 'move' | 'sync' => {
  if (t.syncMode) return 'sync';
  if (t.operation.startsWith('move')) return 'move';
  const s = isLocalRemote(t.srcRemote); const d = isLocalRemote(t.dstRemote);
  return s && !d ? 'upload' : !s && d ? 'download' : !s && !d ? 'cloud' : 'local';
};

const where = (remote: string, path: string) => (isLocalRemote(remote) ? path : `${remote}:${path}`);
const q = (v: string) => `"${v.replace(/(["\\$`])/g, '\\$1')}"`;
/** The same job as a command line someone could run in a terminal. */
const asCommand = (t: TransferTask) => `rclone ${t.syncMode ? (t.syncMode === 'mirror' ? 'sync' : 'copy') : t.operation} ${q(where(t.srcRemote, t.srcPath))} ${q(where(t.dstRemote, t.dstPath))}`;

const COLS = 'grid grid-cols-[26px_88px_minmax(0,1.3fr)_minmax(0,1.1fr)_104px_132px_minmax(100px,0.8fr)_84px_64px] items-center gap-x-3 px-3';

const Bar = ({ value, tone = 'sky' }: { value: number; tone?: 'sky' | 'red' | 'zinc' | 'green' }) => (
  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
    <div
      className={`h-full rounded-full transition-[width] duration-200 ${tone === 'red' ? 'bg-red-400/80' : tone === 'zinc' ? 'bg-zinc-500' : tone === 'green' ? 'bg-green-400' : 'bg-sky-400'}`}
      style={{ width: `${Math.max(0, Math.min(100, value))}%` }}
    />
  </div>
);

const Place = ({ remote, path }: { remote: string; path: string }) => {
  const local = isLocalRemote(remote);
  return (
    <div className="flex min-w-0 items-center gap-1.5" title={where(remote, path)}>
      <span className="shrink-0 text-zinc-500">{local ? <HardDrive size={13} strokeWidth={1.5} /> : <Cloud size={13} strokeWidth={1.5} />}</span>
      <span dir="ltr" className="min-w-0 flex-1 truncate text-start text-[12px] text-zinc-300">{local ? path : `${remote}: ${path || '/'}`}</span>
    </div>
  );
};

/**
 * Transfers, docked at the bottom. The slim bar shows the overall progress; opening it shows ONE list of every job
 * (running, waiting, done, failed), like the transfer list of Air Explorer. Right-click a row for the actions.
 */
export const TransferBar = () => {
  const { t } = useTranslation();
  const tasks = useTransferTasks();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [height, setHeight] = useState(() => Math.min(640, Math.max(120, Number(localStorage.getItem('reclone_transfers_h')) || 240)));
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY; const startH = height;
    let last = startH;
    const move = (ev: PointerEvent) => { last = Math.min(Math.round(window.innerHeight * 0.75), Math.max(120, startH + (startY - ev.clientY))); setHeight(last); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); try { localStorage.setItem('reclone_transfers_h', String(last)); } catch { /* ignore */ } };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  const active = tasks.filter(isActive);
  const running = active.filter((x) => x.status === 'running');
  const doneCount = tasks.filter((x) => x.status === 'completed').length;
  const failedCount = tasks.filter((x) => x.status === 'failed' || x.status === 'cancelled').length;

  // open the list by itself when the first transfer starts
  const prevActive = useRef(0);
  useEffect(() => {
    if (active.length > prevActive.current && prevActive.current === 0) setOpen(true);
    prevActive.current = active.length;
  }, [active.length]);

  const totalSize = active.reduce((s, x) => s + (x.size || 0), 0);
  const totalDone = active.reduce((s, x) => s + (x.transferred || 0), 0);
  const speed = running.reduce((s, x) => s + (x.speedBytes || 0), 0);
  const overall = totalSize > 0 ? (totalDone / totalSize) * 100 : active.length ? active.reduce((s, x) => s + (x.percentage || 0), 0) / active.length : 0;
  const etaSec = speed > 0 && totalSize > totalDone ? (totalSize - totalDone) / speed : 0;

  const kindLabel = (k: ReturnType<typeof kindOf>) => t(`transfers.k_${k}`);

  const stateCell = (task: TransferTask) => {
    switch (task.status) {
      case 'running': return <span className="flex items-center gap-1.5 text-zinc-200"><Loader2 size={13} className="animate-spin text-sky-400" />{task.totalTransfersCount && task.totalTransfersCount > 1 ? `${t('transfers.files')} ${task.transfersCount ?? 0}/${task.totalTransfersCount}` : t('transfers.running')}</span>;
      case 'queued': return <span className="flex items-center gap-1.5 text-zinc-400"><Clock size={13} />{t('transfers.queued')}</span>;
      case 'paused': return <span className="flex items-center gap-1.5 text-zinc-300"><Pause size={13} />{t('transfers.paused')}</span>;
      case 'completed': return <span className="flex items-center gap-1.5 text-green-300"><Check size={14} />{t('transfers.completed')}</span>;
      case 'failed': return <span className="flex items-center gap-1.5 text-red-300" title={task.error?.startsWith('blocked:') ? t(`sync.${task.error.replace(':', '_')}`) : task.error}><AlertCircle size={13} />{t('transfers.failed')}</span>;
      default: return <span className="flex items-center gap-1.5 text-zinc-500"><X size={13} />{t('transfers.cancelled')}</span>;
    }
  };

  const openMenu = (e: React.MouseEvent, task: TransferTask) => {
    e.preventDefault();
    setSelected(task.id);
    const items: MenuItem[] = [];
    if (task.status === 'running') items.push({ key: 'pause', label: t('transfers.pause'), icon: <Pause size={14} strokeWidth={1.5} />, onSelect: () => pauseTransfer(task.id) });
    if (task.status === 'paused') items.push({ key: 'resume', label: t('transfers.resume'), onSelect: () => resumeTransfer(task.id) });
    if (isActive(task)) items.push({ key: 'cancel', label: t('transfers.cancel'), icon: <X size={14} strokeWidth={1.5} />, onSelect: () => cancelTransfer(task.id) });
    if (task.status === 'failed' || task.status === 'cancelled') items.push({ key: 'retry', label: t('transfers.retry'), onSelect: () => retryTransfer(task.id) });
    if (!isActive(task)) items.push({ key: 'remove', label: t('transfers.remove'), onSelect: () => removeTransfer(task.id) });
    if (items.length) items.push('separator');
    items.push({ key: 'clearFailed', label: t('transfers.clearFailed'), onSelect: clearFailedTransfers });
    items.push({ key: 'clearDone', label: t('transfers.clearDone'), onSelect: clearFinishedTransfers });
    items.push('separator');
    items.push({ key: 'copyCmd', label: t('transfers.copyCommand'), onSelect: () => { navigator.clipboard.writeText(asCommand(task)).catch(() => {}); } });
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const rows = useMemo(() => tasks, [tasks]);

  return (
    <div className="relative shrink-0" dir="rtl">
      {open && (
        <div className="relative flex shrink-0 flex-col border-t border-white/[0.08] rc-bg-chrome" style={{ height }}>
          <div
            role="separator" aria-orientation="horizontal" aria-label={t('transfers.resize')} onPointerDown={startResize}
            className="group absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
          ><div className="mx-auto mt-[3px] h-0.5 w-full bg-transparent transition-colors group-hover:bg-sky-400/50" /></div>
          <div className="flex items-center gap-3 border-b border-white/[0.06] px-3 py-1.5">
            <span className="text-[12.5px] text-zinc-200">{t('transfers.title')}</span>
            <span className="text-[11.5px] text-zinc-500">{t('transfers.count', { count: tasks.length })}</span>
            <div className="flex-1" />
            <button onClick={clearFinishedTransfers} disabled={doneCount === 0} className="rounded-md px-2 py-1 text-[12px] text-zinc-400 transition-colors enabled:hover:bg-white/[0.07] enabled:hover:text-zinc-100 disabled:opacity-[0.55]">{t('transfers.clearDone')}</button>
            <button onClick={clearFailedTransfers} disabled={failedCount === 0} className="rounded-md px-2 py-1 text-[12px] text-zinc-400 transition-colors enabled:hover:bg-white/[0.07] enabled:hover:text-zinc-100 disabled:opacity-[0.55]">{t('transfers.clearFailed')}</button>
          </div>

          <div className={`${COLS} h-7 shrink-0 border-b border-white/[0.06] text-[11.5px] text-zinc-500`}>
            <span /><span>{t('transfers.colAction')}</span><span>{t('transfers.colSource')}</span><span>{t('transfers.colTarget')}</span>
            <span>{t('transfers.colState')}</span><span>{t('transfers.colSize')}</span><span>{t('transfers.colProgress')}</span><span>{t('transfers.colSpeed')}</span><span>{t('transfers.colEta')}</span>
          </div>

          <div className="min-h-0 flex-1 overflow-auto" role="table" aria-label={t('transfers.title')}>
            {rows.length === 0 && <div className="px-4 py-8 text-center text-[13px] text-zinc-600">{t('transfers.emptyList')}</div>}
            {rows.map((task) => {
              const subs = task.subFiles && task.subFiles.length > 0 ? task.subFiles : null;
              const isOpen = expanded.has(task.id);
              return (
                <React.Fragment key={task.id}>
                  <div
                    role="row"
                    onClick={() => setSelected(task.id)}
                    onContextMenu={(e) => openMenu(e, task)}
                    className={`${COLS} h-[30px] cursor-default text-[12.5px] ${selected === task.id ? 'bg-sky-500/15' : 'hover:bg-white/[0.04]'}`}
                  >
                    <span>
                      {subs ? (
                        <button aria-label={t('transfers.expand')} onClick={(e) => { e.stopPropagation(); setExpanded((s) => { const n = new Set(s); if (n.has(task.id)) n.delete(task.id); else n.add(task.id); return n; }); }} className="text-zinc-500 hover:text-zinc-200">
                          {isOpen ? <ChevronDown size={14} /> : <ChevronLeft size={14} />}
                        </button>
                      ) : null}
                    </span>
                    <span className="truncate text-zinc-300">{kindLabel(kindOf(task))}</span>
                    <Place remote={task.srcRemote} path={task.srcPath} />
                    <Place remote={task.dstRemote} path={task.dstPath} />
                    <span className="truncate">{stateCell(task)}</span>
                    <span dir="ltr" className="truncate text-end tabular text-[12px] text-zinc-400">
                      {task.size > 0 ? `${formatBytes(task.transferred, 1)} / ${formatBytes(task.size, 1)}` : task.transferred > 0 ? formatBytes(task.transferred, 1) : '--'}
                    </span>
                    <span className="flex items-center gap-2"><span className="flex-1"><Bar value={task.status === 'completed' ? 100 : task.percentage} tone={task.status === 'completed' ? 'green' : task.status === 'failed' ? 'red' : task.status === 'paused' || task.status === 'cancelled' ? 'zinc' : 'sky'} /></span></span>
                    <span dir="ltr" className="truncate text-end tabular text-[12px] text-zinc-400">{task.status === 'running' && task.speedBytes > 0 ? formatSpeed(task.speedBytes) : ''}</span>
                    <span dir="ltr" className="truncate text-end tabular text-[12px] text-zinc-500">{task.status === 'running' && task.eta && task.eta !== '--' ? task.eta : ''}</span>
                  </div>
                  {subs && isOpen && subs.map((f, i) => (
                    <div key={`${task.id}-${i}`} className={`${COLS} h-[26px] bg-white/[0.02] text-[12px] text-zinc-400`}>
                      <span />
                      <span />
                      <span dir="auto" className="col-span-2 truncate ps-6" title={f.name}>{f.name}</span>
                      <span>{f.status === 'completed' ? t('transfers.completed') : f.status === 'queued' ? t('transfers.queued') : t('transfers.running')}</span>
                      <span dir="ltr" className="truncate text-start tabular">{f.size > 0 ? `${formatBytes(f.transferred, 1)} / ${formatBytes(f.size, 1)}` : '--'}</span>
                      <span className="flex items-center"><span className="flex-1"><Bar value={f.status === 'completed' ? 100 : f.percentage} tone={f.status === 'completed' ? 'green' : 'sky'} /></span></span>
                      <span dir="ltr" className="truncate text-start tabular">{f.speed || ''}</span>
                      <span dir="ltr" className="truncate text-start tabular">{f.eta || ''}</span>
                    </div>
                  ))}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}

      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={t('transfers.expand')}
        aria-expanded={open}
        className="flex h-9 w-full items-center gap-3 border-t border-white/[0.08] rc-bg-chrome px-4 text-start transition-colors hover:[background-image:linear-gradient(rgb(var(--c-ink)/0.05),rgb(var(--c-ink)/0.05))]"
      >
        <ArrowDownUp size={15} strokeWidth={1.5} className={active.length ? 'text-sky-400' : 'text-zinc-600'} />
        <span className="text-[12.5px] text-zinc-300">{t('transfers.title')}</span>
        {active.length > 0 ? (
          <>
            <span className="text-[12px] text-zinc-500">{t('transfers.active', { count: active.length })}</span>
            <div className="w-40"><Bar value={overall} /></div>
            <span dir="ltr" className="tabular text-[11.5px] text-zinc-400">{Math.round(overall)}%</span>
            {speed > 0 && <span dir="ltr" className="tabular text-[11.5px] text-zinc-400">{formatSpeed(speed)}</span>}
            {etaSec > 0 && <span className="text-[11.5px] text-zinc-500">{t('transfers.eta', { eta: formatETA(etaSec) })}</span>}
            {totalSize > 0 && <span dir="ltr" className="tabular text-[11.5px] text-zinc-600">{formatBytes(totalDone, 1)} / {formatBytes(totalSize, 1)}</span>}
          </>
        ) : doneCount > 0 && failedCount === 0 ? (
          <span className="flex items-center gap-1.5 text-[12px] text-green-300"><Check size={13} />{t('transfers.allDone', { count: doneCount })}</span>
        ) : failedCount > 0 ? (
          <span className="text-[12px] text-red-300">{t('transfers.someFailed', { count: failedCount })}</span>
        ) : (
          <span className="text-[12px] text-zinc-600">{t('transfers.none')}</span>
        )}
        <div className="flex-1" />
        <ChevronUp size={15} className={`text-zinc-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
};
export default TransferBar;
