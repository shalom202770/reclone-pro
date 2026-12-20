import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, Copy, X } from 'lucide-react';
import type { RcloneItem } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes } from '../../lib/utils';
import { FileIcon } from './FileIcon';
import { ConfirmDialog } from './Dialogs';

export interface CompareSide { remote: string; dir: string; items: RcloneItem[] }

export interface CompareModalProps {
  a: CompareSide;
  b: CompareSide;
  /** copy these items from one side to the other (overwrites same-named files) */
  onCopy: (from: 'a' | 'b', items: RcloneItem[]) => void;
  onClose: () => void;
}

const label = (s: CompareSide) => `${s.remote}:${s.dir || '/'}`;
const fmtDate = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? '--' : d.toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }); };

const Row = ({ item, extra }: { item: RcloneItem; extra?: React.ReactNode }) => (
  <div className="flex items-center gap-2.5 px-3 py-1.5 text-[13px]">
    <FileIcon name={item.Name} isDir={item.IsDir} size={15} />
    <span dir="auto" className="min-w-0 flex-1 truncate">{item.Name}</span>
    {extra}
    <span dir="ltr" className="w-20 shrink-0 text-end font-mono text-[11.5px] text-zinc-500">{item.IsDir ? '--' : formatBytes(item.Size, 1)}</span>
  </div>
);

