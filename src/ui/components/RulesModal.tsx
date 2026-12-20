import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Pencil, Play, Plus, Trash2, Workflow, X } from 'lucide-react';
import type { RemoteInfo, SyncPreview } from '../../types';
import { useTranslation } from '../../i18n/context';
import { isLocalRemote } from '../lib/paths';
import { loadPerfSettings } from '../lib/appSettings';
import { deleteRule, nextRunAt, Rule, RuleMode, RuleSchedule, runRule, setRuleEnabled, upsertRule, useRules } from '../lib/rules';
import { ConfirmDialog } from './Dialogs';
import { PreviewList, SyncSide } from './SyncModal';

const EVERY = [15, 30, 60, 180, 360, 720, 1440];
const where = (s: { remote: string; path: string }) => (isLocalRemote(s.remote) ? s.path || '~' : `${s.remote}:${s.path}`);
const inputCls = 'rounded-md border border-white/10 bg-transparent px-2.5 py-1.5 text-[13px] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-sky-400/60';
const seg = (on: boolean) => `rounded px-3 py-1 text-[12.5px] transition-colors ${on ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-100'}`;

const blank = (panes: [SyncSide, SyncSide]): Rule => ({
  id: `rule-${Date.now()}`, name: '', enabled: true,
  src: { remote: panes[0].remote, path: panes[0].dir }, dst: { remote: panes[1].remote, path: panes[1].dir },
  mode: 'update', filters: { include: [], minAgeDays: 0 }, schedule: { kind: 'every', minutes: 60 },
});

/** Everything that changes what a run does: a check is only valid for exactly these settings. */
const fingerprint = (r: Rule) => JSON.stringify([r.src, r.dst, r.mode, r.filters]);

/**
 * Automatic transfers: a list of rules, and an editor. A rule can only be saved after a check (dry run) of its
 * current settings, so the person sees what it will do before it runs on its own.
 */
