import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import type { RcloneItem } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes } from '../../lib/utils';
import { FileIcon } from './FileIcon';

const MAX = 1000;
const fmtDate = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('he-IL'); };
const parentOf = (p: string) => { const c = p.replace(/\\/g, '/').replace(/\/+$/, ''); const i = c.lastIndexOf('/'); return i < 0 ? '' : c.slice(0, i) || '/'; };

/**
 * Search by name across a whole account (or just the current folder and below).
 * Results stream in while rclone walks the drive. Opening a result shows its folder in the active pane.
 */
export const SearchModal = ({ remote, path, isLocal, onShow, onClose }: {
  remote: string; path: string; isLocal: boolean;
  onShow: (folder: string) => void; onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [term, setTerm] = useState('');
  const [wholeAccount, setWholeAccount] = useState(!isLocal);
  const [results, setResults] = useState<RcloneItem[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [started, setStarted] = useState(false);
  const runId = useRef('');

  const stop = useCallback(() => { if (runId.current) window.electronAPI?.searchCancel(runId.current); }, []);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;
    const offBatch = api.onSearchBatch(({ id, items }) => {
      if (id !== runId.current) return;
      setResults((prev) => (prev.length >= MAX ? prev : prev.concat(items).slice(0, MAX)));
    });
    const offDone = api.onSearchDone(({ id, error: err }) => {
      if (id !== runId.current) return;
      setRunning(false); if (err) setError(err);
    });
    return () => { offBatch(); offDone(); if (runId.current) api.searchCancel(runId.current); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const run = () => {
    const q = term.trim();
    if (!q) return;
    stop();
    const id = `s${Date.now()}`;
    runId.current = id;
    setResults([]); setError(''); setRunning(true); setStarted(true);
    window.electronAPI?.searchStart(id, remote, wholeAccount ? '' : path, q);
  };

  const show = (it: RcloneItem) => { onShow(it.IsDir ? it.Path : parentOf(it.Path)); onClose(); };
  const seg = (on: boolean) => `rounded px-3 py-1 text-[12.5px] transition-colors ${on ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-100'}`;

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-start justify-center bg-scrim pt-[10vh]" dir="rtl" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t('search.title')} onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[70vh] w-[min(720px,90vw)] flex-col overflow-hidden rounded-xl border border-white/[0.1] bg-modal shadow-[0_24px_70px_rgba(0,0,0,0.5)]">
        <div className="flex items-center gap-2 border-b border-white/[0.07] px-3 py-2.5">
          <Search size={16} strokeWidth={1.5} className="shrink-0 text-zinc-500" />
          <input autoFocus dir="auto" value={term} onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') run(); }}
            placeholder={t('search.placeholder')} aria-label={t('search.placeholder')}
            className="h-8 min-w-0 flex-1 bg-transparent text-[14px] text-zinc-100 outline-none placeholder:text-zinc-500" />
          {running
            ? <button onClick={stop} className="rounded-md bg-white/[0.08] px-3 py-1 text-[12.5px] text-zinc-200 hover:bg-white/[0.14]">{t('search.stop')}</button>
            : <button onClick={run} disabled={!term.trim()} className="rounded-md bg-sky-500/20 px-3 py-1 text-[12.5px] text-sky-300 enabled:hover:bg-sky-500/30 disabled:opacity-40">{t('search.go')}</button>}
          <button onClick={onClose} aria-label={t('browser.cancel')} className="rounded p-1 text-zinc-500 hover:text-zinc-200"><X size={15} /></button>
        </div>
        <div className="flex items-center gap-3 border-b border-white/[0.07] px-3 py-2">
          <div className="flex rounded-md bg-white/[0.06] p-0.5" role="group">
            <button onClick={() => setWholeAccount(true)} aria-pressed={wholeAccount} className={seg(wholeAccount)}>{t('search.scopeAccount')}</button>
            <button onClick={() => setWholeAccount(false)} aria-pressed={!wholeAccount} className={seg(!wholeAccount)}>{t('search.scopeFolder')}</button>
          </div>
          <span dir="ltr" className="min-w-0 flex-1 truncate text-end text-[12px] text-zinc-500">{remote}:{wholeAccount ? '' : path}</span>
        </div>
        <div className="min-h-[120px] flex-1 overflow-y-auto">
          {results.map((it) => (
            <button key={`${it.Path}|${it.ID || ''}`} onDoubleClick={() => show(it)} onClick={() => show(it)} title={t('search.open')}
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-start text-[13px] hover:bg-white/[0.06]">
              <FileIcon name={it.Name} isDir={it.IsDir} size={16} />
              <span dir="auto" className="min-w-0 shrink-0 max-w-[45%] truncate text-zinc-100">{it.Name}</span>
              <span dir="ltr" className="min-w-0 flex-1 truncate text-end text-[11.5px] text-zinc-500">{parentOf(it.Path)}</span>
              <span dir="ltr" className="w-16 shrink-0 text-end font-mono text-[11.5px] text-zinc-500">{it.IsDir ? '' : formatBytes(it.Size, 1)}</span>
              <span dir="ltr" className="w-[72px] shrink-0 text-end text-[11.5px] text-zinc-500">{fmtDate(it.ModTime)}</span>
            </button>
          ))}
          {!started && <div className="px-6 py-8 text-center text-[12.5px] text-zinc-500">{t('search.hint')}</div>}
          {started && !running && !error && results.length === 0 && <div className="px-6 py-8 text-center text-[13px] text-zinc-400">{t('search.none')}</div>}
          {error && <div className="px-4 py-3 text-[12.5px] text-red-300">{t('search.error', { error })}</div>}
        </div>
        {started && (
          <div className="flex items-center gap-2 border-t border-white/[0.07] px-3 py-1.5 text-[12px] text-zinc-400">
            {running && <span className="h-3 w-3 animate-spin rounded-full border-2 border-white/15 border-t-white/70" />}
            <span>{running ? t('search.searching', { count: results.length }) : t('search.found', { count: results.length })}</span>
            {results.length >= MAX && <span className="text-zinc-500">· {t('search.capped')}</span>}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
};
export default SearchModal;
