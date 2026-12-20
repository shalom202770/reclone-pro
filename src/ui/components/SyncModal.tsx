import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, ChevronDown, FolderSync, X } from 'lucide-react';
import type { SyncMode, SyncPreview, SyncPreviewEntry } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes } from '../../lib/utils';
import { isLocalRemote } from '../lib/paths';
import { loadPerfSettings } from '../lib/appSettings';
import { startSync } from '../lib/transferStore';
import { ConfirmDialog } from './Dialogs';
import { FileIcon } from './FileIcon';

export interface SyncSide { remote: string; dir: string }
type Mode = 'update' | 'mirror';

const where = (s: SyncSide) => (isLocalRemote(s.remote) ? s.dir || '~' : `${s.remote}:${s.dir}`);
const baseName = (s: SyncSide) => (s.dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || s.remote);

/** What a sync / rule would do, grouped; each group opens to show its files. Shared by the sync window and the rules window. */
export const PreviewList = ({ preview, mode }: { preview: SyncPreview; mode: SyncMode }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const changes = preview.counts.copy + preview.counts.update + preview.counts.del + preview.delDirs.length + (mode === 'move' ? preview.counts.same : 0);
  if (changes === 0) return <div className="px-6 py-8 text-center text-[13px] text-green-300">{mode === 'move' ? t('rules.nothingNow') : t('sync.nothing')}</div>;
  const Group = ({ id, label, count, bytes, items, tone }: { id: string; label: string; count: number; bytes?: number; items: Array<SyncPreviewEntry | string>; tone: string }) => {
    if (!count) return null;
    const isOpen = !!open[id];
    return (
      <div className="border-b border-white/[0.06]">
        <button onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))} className="flex w-full items-center gap-2 px-4 py-2.5 text-start text-[13px] hover:bg-white/[0.04]">
          <ChevronDown size={14} className={`shrink-0 text-zinc-500 transition-transform ${isOpen ? '' : 'rotate-90'}`} />
          <span className={`h-2 w-2 shrink-0 rounded-full ${tone}`} />
          <span className="flex-1 text-zinc-200">{label}</span>
          <span className="tabular text-zinc-400">{count.toLocaleString('en-US')}</span>
          {bytes !== undefined && bytes > 0 && <span dir="ltr" className="w-20 text-end font-mono text-[11.5px] text-zinc-500">{formatBytes(bytes, 1)}</span>}
        </button>
        {isOpen && (
          <div className="max-h-56 overflow-y-auto pb-1">
            {items.map((e) => {
              const p = typeof e === 'string' ? e : e.path; const size = typeof e === 'string' ? -1 : e.size;
              return (
                <div key={p} className="flex items-center gap-2 px-4 py-1 ps-12 text-[12.5px]">
                  <FileIcon name={p.split('/').pop() || p} isDir={typeof e === 'string'} size={14} />
                  <span dir="ltr" className="min-w-0 flex-1 truncate text-start text-zinc-300">{p}</span>
                  {size >= 0 && <span dir="ltr" className="w-20 shrink-0 text-end font-mono text-[11px] text-zinc-500">{formatBytes(size, 1)}</span>}
                </div>
              );
            })}
            {items.length < count && <div className="px-4 py-1 ps-12 text-[11.5px] text-zinc-500">{t('sync.more', { count: (count - items.length).toLocaleString('en-US') })}</div>}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <Group id="copy" label={mode === 'move' ? t('rules.willMove') : t('sync.willCopy')} count={preview.counts.copy} bytes={preview.bytes.copy} items={preview.copy} tone="bg-sky-400" />
      <Group id="update" label={t('sync.willUpdate')} count={preview.counts.update} bytes={preview.bytes.update} items={preview.update} tone="bg-violet-300" />
      <Group id="del" label={t('sync.willDelete')} count={preview.counts.del} bytes={preview.bytes.del} items={preview.del} tone="bg-red-400" />
      <Group id="dirs" label={t('sync.willDeleteDirs')} count={preview.delDirs.length} items={preview.delDirs} tone="bg-red-400" />
      {preview.counts.same > 0 && <div className="px-4 py-2.5 ps-10 text-[12.5px] text-zinc-500">{mode === 'move' ? t('rules.sameMove', { count: preview.counts.same.toLocaleString('en-US') }) : t('sync.same', { count: preview.counts.same.toLocaleString('en-US') })}</div>}
    </>
  );
};

