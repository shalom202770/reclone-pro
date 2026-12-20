import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Loader2, X } from 'lucide-react';
import type { RcloneItem } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes } from '../../lib/utils';
import { ConfirmDialog } from './Dialogs';
import { FileIcon } from './FileIcon';

const Shell = ({ title, width = 520, onClose, children, footer }: {
  title: string; width?: number; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode;
}) => {
  const { t } = useTranslation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim/55 backdrop-blur-sm" dir="rtl" onMouseDown={onClose}>
      <div
        role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()} style={{ width }}
        className="flex max-h-[86vh] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-white/10 bg-modal/95 text-zinc-200 shadow-2xl backdrop-blur-xl"
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex-1 text-[15px] font-medium text-white">{title}</div>
          <button onClick={onClose} aria-label={t('uiTools.close')} className="rounded-md p-1.5 text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"><X size={16} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex justify-start gap-2 border-t border-white/[0.08] p-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
};

const inputCls = 'w-full rounded-md border border-white/10 bg-black/30 px-3 py-1.5 text-[13px] text-zinc-100 outline-none focus:border-sky-400/60';
const primary = 'rounded-md bg-sky-500/90 px-4 py-1.5 text-[13px] text-onaccent transition-colors hover:bg-sky-500 disabled:opacity-40';
const ghost = 'rounded-md px-3.5 py-1.5 text-[13px] text-zinc-300 hover:bg-white/[0.07]';

// ---------------------------------------------------------------- info ----
export const InfoModal = ({ remote, item, onClose }: { remote: string; item: RcloneItem; onClose: () => void }) => {
  const { t } = useTranslation();
  const [meta, setMeta] = useState<any>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    window.electronAPI!.getFileMetadata(item.Path, remote)
      .then((r) => { if (!alive) return; if (r.success && r.metadata) setMeta(r.metadata); else setError(true); })
      .catch(() => alive && setError(true));
    return () => { alive = false; };
  }, [remote, item.Path]);

  const date = (v: any) => { if (!v) return null; const d = new Date(v); return isNaN(d.getTime()) ? null : d.toLocaleString('he-IL', { dateStyle: 'medium', timeStyle: 'short' }); };
  const rows: Array<[string, React.ReactNode, boolean?]> = meta ? [
    [t('uiFiles.path'), `${remote}:${item.Path}`, true],
    [t('uiFiles.kind'), item.IsDir ? t('browser.folder') : t('browser.file')],
    [t('uiFiles.size'), `${formatBytes(meta.size ?? item.Size, 2)} (${(meta.size ?? item.Size).toLocaleString('en-US')} B)`, true],
    ...(item.IsDir ? [[t('uiFiles.contents'), t('uiFiles.contentsValue', { files: meta.fileCount ?? 0, dirs: meta.dirCount ?? 0 })] as [string, React.ReactNode]] : []),
    [t('uiFiles.created'), date(meta.created) ?? '--'],
    [t('uiFiles.modified'), date(meta.modified) ?? date(item.ModTime) ?? '--'],
    [t('uiFiles.accessed'), date(meta.accessed) ?? '--'],
    [t('uiFiles.permissions'), meta.permissions ?? '--', true],
  ] : [];

  return (
    <Shell title={t('uiFiles.infoTitle')} onClose={onClose}>
      <div className="mb-4 flex items-center gap-3">
        <FileIcon name={item.Name} isDir={item.IsDir} size={28} />
        <span dir="auto" className="min-w-0 break-words text-[15px] text-white">{item.Name}</span>
      </div>
      {!meta && !error && <div className="flex items-center gap-2 text-[13px] text-zinc-500"><Loader2 size={14} className="animate-spin" />{t('uiFiles.loadingInfo')}</div>}
      {error && <div className="text-[13px] text-red-300">{t('uiFiles.infoFailed')}</div>}
      {rows.map(([k, v, ltr]) => (
        <div key={k} className="flex gap-4 border-b border-white/[0.05] py-2 text-[13px]">
          <span className="w-24 shrink-0 text-zinc-500">{k}</span>
          <span dir={ltr ? 'ltr' : 'auto'} className={`min-w-0 flex-1 break-all text-start ${ltr ? 'font-mono text-[12px]' : ''}`}>{v}</span>
        </div>
      ))}
    </Shell>
  );
};

