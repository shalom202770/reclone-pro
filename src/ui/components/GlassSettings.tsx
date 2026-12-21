import React, { useEffect, useState } from 'react';
import { Cloud, Download, HardDrive, Layers, Loader2, Palette, RefreshCw, Trash2, Wifi, X, Plus } from 'lucide-react';
import type { RemoteInfo } from '../../types';
import { useTranslation } from '../../i18n/context';
import { applyFolderColor, applyGlass, applyTheme, loadFastEngine, loadFolderColor, loadGlass, loadNotifyDone, loadPerfSettings, loadTheme, PERF_DEFAULTS, playDoneChime, saveFastEngine, saveNotifyDone, savePerfSettings, PerfSettings, ThemeMode } from '../lib/appSettings';
import { isLocalRemote } from '../lib/paths';
import { ConfirmDialog } from './Dialogs';
import { FolderGlyph } from './FileIcon';
import { clearAll as clearFolderMemory } from '../lib/dirCache';
import { GoogleKeyWizard } from './GoogleKeyWizard';
import { FfmpegSetup } from './FfmpegSetup';
import { backend } from '../lib/backend';
import logoMark from '../../assets/logo-mark.png';

/** Folder colour choices. The first one is the theme's own default (blue). Any other colour can be picked with the colour picker. */
const FOLDER_SWATCHES = [
  { hex: '', name: 'swSky' }, { hex: '#3b82f6', name: 'swBlue' }, { hex: '#6366f1', name: 'swIndigo' }, { hex: '#8b5cf6', name: 'swViolet' },
  { hex: '#14b8a6', name: 'swTeal' }, { hex: '#22c55e', name: 'swGreen' }, { hex: '#f43f5e', name: 'swRose' }, { hex: '#94a3b8', name: 'swGraphite' },
];

type Tab = 'appearance' | 'accounts' | 'performance' | 'updates';

/** Providers that connect through the browser (no extra fields needed). */
const OAUTH_PROVIDERS = [
  { id: 'drive', name: 'Google Drive' },
  { id: 'onedrive', name: 'Microsoft OneDrive' },
  { id: 'dropbox', name: 'Dropbox' },
];

type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'up-to-date' }
  | { kind: 'available'; version: string; notes: string }
  | { kind: 'downloading'; percent: number; version?: string; notes?: string }
  | { kind: 'downloaded'; version: string }
  | { kind: 'error'; message: string };

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mb-6">
    <div className="mb-2 text-[11px] font-semibold tracking-wide text-zinc-500">{title}</div>
    {children}
  </div>
);

const inputCls = 'w-full rounded-md border border-white/10 bg-black/30 px-3 py-1.5 text-[13px] text-zinc-100 outline-none focus:border-sky-400/60';
const btnPrimary = 'rounded-md bg-sky-500/90 px-3.5 py-1.5 text-[13px] text-onaccent transition-colors hover:bg-sky-500 disabled:opacity-40';
const btnGhost = 'rounded-md px-3 py-1.5 text-[13px] text-zinc-300 transition-colors hover:bg-white/[0.07]';