/**
 * Folder sync between the two panes. It always looks first: a dry run lists what would be copied, updated and deleted,
 * and only then can the user start it. Changing any option throws the old preview away.
 *   update: copy new files and update changed ones; nothing is deleted.
 *   mirror: make the target exactly like the source; files only in the target are deleted.
 */
export const SyncModal = ({ sides, onClose, onToast }: {
  /** pane 0 and pane 1 */
  sides: [SyncSide, SyncSide];
  onClose: () => void;
  onToast: (msg: string, kind?: 'ok' | 'error') => void;
}) => {
  const { t } = useTranslation();
  const [from, setFrom] = useState<0 | 1>(0);
  const [mode, setMode] = useState<Mode>('update');
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [running, setRunning] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const runId = useRef('');

  const src = sides[from]; const dst = sides[from === 0 ? 1 : 0];

  const cancel = () => { if (runId.current) window.electronAPI?.cancelSyncPreview(runId.current); };
  useEffect(() => () => cancel(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // any change of options means the old preview no longer describes what would happen
  useEffect(() => { cancel(); runId.current = ''; setPreview(null); setRunning(false); }, [from, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !confirm) { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, confirm]);

  const look = async () => {
    const api = window.electronAPI;
    if (!api) return;
    cancel();
    const id = `sp${Date.now()}`;
    runId.current = id;
    setPreview(null); setRunning(true);
    const r = await api.previewSync(id, src.remote, src.dir, dst.remote, dst.dir, mode, loadPerfSettings().checksum);
    if (runId.current !== id) return; // options changed meanwhile
    setRunning(false);
    setPreview(r.error === 'cancelled' ? null : r);
  };

  const changes = preview && !preview.error ? preview.counts.copy + preview.counts.update + preview.counts.del + preview.delDirs.length : 0;

  const start = () => {
    if (!preview) return;
    startSync({
      name: `${baseName(src)} → ${baseName(dst)}`,
      srcRemote: src.remote, srcPath: src.dir, dstRemote: dst.remote, dstPath: dst.dir, mode,
      size: preview.bytes.copy + preview.bytes.update,
    });
    onToast(t('sync.started'));
    onClose();
  };

  const errorText = (e: string) => (e.startsWith('blocked:') ? t(`sync.${e.replace(':', '_')}`) : t('sync.failed', { error: e }));
  const seg = (on: boolean) => `rounded px-3 py-1 text-[12.5px] transition-colors ${on ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-100'}`;

  return createPortal(
    <>
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim/55" dir="rtl" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t('sync.title')} onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-[680px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-white/10 bg-modal text-zinc-200 shadow-[0_24px_70px_rgba(0,0,0,0.45)]">
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-4">
          <FolderSync size={19} strokeWidth={1.5} className="text-sky-400" />
          <div className="flex-1 text-[15px] font-medium text-white">{t('sync.title')}</div>
          <button onClick={onClose} aria-label={t('browser.cancel')} className="rounded p-1 text-zinc-500 hover:text-zinc-200"><X size={16} /></button>
        </div>

        <div className="space-y-4 border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 space-y-1.5 text-[12.5px]">
              <div className="flex items-center gap-2"><span className="w-12 shrink-0 text-zinc-500">{t('sync.from')}</span><span dir="ltr" className="min-w-0 truncate text-start font-mono text-[12px] text-zinc-200" title={where(src)}>{where(src)}</span></div>
              <div className="flex items-center gap-2"><span className="w-12 shrink-0 text-zinc-500">{t('sync.to')}</span><span dir="ltr" className="min-w-0 truncate text-start font-mono text-[12px] text-zinc-200" title={where(dst)}>{where(dst)}</span></div>
            </div>
            <button onClick={() => setFrom((f) => (f === 0 ? 1 : 0))} title={t('sync.swap')} aria-label={t('sync.swap')}
              className="flex h-8 items-center gap-1.5 rounded-md border border-white/[0.14] px-2.5 text-[12.5px] text-zinc-300 hover:bg-white/[0.07]"><ArrowLeftRight size={14} strokeWidth={1.6} />{t('sync.swap')}</button>
          </div>
          <div>
            <div className="flex w-fit rounded-md bg-white/[0.06] p-0.5" role="group">
              <button onClick={() => setMode('update')} aria-pressed={mode === 'update'} className={seg(mode === 'update')}>{t('sync.modeUpdate')}</button>
              <button onClick={() => setMode('mirror')} aria-pressed={mode === 'mirror'} className={seg(mode === 'mirror')}>{t('sync.modeMirror')}</button>
            </div>
            <div className={`mt-2 text-[12px] leading-relaxed ${mode === 'mirror' ? 'text-red-300' : 'text-zinc-500'}`}>{mode === 'mirror' ? t('sync.mirrorHint') : t('sync.updateHint')}</div>
          </div>
        </div>

        <div className="min-h-[120px] flex-1 overflow-y-auto">
          {!preview && !running && <div className="px-6 py-8 text-center text-[13px] text-zinc-500">{t('sync.lookHint')}</div>}
          {running && (
            <div className="flex flex-col items-center gap-3 px-6 py-8 text-[13px] text-zinc-400">
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-white/15 border-t-white/70" />
              {t('sync.looking')}
            </div>
          )}
          {preview?.error && <div className="px-5 py-4 text-[13px] text-red-300">{errorText(preview.error)}</div>}
          {preview && !preview.error && <PreviewList preview={preview} mode={mode} />}
        </div>

        <div className="flex items-center gap-2 border-t border-white/[0.08] px-5 py-3">
          {running
            ? <button onClick={() => { cancel(); setRunning(false); runId.current = ''; }} className="rounded-md bg-white/[0.08] px-4 py-1.5 text-[13px] text-zinc-200 hover:bg-white/[0.14]">{t('sync.stop')}</button>
            : <button onClick={look} className={`rounded-md px-4 py-1.5 text-[13px] ${preview ? 'text-zinc-300 hover:bg-white/[0.07]' : 'bg-sky-500/90 text-onaccent hover:bg-sky-500'}`}>{preview ? t('sync.lookAgain') : t('sync.look')}</button>}
          {preview && !preview.error && changes > 0 && (
            <button onClick={() => (preview.counts.del + preview.delDirs.length > 0 ? setConfirm(true) : start())}
              className={`rounded-md px-4 py-1.5 text-[13px] text-onaccent ${preview.counts.del + preview.delDirs.length > 0 ? 'bg-red-500/85 hover:bg-red-500' : 'bg-sky-500/90 hover:bg-sky-500'}`}>
              {preview.counts.del + preview.delDirs.length > 0 ? t('sync.runWithDelete', { count: (preview.counts.del + preview.delDirs.length).toLocaleString('en-US') }) : t('sync.run')}
            </button>
          )}
          <div className="flex-1" />
          <button onClick={onClose} className="rounded-md px-3.5 py-1.5 text-[13px] text-zinc-300 hover:bg-white/[0.07]">{t('browser.cancel')}</button>
        </div>
      </div>
    </div>
      {confirm && preview && (
        <ConfirmDialog
          title={t('sync.confirmTitle')}
          message={t('sync.confirmMessage', { count: (preview.counts.del + preview.delDirs.length).toLocaleString('en-US'), target: where(dst) })}
          confirmLabel={t('sync.confirmYes')} cancelLabel={t('browser.cancel')} danger
          onConfirm={() => { setConfirm(false); start(); }} onClose={() => setConfirm(false)}
        />
      )}
    </>,
    document.body,
  );
};
export default SyncModal;
