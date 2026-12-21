import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import type { RcloneItem } from '../../types';
import { useTranslation } from '../../i18n/context';
import { FileIcon } from './FileIcon';
import { MediaPlayer } from './MediaPlayer';
import { PdfView } from './PdfView';
import { formatBytes } from '../../lib/utils';
import { ZoomImage } from './ZoomImage';
import { backend } from '../lib/backend';
import type { Backend } from '../../types/backend';

type Preview = Awaited<ReturnType<Backend['getPreview']>>;

const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const fmtDate = (v: unknown) => { if (!v) return null; const d = new Date(v as string); return isNaN(d.getTime()) ? null : d.toLocaleString('he-IL', { dateStyle: 'long', timeStyle: 'short' }); };

/** Like Finder's Space on a folder or an archive: a big icon with size, contents and dates. */
const InfoCard = ({ remote, item }: { remote: string; item: RcloneItem }) => {
  const { t } = useTranslation();
  const [meta, setMeta] = useState<any>(null);
  useEffect(() => {
    let alive = true; setMeta(null);
    backend.getFileMetadata(item.Path, remote).then((r) => { if (alive && r.success && r.metadata) setMeta(r.metadata); }).catch(() => {});
    return () => { alive = false; };
  }, [remote, item.Path]);
  const ext = item.Name.includes('.') ? item.Name.split('.').pop()!.toUpperCase() : '';
  const kind = item.IsDir ? t('browser.folder') : ext ? `${t('browser.file')} ${ext}` : t('browser.file');
  const size = meta ? (meta.size ?? item.Size) : item.IsDir ? null : item.Size;
  const rows: Array<[string, React.ReactNode]> = [
    [t('uiFiles.size'), size == null ? '…' : `${formatBytes(size, 2)}${size >= 1024 ? ` (${size.toLocaleString('en-US')} B)` : ''}`],
    ...(item.IsDir ? [[t('uiFiles.contents'), meta ? t('uiFiles.contentsValue', { files: meta.fileCount ?? 0, dirs: meta.dirCount ?? 0 }) : '…'] as [string, React.ReactNode]] : []),
    [t('uiFiles.created'), meta ? (fmtDate(meta.created) ?? '--') : '…'],
    [t('uiFiles.modified'), fmtDate(meta?.modified) ?? fmtDate(item.ModTime) ?? '--'],
  ];
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-5 overflow-auto p-8">
      <FileIcon name={item.Name} isDir={item.IsDir} size={200} />
      <div className="max-w-xl text-center">
        <div dir="auto" className="break-words text-[24px] font-medium text-zinc-100">{item.Name}</div>
        <div className="mt-1.5 text-[15px] text-zinc-400">{kind}</div>
      </div>
      <div className="w-full max-w-lg">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-4 border-t border-white/[0.09] py-2.5 text-[14.5px]">
            <span className="w-28 shrink-0 text-zinc-500">{k}</span>
            <span dir="auto" className="min-w-0 flex-1 break-words text-start text-zinc-200">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

/**
 * Quick look (Space), like Finder: the window grows out of the file you picked and shrinks back into it when closed.
 * While the file loads a small ring turns; then the content opens with a short zoom-in.
 * Pictures, video, sound, PDF and text. Left/Right move to the next/previous file; Space or Esc closes.
 * Cloud video, sound, PDF and pictures are streamed through the engine, so they start without a full download.
 */
export const QuickLook = ({ remote, items, index, local, origin, onIndex, onClose, onOpen }: {
  remote: string; items: RcloneItem[]; index: number; local: boolean;
  /** where the file sits on screen, to grow from (and shrink back to) */
  origin: (item: RcloneItem) => DOMRect | null;
  onIndex: (i: number) => void; onClose: () => void; onOpen: (item: RcloneItem) => void;
}) => {
  const { t } = useTranslation();
  const item = items[index];
  const [pv, setPv] = useState<Preview | null>(null);
  const [sharp, setSharp] = useState(false); // the real content is ready: drop the blurred stand-in
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'from' | 'open' | 'closing'>(reduceMotion() ? 'open' : 'from');
  const [fromTf, setFromTf] = useState('');

  useEffect(() => {
    let cancelled = false;
    setPv(null); setSharp(false); setFailed(false);
    if (item.IsDir) { setPv({ kind: 'none' } as Preview); return; }
    backend.getPreview(remote, item.Path, item.Size)
      .then((r) => { if (!cancelled) setPv(r); })
      .catch((e) => { if (!cancelled) setPv({ kind: 'none', error: String(e?.message || e) }); });
    return () => { cancelled = true; };
  }, [remote, item.Path, item.Size]);

  /** transform that puts the panel exactly over the file's icon */
  const toOrigin = useCallback((it: RcloneItem) => {
    const r = origin(it); const p = panel.current?.getBoundingClientRect();
    if (!r || !p || !p.width) return 'scale(0.85)';
    const s = Math.max(0.06, Math.min(r.width / p.width, r.height / p.height));
    const dx = r.left + r.width / 2 - (p.left + p.width / 2);
    const dy = r.top + r.height / 2 - (p.top + p.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${s})`;
  }, [origin]);

  useLayoutEffect(() => {
    if (phase !== 'from') return;
    setFromTf(toOrigin(item));
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setPhase('open')));
    return () => cancelAnimationFrame(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(() => {
    if (reduceMotion()) { onClose(); return; }
    setFromTf(toOrigin(item));
    setPhase('closing');
    setTimeout(onClose, 200);
  }, [item, onClose, toOrigin]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT') return;
      if (e.key === 'Escape' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); close(); return; }
      // RTL app: the arrow pointing left is "next", like reading order
      if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); if (index < items.length - 1) onIndex(index + 1); }
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); if (index > 0) onIndex(index - 1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [index, items.length, onIndex, close]);

  const openBtn = local && !item.IsDir && (
    <button onClick={() => onOpen(item)} className="flex items-center gap-2 rounded-md border border-white/[0.14] px-3.5 py-1.5 text-[13px] text-zinc-200 transition-colors hover:bg-white/[0.07]"><ExternalLink size={14} strokeWidth={1.5} />{t('preview.openApp')}</button>
  );
  const fallback = (msg: string) => (
    <div className="flex flex-col items-center gap-4 text-center">
      <FileIcon name={item.Name} isDir={false} size={120} />
      <div className="max-w-sm text-[13px] text-zinc-400">{msg}</div>
      {openBtn}
    </div>
  );

  /** a quiet loading ring until the picture / video / PDF is ready; then it opens with a short zoom-in */
  const waiting = !failed && (!pv || (!sharp && (pv.kind === 'image' || pv.kind === 'video' || pv.kind === 'pdf') && !pv.error && !pv.tooBig));
  const standIn = waiting && (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3">
      <span className="h-7 w-7 animate-spin rounded-full border-2 border-white/15 border-t-white/70" />
      {!local && <span className="text-[12px] text-zinc-500">{t('preview.loadingCloud')}</span>}
    </div>
  );
  const reveal = `transition-[opacity,transform] duration-300 ease-out ${sharp ? 'scale-100 opacity-100' : 'scale-[0.94] opacity-0'}`;

  const body = () => {
    if (!pv) return null;
    if (item.IsDir) return <InfoCard remote={remote} item={item} />;
    if (pv.error) return fallback(t('preview.error', { error: pv.error }));
    if (pv.tooBig) return fallback(t('preview.tooBig'));
    if (pv.kind === 'none') return <InfoCard remote={remote} item={item} />;
    if (pv.unsupported) return fallback(t('preview.none'));
    if (failed) return fallback(t('preview.cannotPlay'));
    switch (pv.kind) {
      case 'image':
        return <div className={`relative h-full w-full ${reveal}`}><ZoomImage src={pv.url!} alt={item.Name} onLoad={() => setSharp(true)} onError={() => setFailed(true)} /></div>;
      case 'video':
        return <div className={`relative h-full w-full ${reveal}`}><MediaPlayer key={pv.url} src={pv.url!} kind="video" onReady={() => setSharp(true)} /></div>;
      case 'audio':
        return <MediaPlayer key={pv.url} src={pv.url!} kind="audio" cover={<FileIcon name={item.Name} isDir={false} size={120} />} />;
      case 'pdf':
        return <div className={`relative h-full w-full ${reveal}`}><PdfView url={pv.url!} onReady={() => setSharp(true)} /></div>;
      case 'text':
        return (
          <div className="h-full w-full overflow-auto px-6 py-5">
            <pre dir="auto" className="whitespace-pre-wrap break-words text-start font-mono text-[12.5px] leading-relaxed text-zinc-200">{pv.text}</pre>
            {pv.truncated && <div className="mt-3 text-[12px] text-zinc-500">{t('preview.truncated')}</div>}
          </div>
        );
      default: return fallback(t('preview.none'));
    }
  };

  const shown = phase === 'open';
  // previous / next only show when the mouse is over the picture, so the window stays empty and calm
  const edgeBtn = 'absolute top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-neutral-700/80 text-neutral-100 opacity-0 backdrop-blur transition-opacity hover:bg-neutral-600/90 group-hover/ql:opacity-100 disabled:hidden';
  return createPortal(
    // like macOS Quick Look: a plain window over the files, no dimmed background
    <div className="fixed inset-0 z-[115] flex items-center justify-center" dir="rtl" onMouseDown={close}>
      <div
        ref={panel}
        role="dialog" aria-modal="true" aria-label={t('preview.title')}
        onMouseDown={(e) => e.stopPropagation()}
        style={{ transform: shown ? 'none' : fromTf || 'scale(0.9)', transition: phase === 'from' ? 'none' : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 180ms', opacity: shown ? 1 : 0 }}
        className="rc-dark-scope flex h-[90vh] w-[min(1400px,92vw)] origin-center flex-col overflow-hidden rounded-xl border border-white/[0.1] bg-modal text-zinc-200 shadow-[0_24px_70px_rgba(0,0,0,0.55)]"
      >
        <div className="relative flex h-11 shrink-0 items-center px-3.5">
          <button onClick={close} aria-label={t('preview.close')} title={t('preview.close')} className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-white/[0.12] text-zinc-300 transition-colors hover:bg-white/[0.2] hover:text-zinc-100"><X size={12} strokeWidth={2} /></button>
          <div dir="auto" title={item.Name} className="pointer-events-none absolute inset-x-16 flex items-center justify-center gap-2 text-[13px] font-medium text-zinc-300">
            <FileIcon name={item.Name} isDir={item.IsDir} size={16} />
            <span className="truncate">{item.Name}</span>
          </div>
          <div className="flex-1" />
          {local && !item.IsDir && <button onClick={() => onOpen(item)} aria-label={t('preview.openApp')} title={t('preview.openApp')} className="flex h-[26px] w-[26px] items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-white/[0.1] hover:text-zinc-100"><ExternalLink size={14} strokeWidth={1.6} /></button>}
        </div>
        <div className="group/ql relative flex min-h-0 flex-1 items-center justify-center bg-main">
          {standIn}
          {body()}
          {items.length > 1 && (
            <>
              <button onClick={() => onIndex(index - 1)} disabled={index === 0} aria-label={t('preview.prev')} title={t('preview.prev')} className={`${edgeBtn} right-2`}><ChevronRight size={18} strokeWidth={1.8} /></button>
              <button onClick={() => onIndex(index + 1)} disabled={index >= items.length - 1} aria-label={t('preview.next')} title={t('preview.next')} className={`${edgeBtn} left-2`}><ChevronLeft size={18} strokeWidth={1.8} /></button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
export default QuickLook;