const Toggle = ({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) => (
  <label className="flex cursor-pointer items-center gap-3 py-1.5 text-[13px] text-zinc-300">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-sky-400" />
    {label}
  </label>
);

/** Speed limits in rclone notation, slowest to fastest; the last notch ("0") means no limit. */
const BW_STEPS = ['500k', '1M', '2M', '5M', '10M', '20M', '50M', '100M', '0'];
const toMBps = (v: string): number => {
  const m = String(v).trim().match(/^([\d.]+)\s*([kKmMgG]?)/);
  if (!m) return 0; // "Unlimited" or anything unknown = no limit
  const n = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  return unit === 'k' ? n / 1024 : unit === 'g' ? n * 1024 : n;
};
/** nearest notch for a stored value (older versions saved free text like "7M") */
const bwIndex = (v: string): number => {
  const mb = toMBps(v);
  if (mb <= 0) return BW_STEPS.length - 1; // no limit = far right
  let best = 0;
  BW_STEPS.slice(0, -1).forEach((s, i) => { if (Math.abs(toMBps(s) - mb) < Math.abs(toMBps(BW_STEPS[best]) - mb)) best = i; });
  return best;
};

const SliderField = ({ label, hint, min, max, value, onChange, display }: {
  label: string; hint?: string; min: number; max: number; value: number; onChange: (v: number) => void; display: string;
}) => (
  <div className="mb-5 max-w-md">
    <div className="mb-1.5 flex items-baseline gap-3">
      <span className="text-[13px] text-zinc-200">{label}</span>
      <span dir="auto" className="tabular shrink-0 text-[12.5px] text-sky-300">{display}</span>
    </div>
    <input
      type="range" min={min} max={max} step={1} value={value} dir="ltr" aria-label={label}
      onChange={(e) => onChange(Number(e.target.value))}
      className="rc-range w-full"
    />
    {hint && <div className="mt-1 text-[11.5px] text-zinc-600">{hint}</div>}
  </div>
);

export interface GlassSettingsProps {
  onRcloneDownload?: () => void;
  remotes: RemoteInfo[];
  onClose: () => void;
  onRemotesChanged: () => void;
  onToast: (message: string, kind?: 'ok' | 'error') => void;
  onOpenUnion: () => void;
  initialTab?: Tab;
}

export const GlassSettings = ({ remotes, onClose, onRemotesChanged, onToast, onOpenUnion, onRcloneDownload, initialTab = 'appearance' }: GlassSettingsProps) => {
  const { t, language, setLanguage } = useTranslation();
  const [tab, setTab] = useState<Tab>(initialTab);
  const bwLabel = (v: string) => (v === '0' ? t('uiSettings.unlimited') : `${v.replace(/k$/i, ' KB').replace(/M$/, ' MB')}/s`);

  // appearance
  const [glass, setGlass] = useState(loadGlass);
  const [theme, setTheme] = useState<ThemeMode>(loadTheme);
  const [folderColor, setFolderColor] = useState(loadFolderColor);
  const isMac = !!backend.isMac;
  // performance
  const [perf, setPerf] = useState<PerfSettings>(loadPerfSettings);
  const [fastEngine, setFastEngine] = useState(loadFastEngine);
  const [notifyDone, setNotifyDone] = useState(loadNotifyDone);
  // accounts
  const [toDelete, setToDelete] = useState<RemoteInfo | null>(null);
  const [adding, setAdding] = useState(false);
  const [provider, setProvider] = useState(OAUTH_PROVIDERS[0].id);
  const [accountName, setAccountName] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [keyWizard, setKeyWizard] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [ownKeys, setOwnKeys] = useState<Set<string> | null>(null);
  // updates
  const [version, setVersion] = useState('');
  const [rclone, setRclone] = useState<{ detected: boolean; version: string } | null>(null);
  const [update, setUpdate] = useState<UpdateState>({ kind: 'idle' });
  const [ff, setFf] = useState<{ found: boolean; version: string; own: boolean } | null>(null);
  const [ffSetup, setFfSetup] = useState(false);
  const loadFf = () => { backend.ffmpegStatus().then(setFf).catch(() => setFf({ found: false, version: '', own: false })); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !toDelete && !ffSetup) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, toDelete, ffSetup]);

  useEffect(() => {
    const api = backend;
    loadFf();
    api.getSettings().then((s) => setRclone({ detected: s.rcloneDetected, version: (s.rcloneVersion || '').replace(/^rclone\s*/i, '').split(' ')[0] })).catch(() => {});
    return api.onUpdaterStatus((d: any) => {
      switch (d.status) {
        case 'checking': setUpdate({ kind: 'checking' }); break;
        case 'up-to-date': setUpdate({ kind: 'up-to-date' }); break;
        case 'available': setUpdate({ kind: 'available', version: d.version, notes: d.releaseNotes || '' }); break;
        case 'downloading': setUpdate((u) => ({ kind: 'downloading', percent: d.percent ?? 0, version: d.version ?? (u as any).version, notes: d.releaseNotes ?? (u as any).notes })); break;
        case 'downloaded': setUpdate({ kind: 'downloaded', version: d.version }); break;
        case 'error': setUpdate({ kind: 'error', message: d.error || '' }); break;
      }
    });
  }, []);

  const checkUpdates = async () => {
    setUpdate({ kind: 'checking' });
    try {
      const res = await backend.checkForUpdates();
      if (res.currentVersion) setVersion(res.currentVersion);
      if (res.error) setUpdate({ kind: 'error', message: res.error });
    } catch (e: any) { setUpdate({ kind: 'error', message: e?.message || '' }); }
  };
  // which Google Drive accounts already have a personal client_id (only the presence is read, never shown)
  useEffect(() => {
    if (tab !== 'accounts') return;
    backend.readConfigContent().then((text) => {
      const own = new Set<string>();
      let current = '';
      for (const line of text.split(/\r?\n/)) {
        const sec = line.match(/^\[(.+)\]\s*$/);
        if (sec) { current = sec[1]; continue; }
        const kv = line.match(/^client_id\s*=\s*(.+)$/);
        if (current && kv && kv[1].trim()) own.add(current);
      }
      setOwnKeys(own);
    }).catch(() => setOwnKeys(new Set()));
  }, [tab, remotes]);

  useEffect(() => { if (tab === 'updates' && !version) backend.checkForUpdates().then((r) => r.currentVersion && setVersion(r.currentVersion)).catch(() => {}); }, [tab, version]);

  const setPerfField = <K extends keyof PerfSettings>(key: K, value: PerfSettings[K]) => {
    const next = { ...perf, [key]: value };
    setPerf(next);
    savePerfSettings({ [key]: value } as Partial<PerfSettings>);
  };

  const connect = async () => {
    const name = accountName.trim().replace(/\s+/g, '_');
    if (!/^[A-Za-z0-9_-]+$/.test(name)) { onToast(t('uiSettings.accountNameHint'), 'error'); return; }
    setConnecting(true);
    try {
      const params: Record<string, string> = {};
      if (provider === 'drive' && clientId.trim() && clientSecret.trim()) { params.client_id = clientId.trim(); params.client_secret = clientSecret.trim(); }
      await backend.createRemote(name, provider, params);
      onToast(t('uiSettings.connected'));
      setAdding(false);
      setAccountName('');
      setClientId('');
      setClientSecret('');
      onRemotesChanged();
    } catch { onToast(t('uiSettings.connectFailed'), 'error'); }
    finally { setConnecting(false); }
  };

  const deleteRemote = async (r: RemoteInfo) => {
    setToDelete(null);
    try { await backend.deleteRemote(r.name); onRemotesChanged(); }
    catch { onToast(t('browser.actionFailed'), 'error'); }
  };

  const tabs: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'appearance', label: t('uiSettings.tabAppearance'), icon: <Palette size={15} strokeWidth={1.5} /> },
    { id: 'accounts', label: t('uiSettings.tabAccounts'), icon: <Cloud size={15} strokeWidth={1.5} /> },
    { id: 'performance', label: t('uiSettings.tabPerformance'), icon: <Wifi size={15} strokeWidth={1.5} /> },
    { id: 'updates', label: t('uiSettings.tabUpdates'), icon: <Download size={15} strokeWidth={1.5} /> },
  ];

  const accounts = remotes.filter((r) => !(r.isLocal || isLocalRemote(r.name)));
  const sharedKeyDrives = ownKeys ? accounts.filter((r) => r.type === 'drive' && !ownKeys.has(r.name)) : [];

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim/55 backdrop-blur-sm" dir="rtl" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={t('uiSettings.title')}
        onMouseDown={(e) => e.stopPropagation()}
        className="flex h-[620px] max-h-[88vh] w-[720px] max-w-[94vw] overflow-hidden rounded-xl border border-white/10 bg-modal/95 text-zinc-200 shadow-2xl backdrop-blur-xl"
      >
        <nav className="flex w-52 shrink-0 flex-col gap-0.5 border-l border-white/[0.08] bg-side/80 p-2 pt-4">
          <div className="px-2.5 pb-3 text-[15px] font-medium text-white">{t('uiSettings.title')}</div>
          {tabs.map((x) => (
            <button
              key={x.id}
              onClick={() => setTab(x.id)}
              aria-current={tab === x.id ? 'page' : undefined}
              className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start text-[13px] transition-colors ${tab === x.id ? 'bg-sky-500/15 text-white' : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200'}`}
            >
              <span className={tab === x.id ? 'text-sky-400' : ''}>{x.icon}</span>{x.label}
            </button>
          ))}
        </nav>

        <div className="relative min-w-0 flex-1 overflow-y-auto p-6 pb-10">
          <button onClick={onClose} aria-label={t('uiSettings.close')} className="absolute end-3 top-3 rounded-md p-1.5 text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"><X size={16} /></button>

          {tab === 'appearance' && (
            <>
              <Section title={t('uiSettings.theme')}>
                <div className="inline-flex rounded-lg bg-white/[0.06] p-0.5" role="radiogroup" aria-label={t('uiSettings.theme')}>
                  {(['dark', 'light', 'auto'] as const).map((m) => (
                    <button
                      key={m} role="radio" aria-checked={theme === m}
                      onClick={() => { setTheme(m); applyTheme(m); }}
                      className={`rounded-md px-4 py-1.5 text-[13px] transition-colors ${theme === m ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
                    >
                      {t(m === 'dark' ? 'uiSettings.themeDark' : m === 'light' ? 'uiSettings.themeLight' : 'uiSettings.themeAuto')}
                    </button>
                  ))}
                </div>
              </Section>

              <Section title={t('uiSettings.folderColor')}>
                <div className="flex flex-wrap items-center gap-2">
                  {FOLDER_SWATCHES.map((c) => (
                    <button
                      key={c.hex || 'default'}
                      title={t(`uiSettings.${c.name}`)}
                      aria-label={t(`uiSettings.${c.name}`)}
                      aria-pressed={folderColor === c.hex}
                      onClick={() => { setFolderColor(c.hex); applyFolderColor(c.hex); }}
                      className={`h-6 w-6 rounded-full border transition-transform hover:scale-110 ${folderColor === c.hex ? 'border-white ring-2 ring-white/30' : 'border-white/20'}`}
                      style={{ background: c.hex || 'rgb(var(--rc-folder-default))' }}
                    />
                  ))}
                  <label className="ms-1 flex cursor-pointer items-center gap-2 text-[12px] text-zinc-400">
                    <input
                      type="color" aria-label={t('uiSettings.folderColorCustom')}
                      value={/^#[0-9a-f]{6}$/i.test(folderColor) ? folderColor : '#38bdf8'}
                      onChange={(e) => { setFolderColor(e.target.value); applyFolderColor(e.target.value); }}
                      className="h-6 w-8 cursor-pointer rounded border border-white/20 bg-transparent p-0"
                    />
                    {t('uiSettings.folderColorCustom')}
                  </label>
                </div>
                <div className="mt-3 flex items-center gap-3 text-[12px] text-zinc-500"><FolderGlyph size={36} />{t('uiSettings.folderColorHint')}</div>
              </Section>

              {isMac && (
                <Section title={t('uiSettings.glass')}>
                  <input
                    type="range" min={0} max={100} step={1} value={glass} dir="ltr"
                    aria-label={t('uiSettings.glass')}
                    onChange={(e) => { const v = Number(e.target.value); setGlass(v); applyGlass(v); }}
                    className="rc-range w-full"
                  />
                  <div dir="ltr" className="mt-1.5 flex justify-between text-[11px] text-zinc-500"><span>0%</span><span className="text-zinc-300">{glass}%</span><span>100%</span></div>
                  <div className="mt-1 text-[12px] text-zinc-500">{t('uiSettings.glassHint')}</div>
                </Section>
              )}

              <Section title={t('uiSettings.language')}>
                <div className="inline-flex rounded-lg bg-white/[0.06] p-0.5">
                  {(['he', 'en'] as const).map((l) => (
                    <button key={l} onClick={() => setLanguage(l)} aria-pressed={language === l} className={`rounded-md px-4 py-1.5 text-[13px] transition-colors ${language === l ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-zinc-200'}`}>
                      {l === 'he' ? t('uiSettings.hebrew') : t('uiSettings.english')}
                    </button>
                  ))}
                </div>
              </Section>
            </>
          )}

          {tab === 'accounts' && (
            <>
              <Section title={t('uiSettings.remotes')}>
                {sharedKeyDrives.length > 0 && (
                  <div className="mb-3 rounded-lg border border-white/10 bg-white/[0.04] p-3 text-[12.5px] leading-relaxed text-zinc-300">
                    {t('uiSettings.sharedKeyWarn', { count: sharedKeyDrives.length })}
                    <button onClick={() => setKeyWizard(true)} className="ms-2 text-sky-300 underline-offset-2 hover:underline">{t('uiKey.open')}</button>
                  </div>
                )}
                {accounts.length === 0 && <div className="py-3 text-[13px] text-zinc-500">{t('uiSettings.noRemotes')}</div>}
                {accounts.map((r) => (
                  <div key={r.name} className="flex items-center gap-3 border-b border-white/[0.05] py-2">
                    <span className="text-sky-400">{r.isUnion || r.type === 'union' ? <Layers size={16} strokeWidth={1.5} /> : <Cloud size={16} strokeWidth={1.5} />}</span>
                    <span className="min-w-0 max-w-[280px] truncate text-[13px]">{r.name}</span>
                    {r.type === 'drive' && ownKeys && !ownKeys.has(r.name) && <span className="rounded bg-white/[0.07] px-1.5 text-[10.5px] text-zinc-400">{t('uiSettings.sharedKeyBadge')}</span>}
                    <span dir="ltr" className="font-mono text-[11px] text-zinc-500">{r.type}</span>
                    <button title={t('uiSettings.deleteAccount')} aria-label={`${t('uiSettings.deleteAccount')} ${r.name}`} onClick={() => setToDelete(r)} className="rounded-md p-1.5 text-zinc-500 transition-colors hover:bg-red-500/15 hover:text-red-300"><Trash2 size={14} strokeWidth={1.5} /></button>
                    <span className="flex-1" />
                  </div>
                ))}
                <div className="flex items-center gap-3 py-2 text-[12px] text-zinc-600"><HardDrive size={14} strokeWidth={1.5} /> {t('uiSidebar.local')}</div>
                <button onClick={() => { onClose(); onOpenUnion(); }} className={`${btnGhost} mt-2 flex items-center gap-2 border border-white/10`}><Layers size={14} strokeWidth={1.5} /> {t('uiTools.toolbarUnion')}</button>
              </Section>

              <Section title={t('uiSettings.addAccount')}>
                {!adding ? (
                  <button onClick={() => setAdding(true)} className={`${btnGhost} flex items-center gap-2 border border-white/10`}><Plus size={14} /> {t('uiSettings.addAccount')}</button>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <div className="mb-1 text-[12px] text-zinc-400">{t('uiSettings.provider')}</div>
                      <select value={provider} onChange={(e) => setProvider(e.target.value)} className={inputCls} disabled={connecting}>
                        {OAUTH_PROVIDERS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <div className="mb-1 text-[12px] text-zinc-400">{t('uiSettings.accountName')}</div>
                      <input dir="ltr" value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="my_drive" className={inputCls} disabled={connecting} />
                      <div className="mt-1 text-[11px] text-zinc-600">{t('uiSettings.accountNameHint')}</div>
                    </div>
                    {provider === 'drive' && (
                      <div className="rounded-lg border border-white/10 p-3">
                        <div className="text-[12px] font-semibold text-zinc-300">{t('uiSettings.ownKey')}</div>
                        <div className="mb-2 mt-0.5 text-[11.5px] text-zinc-500">{t('uiSettings.ownKeyHint')}</div>
                        <div className="grid grid-cols-2 gap-2">
                          <input dir="ltr" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={t('uiSettings.clientId')} aria-label={t('uiSettings.clientId')} className={inputCls} disabled={connecting} />
                          <input dir="ltr" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder={t('uiSettings.clientSecret')} aria-label={t('uiSettings.clientSecret')} className={inputCls} disabled={connecting} />
                        </div>
                        <button type="button" onClick={() => setKeyWizard(true)} className="mt-2 text-[12px] text-sky-300 hover:underline">{t('uiKey.open')}</button>
                      </div>
                    )}
                    {connecting && <div className="flex items-center gap-2 text-[12px] text-sky-300"><Loader2 size={14} className="animate-spin" /> {t('uiSettings.connecting')}</div>}
                    <div className="flex gap-2">
                      <button onClick={connect} disabled={connecting || !accountName.trim()} className={btnPrimary}>{t('uiSettings.connect')}</button>
                      <button onClick={() => setAdding(false)} disabled={connecting} className={btnGhost}>{t('browser.cancel')}</button>
                    </div>
                  </div>
                )}
              </Section>
            </>
          )}

          {tab === 'performance' && (
            <>
              <Section title={t('uiSettings.tabPerformance')}>
                <SliderField label={t('uiSettings.parallel')} hint={t('uiSettings.parallelHint')} min={1} max={16} value={perf.transfers} onChange={(v) => setPerfField('transfers', v)} display={String(perf.transfers)} />
                <SliderField label={t('uiSettings.checkers')} hint={t('uiSettings.checkersHint')} min={1} max={32} value={perf.checkers} onChange={(v) => setPerfField('checkers', v)} display={String(perf.checkers)} />
                <SliderField label={t('uiSettings.retries')} hint={t('uiSettings.retriesHint')} min={0} max={10} value={perf.retries} onChange={(v) => setPerfField('retries', v)} display={String(perf.retries)} />
                <SliderField
                  label={t('uiSettings.bwDown')} hint={t('uiSettings.bwHint')} min={0} max={BW_STEPS.length - 1}
                  value={bwIndex(perf.bwlimitDownload)} onChange={(i) => setPerfField('bwlimitDownload', BW_STEPS[i])}
                  display={bwLabel(BW_STEPS[bwIndex(perf.bwlimitDownload)])}
                />
                <SliderField
                  label={t('uiSettings.bwUp')} hint={t('uiSettings.bwHint')} min={0} max={BW_STEPS.length - 1}
                  value={bwIndex(perf.bwlimitUpload)} onChange={(i) => setPerfField('bwlimitUpload', BW_STEPS[i])}
                  display={bwLabel(BW_STEPS[bwIndex(perf.bwlimitUpload)])}
                />
                <div className="mt-3 rounded-md border border-white/[0.08] p-3">
                  <Toggle checked={perf.bwSchedule?.enabled ?? false} onChange={(v) => setPerfField('bwSchedule', { ...PERF_DEFAULTS.bwSchedule!, ...perf.bwSchedule, enabled: v })} label={t('uiSettings.bwSchedule')} />
                  <div className="-mt-1 mb-2 ps-7 text-[11.5px] leading-relaxed text-zinc-600">{t('uiSettings.bwScheduleHint')}</div>
                  {perf.bwSchedule?.enabled && (
                    <div className="flex flex-wrap items-center gap-2 ps-7 text-[13px] text-zinc-300">
                      <span>{t('uiSettings.bwFrom')}</span>
                      <input type="time" value={perf.bwSchedule.from} onChange={(e) => e.target.value && setPerfField('bwSchedule', { ...perf.bwSchedule!, from: e.target.value })} className="rounded-md border border-white/10 bg-transparent px-2 py-1 text-[13px] text-zinc-100 outline-none focus:border-sky-400/60" dir="ltr" />
                      <span>{t('uiSettings.bwTo')}</span>
                      <input type="time" value={perf.bwSchedule.to} onChange={(e) => e.target.value && setPerfField('bwSchedule', { ...perf.bwSchedule!, to: e.target.value })} className="rounded-md border border-white/10 bg-transparent px-2 py-1 text-[13px] text-zinc-100 outline-none focus:border-sky-400/60" dir="ltr" />
                      <span>{t('uiSettings.bwLimitTo')}</span>
                      <select value={perf.bwSchedule.limit} onChange={(e) => setPerfField('bwSchedule', { ...perf.bwSchedule!, limit: e.target.value })} className="rounded-md border border-white/10 bg-transparent px-2 py-1 text-[13px] text-zinc-100 outline-none focus:border-sky-400/60" dir="ltr">
                        {BW_STEPS.slice(0, -1).map((v) => <option key={v} value={v} className="bg-modal">{bwLabel(v)}</option>)}
                      </select>
                    </div>
                  )}
                </div>
                <div className="mt-2">
                  <Toggle checked={notifyDone} onChange={(v) => { setNotifyDone(v); saveNotifyDone(v); if (v) playDoneChime(); }} label={t('uiSettings.notifyDone')} />
                  <Toggle checked={perf.checksum} onChange={(v) => setPerfField('checksum', v)} label={t('uiSettings.checksum')} />
                  <Toggle checked={perf.fastList} onChange={(v) => setPerfField('fastList', v)} label={t('uiSettings.fastList')} />
                  <Toggle checked={fastEngine} onChange={(v) => { setFastEngine(v); saveFastEngine(v); backend.setFastEngine(v); }} label={t('uiSettings.fastEngine')} />
                  <div className="-mt-1 mb-1 ps-7 text-[11.5px] leading-relaxed text-zinc-600">{t('uiSettings.fastEngineHint')}</div>
                </div>
                <div className="mt-4 flex items-center gap-3">
                  <button onClick={() => { clearFolderMemory(); onToast(t('uiSettings.cacheCleared')); }} className={`${btnGhost} border border-white/10`}>{t('uiSettings.clearCache')}</button>
                  <span className="text-[11.5px] leading-relaxed text-zinc-600">{t('uiSettings.clearCacheHint')}</span>
                </div>
                <div className="mt-3 text-[11.5px] text-zinc-600">{t('uiSettings.perfSaved')}</div>
              </Section>
            </>
          )}

          {tab === 'updates' && (
            <>
              <Section title={t('uiSettings.version')}>
                <div className="mb-3 flex items-center gap-3">
                  {/* the app symbol, painted through a mask in the text colour: white in the dark theme, ink in the light one */}
                  <span aria-hidden className="h-10 w-10 shrink-0 bg-white" style={{ WebkitMaskImage: `url(${logoMark})`, maskImage: `url(${logoMark})`, WebkitMaskSize: 'contain', maskSize: 'contain', WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat', WebkitMaskPosition: 'center', maskPosition: 'center' }} />
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium text-white">Reclone Pro</div>
                    <div dir="ltr" className="text-start font-mono text-[13px] text-zinc-400">{version ? `v${version}` : '…'}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={checkUpdates} disabled={update.kind === 'checking' || update.kind === 'downloading'} className={`${btnGhost} flex items-center gap-2 border border-white/10 disabled:opacity-40`}>
                    <RefreshCw size={14} className={update.kind === 'checking' ? 'animate-spin' : ''} />
                    {update.kind === 'checking' ? t('uiSettings.checking') : t('uiSettings.checkNow')}
                  </button>
                  {update.kind === 'available' && <button onClick={() => { setUpdate({ kind: 'downloading', percent: 0, version: update.version, notes: update.notes }); backend.downloadUpdate().catch(() => setUpdate({ kind: 'error', message: '' })); }} className={btnPrimary}>{t('uiSettings.download')}</button>}
                  {update.kind === 'downloaded' && <button onClick={() => backend.installUpdate()} className={btnPrimary}>{t('uiSettings.installRestart')}</button>}
                </div>
                <div className="mt-3 text-[13px]">
                  {update.kind === 'up-to-date' && <span className="text-sky-300">{t('uiSettings.upToDate', { version })}</span>}
                  {update.kind === 'available' && <span className="text-zinc-300">{t('uiSettings.available', { version: update.version })}</span>}
                  {update.kind === 'downloaded' && <span className="text-sky-300">{t('uiSettings.downloaded', { version: update.version })}</span>}
                  {update.kind === 'error' && <span className="text-red-300">{t('uiSettings.updateError')}</span>}
                  {update.kind === 'downloading' && (
                    <div>
                      <div className="mb-1.5 text-zinc-300">{t('uiSettings.downloading', { percent: update.percent })}</div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]"><div className="h-full rounded-full bg-sky-400 transition-[width]" style={{ width: `${update.percent}%` }} /></div>
                    </div>
                  )}
                </div>
                {(update.kind === 'available' || update.kind === 'downloading') && (update as any).notes && (
                  <div className="mt-4">
                    <div className="mb-1 text-[11px] font-semibold text-zinc-500">{t('uiSettings.releaseNotes')}</div>
                    {/* release notes arrive as HTML from GitHub: show them as plain text only */}
                    <div dir="auto" className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-black/25 p-3 text-[12px] leading-relaxed text-zinc-400">{String((update as any).notes).replace(/<[^>]*>/g, '').trim()}</div>
                  </div>
                )}
              </Section>
              <Section title={t('uiSettings.rclone')}>
                <div className="text-start text-[12.5px] text-zinc-400">{rclone ? (rclone.detected ? <bdi dir="ltr" className="font-mono">rclone {rclone.version}</bdi> : t('uiSettings.rcloneMissing')) : '…'}</div>
                {onRcloneDownload && <button onClick={onRcloneDownload} className="mt-2.5 rounded-md border border-white/[0.14] px-3 py-1.5 text-[12.5px] text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white">{t('uiSettings.rcloneDownload')}</button>}
              </Section>
              <Section title="ffmpeg">
                <div className="text-start text-[12.5px] text-zinc-400">{ff ? (ff.found ? <bdi dir="ltr" className="font-mono">ffmpeg {ff.version}</bdi> : t('uiSettings.ffmpegMissing')) : '…'}</div>
                {ff?.found && <div className="mt-1 text-[11.5px] text-zinc-600">{ff.own ? t('uiSettings.ffmpegOwn') : t('uiSettings.ffmpegSystem')}</div>}
                <div className="mt-1 text-[11.5px] leading-relaxed text-zinc-600">{t('uiSettings.ffmpegHint')}</div>
                <button onClick={() => setFfSetup(true)} className="mt-2.5 rounded-md border border-white/[0.14] px-3 py-1.5 text-[12.5px] text-zinc-300 transition-colors hover:bg-white/[0.07] hover:text-white">{ff?.own ? t('uiSettings.ffmpegUpdate') : t('uiSettings.ffmpegDownload')}</button>
              </Section>
            </>
          )}
          {/* a soft fade at the bottom: tells that the page scrolls on */}
          <div aria-hidden className="pointer-events-none sticky bottom-0 -mx-6 -mb-10 h-10 bg-gradient-to-t from-modal to-transparent" />
        </div>
      </div>
      {ffSetup && <FfmpegSetup update={!!ff?.own} onClose={() => setFfSetup(false)} onDone={(v) => { setFfSetup(false); loadFf(); onToast(t('ffmpegSetup.ready', { version: v })); }} />}
      {keyWizard && (
        <GoogleKeyWizard
          driveAccounts={accounts.filter((r) => r.type === 'drive').map((r) => r.name)}
          existingNames={remotes.map((r) => r.name)}
          onClose={() => setKeyWizard(false)}
          onDone={(m) => { setKeyWizard(false); onToast(m); onRemotesChanged(); }}
          onError={(m) => onToast(m, 'error')}
        />
      )}
      {toDelete && (
        <ConfirmDialog
          danger
          title={t('uiSettings.deleteAccount')}
          message={t('uiSettings.deleteConfirm', { name: toDelete.name })}
          confirmLabel={t('browser.delete')}
          cancelLabel={t('browser.cancel')}
          onConfirm={() => deleteRemote(toDelete)}
          onClose={() => setToDelete(null)}
        />
      )}
    </div>
  );
};
export default GlassSettings;