export const RulesModal = ({ remotes, panes, onClose, onToast }: {
  remotes: RemoteInfo[];
  /** current folders of the two panes, to fill source / target quickly */
  panes: [SyncSide, SyncSide];
  onClose: () => void;
  onToast: (msg: string, kind?: 'ok' | 'error') => void;
}) => {
  const { t } = useTranslation();
  const rules = useRules();
  const [edit, setEdit] = useState<Rule | null>(null);
  const [toDelete, setToDelete] = useState<Rule | null>(null);
  const [, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !toDelete) { e.stopPropagation(); if (edit) setEdit(null); else onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, edit, toDelete]);

  const when = (ms: number) => {
    const d = Math.round((ms - Date.now()) / 60_000);
    if (Math.abs(d) < 1) return t('rules.now');
    const abs = Math.abs(d);
    const txt = abs < 60 ? t('rules.minutes', { n: abs }) : abs < 1440 ? t('rules.hours', { n: Math.round(abs / 60) }) : t('rules.days', { n: Math.round(abs / 1440) });
    return d > 0 ? t('rules.inTime', { time: txt }) : t('rules.ago', { time: txt });
  };
  const scheduleText = (s: RuleSchedule) => (s.kind === 'daily' ? t('rules.dailyAt', { at: s.at }) : t('rules.everyLabel', { label: t(`rules.every_${s.minutes}`) }));

  return createPortal(
    <>
      <div className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim/55" dir="rtl" onMouseDown={onClose}>
        <div role="dialog" aria-modal="true" aria-label={t('rules.title')} onMouseDown={(e) => e.stopPropagation()}
          className="flex max-h-[88vh] w-[720px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-white/10 bg-modal text-zinc-200 shadow-[0_24px_70px_rgba(0,0,0,0.45)]">
          <div className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-4">
            {edit
              ? <button onClick={() => setEdit(null)} aria-label={t('rules.back')} title={t('rules.back')} className="rounded p-1 text-zinc-400 hover:text-zinc-100"><ArrowLeft size={16} className="rotate-180" /></button>
              : <Workflow size={19} strokeWidth={1.5} className="text-sky-400" />}
            <div className="flex-1 text-[15px] font-medium text-white">{edit ? (rules.some((r) => r.id === edit.id) ? t('rules.editTitle') : t('rules.newTitle')) : t('rules.title')}</div>
            <button onClick={onClose} aria-label={t('preview.close')} className="rounded p-1 text-zinc-500 hover:text-zinc-200"><X size={16} /></button>
          </div>

          {edit
            ? <Editor key={edit.id} rule={edit} existing={rules.some((x) => x.id === edit.id)} remotes={remotes} panes={panes} onSaved={(r) => { upsertRule(r); setEdit(null); onToast(t('rules.saved')); }} onCancel={() => setEdit(null)} />
            : (
              <>
                <div className="min-h-[160px] flex-1 overflow-y-auto">
                  {rules.length === 0 && <div className="px-8 py-10 text-center text-[13px] leading-relaxed text-zinc-500">{t('rules.empty')}</div>}
                  {rules.map((r) => (
                    <div key={r.id} className="flex items-center gap-3 border-b border-white/[0.06] px-5 py-3">
                      <button role="switch" aria-checked={r.enabled} aria-label={t('rules.enabled')} title={t('rules.enabled')} onClick={() => setRuleEnabled(r.id, !r.enabled)}
                        className={`relative h-[18px] w-8 shrink-0 rounded-full transition-colors ${r.enabled ? 'bg-sky-500' : 'bg-white/[0.15]'}`}>
                        <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-neutral-50 transition-all ${r.enabled ? 'start-[16px]' : 'start-[2px]'}`} />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className={`truncate text-[13.5px] ${r.enabled ? 'text-zinc-100' : 'text-zinc-500'}`}>{r.name}</div>
                        <div dir="ltr" className="truncate text-start font-mono text-[11.5px] text-zinc-500">{where(r.src)} → {where(r.dst)}</div>
                        <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11.5px] text-zinc-500">
                          <span>{r.mode === 'move' ? t('rules.modeMove') : t('rules.modeCopy')}</span>
                          <span>{scheduleText(r.schedule)}</span>
                          {r.lastRun && (
                            <span className={r.lastStatus === 'failed' ? 'text-red-300' : ''} title={r.lastError}>
                              {t('rules.lastRun', { when: when(r.lastRun) })}{r.lastStatus ? ` · ${t(`rules.status_${r.lastStatus}`)}` : ''}
                            </span>
                          )}
                          {r.enabled && <span>{t('rules.next', { when: when(Math.max(Date.now(), nextRunAt(r))) })}</span>}
                        </div>
                      </div>
                      <button onClick={() => { runRule(r); onToast(t('rules.started', { name: r.name })); }} title={t('rules.runNow')} aria-label={t('rules.runNow')} className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"><Play size={15} strokeWidth={1.6} /></button>
                      <button onClick={() => setEdit(r)} title={t('rules.edit')} aria-label={t('rules.edit')} className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100"><Pencil size={15} strokeWidth={1.6} /></button>
                      <button onClick={() => setToDelete(r)} title={t('rules.delete')} aria-label={t('rules.delete')} className="rounded-md p-1.5 text-zinc-400 hover:bg-white/[0.07] hover:text-red-300"><Trash2 size={15} strokeWidth={1.6} /></button>
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-3 border-t border-white/[0.08] px-5 py-3">
                  <button onClick={() => setEdit(blank(panes))} className="flex items-center gap-1.5 rounded-md bg-sky-500/90 px-4 py-1.5 text-[13px] text-onaccent hover:bg-sky-500"><Plus size={14} />{t('rules.add')}</button>
                  <span className="text-[11.5px] leading-relaxed text-zinc-500">{t('rules.whileOpen')}</span>
                </div>
              </>
            )}
        </div>
      </div>
      {toDelete && (
        <ConfirmDialog title={t('rules.deleteTitle')} message={t('rules.deleteMessage', { name: toDelete.name })} confirmLabel={t('rules.delete')} cancelLabel={t('browser.cancel')} danger
          onConfirm={() => { deleteRule(toDelete.id); setToDelete(null); }} onClose={() => setToDelete(null)} />
      )}
    </>,
    document.body,
  );
};

const Editor = ({ rule, existing, remotes, panes, onSaved, onCancel }: {
  rule: Rule; existing: boolean; remotes: RemoteInfo[]; panes: [SyncSide, SyncSide]; onSaved: (r: Rule) => void; onCancel: () => void;
}) => {
  const { t } = useTranslation();
  const [r, setR] = useState<Rule>(rule);
  const [patterns, setPatterns] = useState((rule.filters.include ?? []).join(', '));
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const runId = useRef('');

  const current: Rule = useMemo(() => ({
    ...r,
    filters: { include: patterns.split(/[,\n]/).map((p) => p.trim()).filter(Boolean), minAgeDays: Math.max(0, Math.floor(r.filters.minAgeDays || 0)) },
  }), [r, patterns]);
  const fp = fingerprint(current);
  // a saved rule whose source, target, mode and filters did not change was already checked
  const checkedOk = (checkedFor === fp && !!preview && !preview.error) || (existing && !preview && fp === fingerprint(rule));

  useEffect(() => () => { if (runId.current) window.electronAPI?.cancelSyncPreview(runId.current); }, []);

  const check = async () => {
    const api = window.electronAPI; if (!api) return;
    if (runId.current) api.cancelSyncPreview(runId.current);
    const id = `rp${Date.now()}`; runId.current = id;
    setChecking(true); setPreview(null);
    const res = await api.previewSync(id, current.src.remote, current.src.path, current.dst.remote, current.dst.path, current.mode, loadPerfSettings().checksum, current.filters);
    if (runId.current !== id) return;
    runId.current = '';
    setChecking(false);
    if (res.error === 'cancelled') return;
    setPreview(res); setCheckedFor(fp);
  };

  const names = Array.from(new Set(remotes.map((x) => x.name)));
  const side = (key: 'src' | 'dst', label: string) => (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-12 shrink-0 text-[12.5px] text-zinc-500">{label}</span>
      <select value={r[key].remote} onChange={(e) => setR({ ...r, [key]: { remote: e.target.value, path: '' } })} className={`${inputCls} max-w-[160px]`} aria-label={`${label} — ${t('rules.account')}`}>
        {!names.includes(r[key].remote) && <option value={r[key].remote} className="bg-modal">{r[key].remote}</option>}
        {names.map((n) => <option key={n} value={n} className="bg-modal">{isLocalRemote(n) ? t('uiSidebar.local') : n}</option>)}
      </select>
      <input dir="ltr" value={r[key].path} onChange={(e) => setR({ ...r, [key]: { ...r[key], path: e.target.value } })} placeholder={isLocalRemote(r[key].remote) ? '/Users/…' : t('rules.rootHint')}
        aria-label={`${label} — ${t('rules.folder')}`} className={`${inputCls} min-w-0 flex-1 font-mono text-[12px]`} />
      <div className="flex gap-1">
        {([0, 1] as const).map((i) => (
          <button key={i} onClick={() => setR({ ...r, [key]: { remote: panes[i].remote, path: panes[i].dir } })} title={where({ remote: panes[i].remote, path: panes[i].dir })}
            className="rounded-md px-2 py-1 text-[11.5px] text-zinc-400 hover:bg-white/[0.07] hover:text-zinc-100">{i === 0 ? t('rules.fromRightPane') : t('rules.fromLeftPane')}</button>
        ))}
      </div>
    </div>
  );

  const setSchedule = (v: string) => setR({ ...r, schedule: v === 'daily' ? { kind: 'daily', at: r.schedule.kind === 'daily' ? r.schedule.at : '02:00' } : { kind: 'every', minutes: Number(v) } });

  return (
    <>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <label className="flex items-center gap-2">
          <span className="w-12 shrink-0 text-[12.5px] text-zinc-500">{t('rules.name')}</span>
          <input autoFocus dir="auto" value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder={t('rules.namePlaceholder')} className={`${inputCls} flex-1`} />
        </label>
        {side('src', t('sync.from'))}
        {side('dst', t('sync.to'))}
        <div>
          <div className="flex w-fit rounded-md bg-white/[0.06] p-0.5" role="group">
            {(['update', 'move'] as RuleMode[]).map((m) => (
              <button key={m} onClick={() => setR({ ...r, mode: m })} aria-pressed={r.mode === m} className={seg(r.mode === m)}>{m === 'move' ? t('rules.modeMove') : t('rules.modeCopy')}</button>
            ))}
          </div>
          <div className={`mt-2 text-[12px] leading-relaxed ${r.mode === 'move' ? 'text-red-300' : 'text-zinc-500'}`}>{r.mode === 'move' ? t('rules.moveHint') : t('sync.updateHint')}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-zinc-400">
          <span className="w-12 shrink-0 text-zinc-500">{t('rules.which')}</span>
          <input dir="ltr" value={patterns} onChange={(e) => setPatterns(e.target.value)} placeholder="*.jpg, *.mp4" aria-label={t('rules.patterns')} className={`${inputCls} w-44 font-mono text-[12px]`} />
          <span>{t('rules.olderThan')}</span>
          <input type="number" min={0} value={r.filters.minAgeDays || 0} onChange={(e) => setR({ ...r, filters: { ...r.filters, minAgeDays: Number(e.target.value) || 0 } })} aria-label={t('rules.olderThan')} className={`${inputCls} w-16`} dir="ltr" />
          <span>{t('rules.daysUnit')}</span>
        </div>
        <div className="-mt-2 ps-14 text-[11.5px] text-zinc-600">{t('rules.filterHint')}</div>
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          <span className="w-12 shrink-0 text-zinc-500">{t('rules.when')}</span>
          <select value={r.schedule.kind === 'daily' ? 'daily' : String(r.schedule.minutes)} onChange={(e) => setSchedule(e.target.value)} aria-label={t('rules.when')} className={inputCls}>
            {EVERY.map((m) => <option key={m} value={m} className="bg-modal">{t('rules.everyLabel', { label: t(`rules.every_${m}`) })}</option>)}
            <option value="daily" className="bg-modal">{t('rules.dailyOption')}</option>
          </select>
          {r.schedule.kind === 'daily' && (
            <input type="time" dir="ltr" value={r.schedule.at} onChange={(e) => e.target.value && setR({ ...r, schedule: { kind: 'daily', at: e.target.value } })} aria-label={t('rules.dailyOption')} className={inputCls} />
          )}
        </div>

        <div className="rounded-lg border border-white/[0.08]">
          {!preview && !checking && <div className="px-5 py-5 text-center text-[12.5px] text-zinc-500">{t('rules.checkHint')}</div>}
          {checking && <div className="flex items-center justify-center gap-2 px-5 py-5 text-[12.5px] text-zinc-400"><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/15 border-t-white/70" />{t('sync.looking')}</div>}
          {preview?.error && <div className="px-4 py-3 text-[12.5px] text-red-300">{preview.error.startsWith('blocked:') ? t(`sync.${preview.error.replace(':', '_')}`) : t('sync.failed', { error: preview.error })}</div>}
          {preview && !preview.error && (
            <div className="max-h-64 overflow-y-auto">
              {checkedFor !== fp && <div className="px-4 pt-3 text-[12px] text-violet-300">{t('rules.changedSinceCheck')}</div>}
              <PreviewList preview={preview} mode={current.mode} />
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-white/[0.08] px-5 py-3">
        <button onClick={check} disabled={checking} className={`rounded-md px-4 py-1.5 text-[13px] disabled:opacity-40 ${checkedOk ? 'text-zinc-300 hover:bg-white/[0.07]' : 'bg-sky-500/90 text-onaccent hover:bg-sky-500'}`}>{t('rules.check')}</button>
        <button onClick={() => onSaved({ ...current, name: current.name.trim() || t('rules.unnamed') })} disabled={!checkedOk}
          title={checkedOk ? '' : t('rules.checkFirst')}
          className="rounded-md bg-sky-500/90 px-4 py-1.5 text-[13px] text-onaccent hover:bg-sky-500 disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-zinc-500">{t('rules.save')}</button>
        {!checkedOk && <span className="text-[11.5px] text-zinc-500">{t('rules.checkFirst')}</span>}
        <div className="flex-1" />
        <button onClick={onCancel} className="rounded-md px-3.5 py-1.5 text-[13px] text-zinc-300 hover:bg-white/[0.07]">{t('browser.cancel')}</button>
      </div>
    </>
  );
};
export default RulesModal;