// ------------------------------------------------------------ checksum ----
const HashRow = ({ label, value, expected }: { label: string; value: string | null; expected: string }) => {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const e = expected.trim().toLowerCase();
  const verdict = value && e ? (value.toLowerCase() === e ? 'match' : null) : null;
  return (
    <div className="mb-3">
      <div className="mb-1 flex items-center justify-between text-[12px] text-zinc-400">
        <span>{label}</span>
        {value && (
          <button onClick={() => navigator.clipboard.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })} className="flex items-center gap-1.5 text-zinc-400 hover:text-zinc-100">
            {copied ? <Check size={12} className="text-sky-400" /> : <Copy size={12} />}{copied ? t('uiFiles.copied') : t('uiFiles.copy')}
          </button>
        )}
      </div>
      <div dir="ltr" className={`rounded-md border bg-black/30 px-3 py-2 text-start font-mono text-[11.5px] break-all ${verdict ? 'border-sky-400/50' : 'border-white/10'}`}>
        {value ?? <span className="flex items-center gap-2 font-sans text-zinc-500"><Loader2 size={12} className="animate-spin" />{t('uiFiles.computing')}</span>}
      </div>
    </div>
  );
};

export const ChecksumModal = ({ remote, item, onClose }: { remote: string; item: RcloneItem; onClose: () => void }) => {
  const { t } = useTranslation();
  const [md5, setMd5] = useState<string | null>(null);
  const [sha, setSha] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [expected, setExpected] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      for (const [alg, set] of [['md5', setMd5], ['sha256', setSha]] as const) {
        const r = await window.electronAPI!.getChecksum(item.Path, alg, remote).catch(() => null);
        if (!alive) return;
        if (r?.success && r.hash) set(r.hash); else { setFailed(true); return; }
      }
    })();
    return () => { alive = false; };
  }, [remote, item.Path]);

  const e = expected.trim().toLowerCase();
  const found = e && (md5?.toLowerCase() === e || sha?.toLowerCase() === e);
  return (
    <Shell title={t('uiFiles.checksumTitle')} onClose={onClose}>
      <div dir="auto" className="mb-4 truncate text-[13px] text-zinc-400">{item.Name}</div>
      {failed && <div className="mb-3 text-[13px] text-red-300">{t('uiFiles.infoFailed')}</div>}
      <HashRow label="MD5" value={md5} expected={expected} />
      <HashRow label="SHA-256" value={sha} expected={expected} />
      <input dir="ltr" value={expected} onChange={(ev) => setExpected(ev.target.value)} placeholder={t('uiFiles.expected')} className={`${inputCls} font-mono text-[12px]`} />
      {e && md5 && sha && <div className={`mt-2 text-[13px] ${found ? 'text-sky-300' : 'text-red-300'}`}>{found ? t('uiFiles.match') : t('uiFiles.noMatch')}</div>}
    </Shell>
  );
};

