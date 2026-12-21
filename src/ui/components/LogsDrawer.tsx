import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Terminal, Trash2, X } from 'lucide-react';
import type { LogEntry } from '../../types';
import { useTranslation } from '../../i18n/context';

type Filter = 'all' | 'command' | 'error' | 'warn' | 'info';

const LEVEL_STYLE: Record<LogEntry['level'], string> = {
  command: 'bg-sky-500/15 text-sky-300',
  error: 'bg-red-500/15 text-red-300',
  warn: 'bg-zinc-500/20 text-zinc-300',
  info: 'bg-white/[0.07] text-zinc-400',
};

/** Live Rclone log docked above the transfer bar. */
export const LogsDrawer = ({ logs, onClose, onClear }: { logs: LogEntry[]; onClose: () => void; onClear: () => void }) => {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>('all');
  const [copied, setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true); // follow new lines only while the user is at the bottom

  const shown = useMemo(() => (filter === 'all' ? logs : logs.filter((l) => l.level === filter)), [logs, filter]);

  useEffect(() => { if (stick.current) endRef.current?.scrollIntoView({ block: 'end' }); }, [shown]);

  const copy = () => {
    const text = shown.map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`).join('\n');
    navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => {});
  };

  const filters: Array<[Filter, string]> = [
    ['all', t('uiTools.logsAll')], ['command', t('uiTools.logsCommands')], ['error', t('uiTools.logsErrors')],
    ['warn', t('uiTools.logsWarnings')], ['info', t('uiTools.logsInfo')],
  ];

  return (
    <div className="flex h-56 shrink-0 flex-col border-t border-white/[0.08] rc-bg-chrome" dir="rtl" role="region" aria-label={t('uiTools.logsTitle')}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-white/[0.06] px-3">
        <Terminal size={14} strokeWidth={1.5} className="text-sky-400" />
        <span className="text-[12.5px] text-zinc-200">{t('uiTools.logsTitle')}</span>
        <span className="text-[11.5px] text-zinc-600">{t('uiTools.logsEvents', { count: shown.length })}</span>
        <div className="mx-2 flex rounded-md bg-white/[0.05] p-0.5">
          {filters.map(([id, label]) => (
            <button key={id} onClick={() => setFilter(id)} aria-pressed={filter === id} className={`rounded px-2 py-0.5 text-[11.5px] transition-colors ${filter === id ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'}`}>{label}</button>
          ))}
        </div>
        <div className="flex-1" />
        <button onClick={copy} title={t('uiTools.logsCopy')} className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100">
          {copied ? <Check size={13} className="text-sky-400" /> : <Copy size={13} strokeWidth={1.5} />}{copied ? t('uiTools.logsCopied') : t('uiTools.logsCopy')}
        </button>
        <button onClick={onClear} title={t('uiTools.logsClear')} aria-label={t('uiTools.logsClear')} className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"><Trash2 size={14} strokeWidth={1.5} /></button>
        <button onClick={onClose} aria-label={t('uiTools.close')} className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100"><X size={15} /></button>
      </div>
      <div
        ref={bodyRef}
        dir="ltr"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}
        className="min-h-0 flex-1 select-text overflow-auto px-3 py-2 text-[11.5px] leading-relaxed"
      >
        {shown.length === 0 && <div className="py-8 text-center font-sans text-[13px] text-zinc-600">{t('uiTools.logsEmpty')}</div>}
        {shown.map((l) => (
          <div key={l.id} className="flex items-start gap-2">
            <span className="shrink-0 text-[10.5px] text-zinc-600">{l.timestamp}</span>
            <span className={`shrink-0 rounded px-1 text-[9.5px] font-bold uppercase ${LEVEL_STYLE[l.level]}`}>{l.level}</span>
            <span dir="auto" className={`min-w-0 flex-1 break-all text-start ${l.level === 'command' ? 'font-mono' : ''} ${l.level === 'error' ? 'text-red-300' : l.level === 'command' ? 'text-sky-200/90' : 'text-zinc-400'}`}>{l.message}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </div>
  );
};
export default LogsDrawer;
