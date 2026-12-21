import React, { useEffect, useMemo, useState } from 'react';
import { Check, Cloud, Layers, Loader2, X } from 'lucide-react';
import type { RemoteInfo, RemoteStorageInfo } from '../../types';
import { useTranslation } from '../../i18n/context';
import { formatBytes } from '../../lib/utils';
import { isLocalRemote } from '../lib/paths';
import { backend } from '../lib/backend';

/** keeps "11.1 TB" in reading order inside a right-to-left sentence */
const iso = (v: string) => `\u2066${v}\u2069`;

const POLICIES = [
  { id: 'mfs', label: 'polMfs', hint: 'polMfsHint', recommended: true },
  { id: 'lus', label: 'polLus', hint: 'polLusHint' },
  { id: 'ff', label: 'polFf', hint: 'polFfHint' },
  { id: 'all', label: 'polAll', hint: 'polAllHint' },
] as const;

export interface UnionWizardProps {
  remotes: RemoteInfo[];
  onClose: () => void;
  onCreated: (name: string) => void;
  onOpenAccounts: () => void;
  onToast: (message: string, kind?: 'ok' | 'error') => void;
}

export const UnionWizard = ({ remotes, onClose, onCreated, onOpenAccounts, onToast }: UnionWizardProps) => {
  const { t } = useTranslation();
  const cloud = useMemo(() => remotes.filter((r) => !(r.isLocal || isLocalRemote(r.name)) && !(r.isUnion || r.type === 'union')), [remotes]);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [policy, setPolicy] = useState<(typeof POLICIES)[number]['id']>('mfs');
  const [space, setSpace] = useState<Record<string, RemoteStorageInfo>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  useEffect(() => {
    let alive = true;
    cloud.forEach((r) => {
      backend.getStorageUsage(r.name).then((s) => { if (alive) setSpace((p) => ({ ...p, [r.name]: s })); }).catch(() => {});
    });
    return () => { alive = false; };
  }, [cloud]);

  const nameValid = /^[A-Za-z0-9_-]+$/.test(name);
  const taken = remotes.some((r) => r.name.toLowerCase() === name.toLowerCase());
  const canCreate = nameValid && !taken && picked.length >= 2 && !busy;

  const combined = picked.reduce((acc, n) => {
    const s = space[n];
    if (s && s.total > 0) { acc.total += s.total; acc.free += s.free; }
    return acc;
  }, { total: 0, free: 0 });

  const toggle = (n: string) => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));

  const create = async () => {
    if (!canCreate) return;
    setBusy(true);
    try {
      await backend.createUnionRemote(name, picked, policy);
      onToast(t('uiTools.unionCreated', { name }));
      onCreated(name);
      onClose();
    } catch {
      onToast(t('uiTools.unionFailed'), 'error');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim/55 backdrop-blur-sm" dir="rtl" onMouseDown={() => !busy && onClose()}>
      <div
        role="dialog"
        aria-label={t('uiTools.unionTitle')}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-[600px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-white/10 bg-modal/95 text-zinc-200 shadow-2xl backdrop-blur-xl"
      >
        <div className="flex items-start gap-3 border-b border-white/[0.08] p-5">
          <span className="mt-0.5 text-sky-400"><Layers size={20} strokeWidth={1.5} /></span>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium text-white">{t('uiTools.unionTitle')}</div>
            <div className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">{t('uiTools.unionIntro')}</div>
          </div>
          <button onClick={onClose} disabled={busy} aria-label={t('uiTools.close')} className="rounded-md p-1.5 text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"><X size={16} /></button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <label className="block">
            <span className="mb-1.5 block text-[12px] font-semibold text-zinc-400">1. {t('uiTools.unionName')}</span>
            <input
              dir="ltr" value={name} placeholder="all_drives" disabled={busy}
              onChange={(e) => setName(e.target.value.replace(/\s+/g, '_'))}
              className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-1.5 text-[13px] text-zinc-100 outline-none focus:border-sky-400/60"
            />
            <span className={`mt-1 block text-[11.5px] ${name && (!nameValid || taken) ? 'text-red-300' : 'text-zinc-600'}`}>
              {taken ? t('uiTools.unionExists') : t('uiTools.unionNameHint')}
            </span>
          </label>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-[12px] font-semibold text-zinc-400">
              <span>2. {t('uiTools.unionPick')}</span>
              {cloud.length >= 2 && <span className="font-normal text-sky-300/80">{t('uiTools.unionPicked', { count: picked.length, total: cloud.length })}</span>}
            </div>
            {cloud.length < 2 ? (
              <div className="rounded-lg border border-white/10 bg-white/[0.03] p-4 text-center text-[13px] text-zinc-400">
                {t('uiTools.unionNeedTwo')}
                <div className="mt-3">
                  <button onClick={() => { onClose(); onOpenAccounts(); }} className="rounded-md bg-sky-500/90 px-3.5 py-1.5 text-[13px] text-onaccent hover:bg-sky-500">{t('uiTools.unionGoAccounts')}</button>
                </div>
              </div>
            ) : (
              <div className="grid max-h-52 grid-cols-2 gap-2 overflow-y-auto">
                {cloud.map((r) => {
                  const on = picked.includes(r.name);
                  const s = space[r.name];
                  return (
                    <button
                      key={r.name} onClick={() => toggle(r.name)} disabled={busy} aria-pressed={on}
                      className={`flex items-center gap-2.5 rounded-lg border p-2.5 text-start transition-colors ${on ? 'border-sky-400/50 bg-sky-500/15' : 'border-white/10 hover:bg-white/[0.04]'}`}
                    >
                      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-sky-400 bg-sky-400 text-black' : 'border-zinc-600'}`}>{on && <Check size={12} strokeWidth={3} />}</span>
                      <Cloud size={15} strokeWidth={1.5} className="shrink-0 text-zinc-400" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px]">{r.name}</span>
                        <span className="block text-start text-[10.5px] text-zinc-500"><bdi dir="ltr" className="font-mono">{r.type}</bdi>{s && s.total > 0 ? <bdi dir="auto"> · {t('uiSidebar.free', { size: formatBytes(s.free, 1) })}</bdi> : null}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            {picked.length >= 2 && combined.total > 0 && (
              <div dir="auto" className="mt-2 rounded-md bg-sky-500/10 px-3 py-2 text-[12.5px] text-sky-200">
                {t('uiTools.unionCombined', { free: iso(formatBytes(combined.free, 1)), total: iso(formatBytes(combined.total, 1)) })}
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 text-[12px] font-semibold text-zinc-400">3. {t('uiTools.unionPolicy')}</div>
            <div className="grid grid-cols-2 gap-2">
              {POLICIES.map((p) => (
                <button
                  key={p.id} onClick={() => setPolicy(p.id)} disabled={busy} aria-pressed={policy === p.id}
                  className={`rounded-lg border p-2.5 text-start transition-colors ${policy === p.id ? 'border-sky-400/50 bg-sky-500/15' : 'border-white/10 hover:bg-white/[0.04]'}`}
                >
                  <span className="flex items-center gap-2 text-[13px]">
                    {t(`uiTools.${p.label}`)}
                    {'recommended' in p && p.recommended && <span className="rounded bg-sky-500/25 px-1.5 text-[10px] text-sky-200">★</span>}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-snug text-zinc-500">{t(`uiTools.${p.hint}`)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-start gap-2 border-t border-white/[0.08] p-4">
          <button onClick={create} disabled={!canCreate} className="flex items-center gap-2 rounded-md bg-sky-500/90 px-4 py-1.5 text-[13px] text-onaccent transition-colors hover:bg-sky-500 disabled:opacity-40">
            {busy && <Loader2 size={14} className="animate-spin" />}{busy ? t('uiTools.unionCreating') : t('uiTools.unionCreate')}
          </button>
          <button onClick={onClose} disabled={busy} className="rounded-md px-3.5 py-1.5 text-[13px] text-zinc-300 hover:bg-white/[0.07]">{t('browser.cancel')}</button>
        </div>
      </div>
    </div>
  );
};
export default UnionWizard;