// -------------------------------------------------------- batch rename ----
export const BatchRenameModal = ({ items, existingNames, onApply, onClose }: {
  items: RcloneItem[]; existingNames: Set<string>; onApply: (renames: Array<{ item: RcloneItem; newName: string }>) => Promise<void>; onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'sequence' | 'replace'>('sequence');
  const [prefix, setPrefix] = useState('Item_');
  const [start, setStart] = useState(1);
  const [find, setFind] = useState('');
  const [repl, setRepl] = useState('');
  const [busy, setBusy] = useState(false);

  const plan = useMemo(() => {
    const pad = String(start + items.length - 1).length;
    const rows = items.map((item, i) => {
      const dot = item.IsDir ? -1 : item.Name.lastIndexOf('.');
      const ext = dot > 0 ? item.Name.slice(dot) : '';
      const newName = mode === 'sequence' ? `${prefix}${String(start + i).padStart(pad, '0')}${ext}` : (find ? item.Name.split(find).join(repl) : item.Name);
      return { item, newName };
    });
    const own = new Set(items.map((i) => i.Name));
    const seen = new Set<string>();
    let bad = false;
    for (const r of rows) {
      if (r.newName === r.item.Name) continue;
      if (!r.newName.trim() || /[\\/]/.test(r.newName) || seen.has(r.newName) || (existingNames.has(r.newName) && !own.has(r.newName))) bad = true;
      seen.add(r.newName);
    }
    return { rows, bad, changed: rows.filter((r) => r.newName !== r.item.Name) };
  }, [items, mode, prefix, start, find, repl, existingNames]);

  const apply = async () => { setBusy(true); try { await onApply(plan.changed); } finally { setBusy(false); } };

  return (
    <Shell
      title={t('uiFiles.batchTitle')} width={600} onClose={onClose}
      footer={<><button onClick={apply} disabled={busy || plan.bad || plan.changed.length === 0} className={`${primary} flex items-center gap-2`}>{busy && <Loader2 size={14} className="animate-spin" />}{t('uiFiles.apply')} ({plan.changed.length})</button><button onClick={onClose} disabled={busy} className={ghost}>{t('browser.cancel')}</button></>}
    >
      <div className="mb-4 inline-flex rounded-lg bg-white/[0.05] p-0.5">
        {(['sequence', 'replace'] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m} className={`rounded-md px-4 py-1.5 text-[13px] ${mode === m ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-zinc-200'}`}>
            {m === 'sequence' ? t('uiFiles.modeSequence') : t('uiFiles.modeReplace')}
          </button>
        ))}
      </div>
      {mode === 'sequence' ? (
        <div className="mb-4 grid grid-cols-2 gap-3">
          <label className="text-[12px] text-zinc-400">{t('uiFiles.prefix')}<input dir="auto" value={prefix} onChange={(e) => setPrefix(e.target.value)} className={`${inputCls} mt-1`} /></label>
          <label className="text-[12px] text-zinc-400">{t('uiFiles.startNumber')}<input dir="ltr" type="number" min={0} value={start} onChange={(e) => setStart(Math.max(0, Number(e.target.value) || 0))} className={`${inputCls} mt-1`} /></label>
        </div>
      ) : (
        <div className="mb-4 grid grid-cols-2 gap-3">
          <label className="text-[12px] text-zinc-400">{t('uiFiles.find')}<input dir="auto" value={find} onChange={(e) => setFind(e.target.value)} className={`${inputCls} mt-1`} /></label>
          <label className="text-[12px] text-zinc-400">{t('uiFiles.replaceWith')}<input dir="auto" value={repl} onChange={(e) => setRepl(e.target.value)} className={`${inputCls} mt-1`} /></label>
        </div>
      )}
      <div className="mb-1 text-[11px] font-semibold text-zinc-500">{t('uiFiles.preview')}</div>
      <div className="max-h-56 divide-y divide-white/[0.04] overflow-auto rounded-lg border border-white/[0.08] bg-black/20">
        {plan.rows.map(({ item, newName }) => (
          <div key={item.Path} className="flex items-center gap-2 px-3 py-1.5 text-[12.5px]">
            <span dir="auto" className="min-w-0 flex-1 truncate text-zinc-500">{item.Name}</span>
            <span className="text-zinc-600">←</span>
            <span dir="auto" className={`min-w-0 flex-1 truncate ${newName === item.Name ? 'text-zinc-600' : 'text-sky-200'}`}>{newName}</span>
          </div>
        ))}
      </div>
      {plan.bad && <div className="mt-2 text-[12.5px] text-red-300">{t('uiFiles.conflict')}</div>}
    </Shell>
  );
};

// ---------------------------------------------------------- duplicates ----
type Group = { hash: string; size: number; files: string[] };

