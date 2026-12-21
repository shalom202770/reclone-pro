import React, { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, ArrowUp, Columns2, Eye, EyeOff, FolderSearch, Home, RefreshCw, Search, Square, X } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

export interface ToolbarProps {
  canBack: boolean; canForward: boolean; canUp: boolean;
  onBack: () => void; onForward: () => void; onUp: () => void; onHome: () => void;
  search: string; onSearch: (q: string) => void;
  showHidden: boolean; onToggleHidden: () => void; onRefresh: () => void;
  dual: boolean; onSetDual: (dual: boolean) => void;
  onGlobalSearch: () => void;
}

const IconBtn = ({ title, onClick, disabled, active, children }: {
  title: string; onClick: () => void; disabled?: boolean; active?: boolean; children: React.ReactNode;
}) => (
  <button
    title={title}
    aria-label={title}
    onClick={onClick}
    disabled={disabled}
    aria-pressed={active}
    className={`shrink-0 rounded-md p-2 transition-colors disabled:opacity-[0.55] ${
      active ? 'bg-white/[0.12] text-white' : 'text-zinc-400 enabled:hover:bg-white/[0.07] enabled:hover:text-zinc-100'
    }`}
  >
    {children}
  </button>
);

/**
 * Slim top bar: only what is about the whole window (navigation, search, layout, hidden files, refresh).
 * What acts on files lives next to the files: in each pane's own action strip and in the column between the panes.
 */
export const UnifiedToolbar = (p: ToolbarProps) => {
  const { t } = useTranslation();
  const searchRef = useRef<HTMLInputElement>(null);
  const sz = 16;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="mac-no-drag flex h-full items-center gap-3 overflow-x-auto px-3 [scrollbar-width:none]">
      <div className="flex shrink-0 items-center gap-1">
        {/* RTL: "back" points right */}
        <IconBtn title={t('browser.back')} onClick={p.onBack} disabled={!p.canBack}><ArrowRight size={sz} strokeWidth={1.5} /></IconBtn>
        <IconBtn title={t('browser.forward')} onClick={p.onForward} disabled={!p.canForward}><ArrowLeft size={sz} strokeWidth={1.5} /></IconBtn>
        <IconBtn title={t('browser.up')} onClick={p.onUp} disabled={!p.canUp}><ArrowUp size={sz} strokeWidth={1.5} /></IconBtn>
        <IconBtn title={t('browser.home')} onClick={p.onHome}><Home size={sz} strokeWidth={1.5} /></IconBtn>
      </div>

      <div className="relative w-60 min-w-[140px] shrink">
        <Search size={14} strokeWidth={1.5} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-zinc-500" />
        <input
          ref={searchRef}
          value={p.search}
          onChange={(e) => p.onSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Escape') { p.onSearch(''); (e.target as HTMLInputElement).blur(); } }}
          placeholder={t('browser.searchPlaceholder')}
          aria-label={t('browser.searchPlaceholder')}
          dir="auto"
          className="h-7 w-full rounded-md bg-white/[0.07] ps-8 pe-7 text-[13px] text-zinc-100 outline-none placeholder:text-zinc-500 focus:bg-white/[0.1] focus:ring-1 focus:ring-sky-400/60"
        />
        {p.search && (
          <button onClick={() => p.onSearch('')} aria-label={t('browser.cancel')} className="absolute end-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-500 hover:text-zinc-200">
            <X size={13} />
          </button>
        )}
      </div>

      <IconBtn title={t('search.tooltip')} onClick={p.onGlobalSearch}><FolderSearch size={sz} strokeWidth={1.5} /></IconBtn>

      <div className="min-w-2 flex-1" />

      <div className="flex shrink-0 items-center gap-3">
        <div className="flex rounded-md bg-white/[0.06] p-0.5" role="group" aria-label={t('browser.layout')}>
          <button onClick={() => p.onSetDual(false)} aria-label={t('browser.singlePane')} title={t('browser.singlePane')} aria-pressed={!p.dual}
            className={`rounded px-2.5 py-1.5 transition-colors ${!p.dual ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-100'}`}><Square size={15} strokeWidth={1.5} /></button>
          <button onClick={() => p.onSetDual(true)} aria-label={t('browser.dualPane')} title={t('browser.dualPane')} aria-pressed={p.dual}
            className={`rounded px-2.5 py-1.5 transition-colors ${p.dual ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-100'}`}><Columns2 size={15} strokeWidth={1.5} /></button>
        </div>
        <IconBtn title={p.showHidden ? t('browser.hideHidden') : t('browser.showHidden')} onClick={p.onToggleHidden} active={p.showHidden}>
          {p.showHidden ? <Eye size={sz} strokeWidth={1.5} /> : <EyeOff size={sz} strokeWidth={1.5} />}
        </IconBtn>
        <IconBtn title={t('browser.refresh')} onClick={p.onRefresh}><RefreshCw size={sz} strokeWidth={1.5} /></IconBtn>
      </div>
    </div>
  );
};
export default UnifiedToolbar;