export const CompareModal = ({ a, b, onCopy, onClose }: CompareModalProps) => {
  const { t } = useTranslation();
  const [confirm, setConfirm] = useState<null | { from: 'a' | 'b'; items: RcloneItem[] }>(null);

  const cmp = useMemo(() => {
    const am = new Map(a.items.map((i) => [i.Name, i]));
    const bm = new Map(b.items.map((i) => [i.Name, i]));
    const onlyA: RcloneItem[] = []; const onlyB: RcloneItem[] = [];
    const diff: Array<{ a: RcloneItem; b: RcloneItem; newer: 'a' | 'b' | null }> = [];
    let same = 0;
    am.forEach((ai, name) => {
      const bi = bm.get(name);
      if (!bi) { onlyA.push(ai); return; }
      const kind = ai.IsDir !== bi.IsDir;
      const sizeDiff = !ai.IsDir && ai.Size !== bi.Size;
      const dt = new Date(ai.ModTime).getTime() - new Date(bi.ModTime).getTime();
      const timeDiff = !ai.IsDir && Math.abs(dt) > 2000;
      if (kind || sizeDiff || timeDiff) diff.push({ a: ai, b: bi, newer: kind || Math.abs(dt) <= 2000 ? null : dt > 0 ? 'a' : 'b' });
      else same++;
    });
    bm.forEach((bi, name) => { if (!am.has(name)) onlyB.push(bi); });
    return { onlyA, onlyB, diff, same };
  }, [a.items, b.items]);

  const nothing = cmp.onlyA.length === 0 && cmp.onlyB.length === 0 && cmp.diff.length === 0;
  const sideName = (k: 'a' | 'b') => label(k === 'a' ? a : b);
  const newerToB = cmp.diff.filter((d) => d.newer === 'a').map((d) => d.a);
  const newerToA = cmp.diff.filter((d) => d.newer === 'b').map((d) => d.b);

  const Section = ({ title, count, children, action }: { title: string; count: number; children: React.ReactNode; action?: React.ReactNode }) => (
    <div className="mb-4">
      <div className="mb-1 flex items-center justify-between gap-3">
        <span className="min-w-0 truncate text-[12.5px] font-semibold text-zinc-300" dir="auto">{title} <span className="font-normal text-zinc-500">({count})</span></span>
        <div className="flex shrink-0 gap-1.5">{action}</div>
      </div>
      <div className="divide-y divide-white/[0.04] rounded-lg border border-white/[0.08] bg-black/20">{children}</div>
    </div>
  );

  const actionBtn = (text: string, fn: () => void) => (
    <button onClick={fn} className="flex items-center gap-1.5 rounded-md bg-sky-500/15 px-2.5 py-1 text-[12px] text-sky-200 transition-colors hover:bg-sky-500/25">
      <Copy size={12} strokeWidth={1.5} />{text}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim/55 backdrop-blur-sm" dir="rtl" onMouseDown={onClose}>
      <div role="dialog" aria-label={t('uiTools.compareTitle')} onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-[760px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-white/10 bg-modal/95 text-zinc-200 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start gap-3 border-b border-white/[0.08] p-5">
          <span className="mt-0.5 text-sky-400"><ArrowLeftRight size={20} strokeWidth={1.5} /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium text-white">{t('uiTools.compareTitle')}</div>
            <div className="mt-1 text-[12px] text-zinc-500">{t('uiTools.compareBetween')}</div>
            <div dir="ltr" className="mt-2 flex flex-col gap-0.5 text-start font-mono text-[11.5px] text-zinc-400">
              <span className="truncate">A · {label(a)}</span><span className="truncate">B · {label(b)}</span>
            </div>
          </div>
          <button onClick={onClose} aria-label={t('uiTools.close')} className="rounded-md p-1.5 text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"><X size={16} /></button>
        </div>

        <div className="grid grid-cols-4 gap-2 border-b border-white/[0.06] p-4">
          {([
            [t('uiTools.onlyIn', { side: 'A' }), cmp.onlyA.length], [t('uiTools.onlyIn', { side: 'B' }), cmp.onlyB.length],
            [t('uiTools.different'), cmp.diff.length], [t('uiTools.identical'), cmp.same],
          ] as const).map(([name, n]) => (
            <div key={name} className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-2.5 text-center">
              <div dir="ltr" className="font-mono text-[18px] text-white">{n}</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">{name}</div>
            </div>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {nothing && (
            <div className="flex flex-col items-center gap-2 py-10 text-[13px] text-zinc-400"><CheckCircle2 size={26} strokeWidth={1.5} className="text-sky-400" />{t('uiTools.noDifferences')}</div>
          )}
          {cmp.onlyA.length > 0 && (
            <Section title={t('uiTools.onlyIn', { side: `A (${label(a)})` })} count={cmp.onlyA.length} action={actionBtn(t('uiTools.copyAllTo', { side: 'B' }), () => { onCopy('a', cmp.onlyA); onClose(); })}>
              {cmp.onlyA.map((i) => <Row key={i.Path} item={i} />)}
            </Section>
          )}
          {cmp.onlyB.length > 0 && (
            <Section title={t('uiTools.onlyIn', { side: `B (${label(b)})` })} count={cmp.onlyB.length} action={actionBtn(t('uiTools.copyAllTo', { side: 'A' }), () => { onCopy('b', cmp.onlyB); onClose(); })}>
              {cmp.onlyB.map((i) => <Row key={i.Path} item={i} />)}
            </Section>
          )}
          {cmp.diff.length > 0 && (
            <Section
              title={t('uiTools.different')} count={cmp.diff.length}
              action={<>
                {newerToB.length > 0 && actionBtn(`${t('uiTools.updateOlder')} → B (${newerToB.length})`, () => setConfirm({ from: 'a', items: newerToB }))}
                {newerToA.length > 0 && actionBtn(`${t('uiTools.updateOlder')} → A (${newerToA.length})`, () => setConfirm({ from: 'b', items: newerToA }))}
              </>}
            >
              {cmp.diff.map((d) => (
                <div key={d.a.Path} className="px-3 py-1.5 text-[13px]">
                  <div className="flex items-center gap-2.5"><FileIcon name={d.a.Name} isDir={d.a.IsDir} size={15} /><span dir="auto" className="min-w-0 flex-1 truncate">{d.a.Name}</span>
                    {d.newer && <span className="shrink-0 rounded bg-white/[0.07] px-1.5 text-[10.5px] text-zinc-400">{t('uiTools.newerIn', { side: d.newer.toUpperCase() })}</span>}</div>
                  <div dir="ltr" className="mt-0.5 flex gap-6 ps-[26px] text-start font-mono text-[11px] text-zinc-500">
                    <span>A {d.a.IsDir ? '--' : formatBytes(d.a.Size, 1)} · {fmtDate(d.a.ModTime)}</span><span>B {d.b.IsDir ? '--' : formatBytes(d.b.Size, 1)} · {fmtDate(d.b.ModTime)}</span>
                  </div>
                </div>
              ))}
            </Section>
          )}
          {(a.items.some((i) => i.IsDir) || b.items.some((i) => i.IsDir)) && <div className="text-[11.5px] text-zinc-600">{t('uiTools.dirsByName')}</div>}
        </div>
      </div>
      {confirm && (
        <ConfirmDialog
          danger title={t('uiTools.updateOlder')} message={t('uiTools.updateOlderConfirm', { count: confirm.items.length })}
          confirmLabel={t('browser.confirm')} cancelLabel={t('browser.cancel')}
          onConfirm={() => { onCopy(confirm.from, confirm.items); setConfirm(null); onClose(); }} onClose={() => setConfirm(null)}
        />
      )}
    </div>
  );
};
export default CompareModal;