export const DuplicatesModal = ({ remote, dir, onDelete, onClose }: {
  remote: string; dir: string; onDelete: (paths: string[]) => Promise<void>; onClose: () => void;
}) => {
  const { t } = useTranslation();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [error, setError] = useState(false);
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    window.electronAPI!.findDuplicates(dir, remote)
      .then((r) => { if (!alive) return; if (r.success) setGroups(r.duplicates || []); else setError(true); })
      .catch(() => alive && setError(true));
    return () => { alive = false; };
  }, [remote, dir]);

  const keepFirst = () => setMarked(new Set((groups || []).flatMap((g) => g.files.slice(1))));
  const toggle = (p: string) => setMarked((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });
  const saved = (groups || []).reduce((sum, g) => sum + g.size * g.files.filter((f) => marked.has(f)).length, 0);
  // a group must never lose every copy
  const unsafe = (groups || []).some((g) => g.files.every((f) => marked.has(f)));

  const del = async () => { setConfirm(false); setBusy(true); try { await onDelete([...marked]); } finally { setBusy(false); } };

  return (
    <Shell
      title={t('uiFiles.dupTitle')} width={680} onClose={onClose}
      footer={groups && groups.length > 0 ? (
        <>
          <button onClick={() => setConfirm(true)} disabled={busy || marked.size === 0 || unsafe} className={`${primary} flex items-center gap-2`}>{busy && <Loader2 size={14} className="animate-spin" />}{t('uiFiles.dupDelete', { count: marked.size })}</button>
          <button onClick={keepFirst} disabled={busy} className={ghost}>{t('uiFiles.dupKeepFirst')}</button>
          {marked.size > 0 && <span dir="auto" className="self-center text-[12px] text-zinc-500">{t('uiFiles.dupSaved', { size: formatBytes(saved, 1) })}</span>}
        </>
      ) : undefined}
    >
      <div dir="ltr" className="mb-3 truncate text-start font-mono text-[11.5px] text-zinc-500">{remote}:{dir}</div>
      {!groups && !error && <div className="flex items-center gap-2 py-6 text-[13px] text-zinc-400"><Loader2 size={15} className="animate-spin" />{t('uiFiles.dupScanning')}</div>}
      {error && <div className="text-[13px] text-red-300">{t('uiFiles.infoFailed')}</div>}
      {groups && groups.length === 0 && <div className="py-8 text-center text-[13px] text-zinc-400">{t('uiFiles.dupNone')}</div>}
      {groups && groups.length > 0 && <div className="mb-3 text-[12.5px] text-zinc-400">{t('uiFiles.dupGroups', { count: groups.length })}</div>}
      {groups?.map((g) => (
        <div key={g.hash} className="mb-3 rounded-lg border border-white/[0.08] bg-black/20">
          <div dir="ltr" className="border-b border-white/[0.05] px-3 py-1.5 text-start font-mono text-[11px] text-zinc-500">{formatBytes(g.size, 1)} × {g.files.length}</div>
          {g.files.map((f) => (
            <label key={f} className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[12.5px] hover:bg-white/[0.03]">
              <input type="checkbox" checked={marked.has(f)} onChange={() => toggle(f)} className="h-4 w-4 shrink-0 accent-sky-400" />
              <span dir="ltr" className="min-w-0 flex-1 truncate text-start font-mono text-[11.5px]" title={f}>{f.startsWith(dir) ? f.slice(dir.length).replace(/^[\\/]/, '') || f : f}</span>
            </label>
          ))}
        </div>
      ))}
      {!!groups?.length && <div className="text-[11.5px] text-zinc-600">{t('uiFiles.dupHint')}</div>}
      {confirm && <ConfirmDialog danger title={t('browser.delete')} message={t('uiFiles.dupConfirm', { count: marked.size })} confirmLabel={t('browser.delete')} cancelLabel={t('browser.cancel')} onConfirm={del} onClose={() => setConfirm(false)} />}
    </Shell>
  );
};
