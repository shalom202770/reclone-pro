import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ExternalLink, Loader2, X } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

const LINKS = {
  project: 'https://console.cloud.google.com/projectcreate?hl=en',
  api: 'https://console.cloud.google.com/apis/library/drive.googleapis.com?hl=en',
  consent: 'https://console.cloud.google.com/auth/overview?hl=en',
  client: 'https://console.cloud.google.com/auth/clients/create?hl=en',
  audience: 'https://console.cloud.google.com/auth/audience?hl=en',
};
const TOTAL = 5;
const ID_RE = /^[0-9A-Za-z._-]{10,200}\.apps\.googleusercontent\.com$/;

const inputCls = 'w-full rounded-md border border-white/10 bg-black/30 px-3 py-1.5 font-mono text-[12.5px] text-zinc-100 outline-none focus:border-sky-400/60';

export interface GoogleKeyWizardProps {
  driveAccounts: string[];
  existingNames: string[];
  onClose: () => void;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}

export const GoogleKeyWizard = ({ driveAccounts, existingNames, onClose, onDone, onError }: GoogleKeyWizardProps) => {
  const { t } = useTranslation();
  const [step, setStep] = useState(1);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [check, setCheck] = useState<'idle' | 'busy' | 'ok' | 'unknown' | 'format' | 'network'>('idle');
  const [mode, setMode] = useState<'new' | 'existing'>(driveAccounts.length ? 'existing' : 'new');
  const [name, setName] = useState('');
  const [target, setTarget] = useState(driveAccounts[0] || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, busy]);

  const id = clientId.trim();
  const sec = secret.trim();
  const nameOk = /^[A-Za-z0-9_-]+$/.test(name) && !existingNames.some((n) => n.toLowerCase() === name.toLowerCase());
  const canConnect = ID_RE.test(id) && sec.length >= 10 && !/\s/.test(sec) && (mode === 'existing' ? !!target : nameOk) && !busy;

  const runCheck = async () => {
    setCheck('busy');
    const r = await window.electronAPI!.checkGoogleClientId(id).catch(() => ({ ok: false, reason: 'network' as const }));
    setCheck(r.ok ? 'ok' : (r.reason || 'unknown'));
  };

  const connect = async () => {
    setBusy(true);
    try {
      if (mode === 'existing') await window.electronAPI!.updateRemoteKey(target, id, sec);
      else await window.electronAPI!.createRemote(name, 'drive', { client_id: id, client_secret: sec });
      onDone(t(mode === 'existing' ? 'uiKey.connectedExisting' : 'uiKey.connectedNew'));
    } catch {
      onError(t('uiKey.failed'));
      setBusy(false);
    }
  };

  const open = (url: string) => window.electronAPI?.openExternal(url);
  const Instr = ({ children }: { children: React.ReactNode }) => (
    <li className="flex gap-2.5 text-[13px] leading-relaxed text-zinc-300"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-sky-400" /><span>{children}</span></li>
  );
  const OpenBtn = ({ url, label }: { url: string; label?: string }) => (
    <button onClick={() => open(url)} className="mb-4 flex items-center gap-2 rounded-md bg-sky-500/90 px-4 py-2 text-[13px] text-onaccent transition-colors hover:bg-sky-500">
      <ExternalLink size={14} strokeWidth={1.5} /> {label || t('uiKey.openGoogle')}
    </button>
  );
  const Warn = ({ children }: { children: React.ReactNode }) => (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.04] p-3 text-[12.5px] leading-relaxed text-zinc-300">{children}</div>
  );

  const body = () => {
    switch (step) {
      case 1: return (<><OpenBtn url={LINKS.project} /><ul className="space-y-2"><Instr>{t('uiKey.s1a')}</Instr><Instr>{t('uiKey.s1b')}</Instr><Instr>{t('uiKey.s1c')}</Instr></ul></>);
      case 2: return (<><OpenBtn url={LINKS.api} /><ul className="space-y-2"><Instr>{t('uiKey.s2a')}</Instr><Instr>{t('uiKey.s2b')}</Instr></ul><Warn>{t('uiKey.s2c')}</Warn></>);
      case 3: return (<><OpenBtn url={LINKS.consent} /><ul className="space-y-2"><Instr>{t('uiKey.s3a')}</Instr><Instr>{t('uiKey.s3b')}</Instr><Instr>{t('uiKey.s3c')}</Instr></ul>
        <div className="mt-4"><OpenBtn url={LINKS.audience} label={t('uiKey.openAudience')} /></div>
        <ul className="space-y-2"><Instr>{t('uiKey.s3d')}</Instr></ul><Warn>{t('uiKey.s3e')}</Warn></>);
      case 4: return (<><OpenBtn url={LINKS.client} /><ul className="space-y-2"><Instr>{t('uiKey.s4a')}</Instr><Instr>{t('uiKey.s4b')}</Instr><Instr>{t('uiKey.s4c')}</Instr></ul><Warn>{t('uiKey.s4e')}</Warn><div className="mt-2 text-[12px] leading-relaxed text-zinc-500">{t('uiKey.s4d')}</div></>);
      default: return (
        <div className="space-y-4">
          <div className="text-[13px] text-zinc-300">{t('uiKey.s5a')}</div>
          <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3 text-[12.5px] leading-relaxed text-zinc-300">{t('uiKey.s5b')}</div>
          <label className="block text-[12px] text-zinc-400">{t('uiKey.clientId')}
            <input dir="ltr" value={clientId} onChange={(e) => { setClientId(e.target.value); setCheck('idle'); }} placeholder="123456789-abc.apps.googleusercontent.com" aria-label={t('uiKey.clientId')} disabled={busy} className={`${inputCls} mt-1`} />
            <span className="mt-1 block text-[11px] text-zinc-600">{t('uiKey.idHint')} <bdi dir="ltr" className="font-mono">123456789012-abc…xyz.apps.googleusercontent.com</bdi></span>
          </label>
          <label className="block text-[12px] text-zinc-400">{t('uiKey.clientSecret')}
            <input dir="ltr" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="GOCSPX-..." aria-label={t('uiKey.clientSecret')} disabled={busy} className={`${inputCls} mt-1`} />
          </label>
          <div className="flex items-center gap-3">
            <button onClick={runCheck} disabled={!id || check === 'busy' || busy} className="flex items-center gap-2 rounded-md border border-white/10 px-3 py-1.5 text-[12.5px] text-zinc-200 hover:bg-white/[0.06] disabled:opacity-40">
              {check === 'busy' && <Loader2 size={13} className="animate-spin" />}{check === 'busy' ? t('uiKey.checking') : t('uiKey.check')}
            </button>
            {check === 'ok' && <span className="flex items-center gap-1.5 text-[12.5px] text-sky-300"><Check size={14} />{t('uiKey.checkOk')}</span>}
          </div>
          {check === 'unknown' && <div className="text-[12.5px] leading-relaxed text-red-300">{t('uiKey.checkUnknown')}</div>}
          {check === 'format' && <div className="text-[12.5px] text-red-300">{t('uiKey.checkFormat')}</div>}
          {check === 'network' && <div className="text-[12.5px] text-zinc-400">{t('uiKey.checkNetwork')}</div>}

          <div>
            <div className="mb-1.5 text-[12px] font-semibold text-zinc-400">{t('uiKey.target')}</div>
            <div className="space-y-2">
              <label className={`flex items-start gap-2.5 text-[13px] ${driveAccounts.length ? 'cursor-pointer text-zinc-200' : 'text-zinc-600'}`}>
                <input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} disabled={!driveAccounts.length || busy} className="mt-1 accent-sky-400" />
                <span className="flex-1">{t('uiKey.targetExisting')}
                  {driveAccounts.length === 0 ? <span className="block text-[11.5px]">{t('uiKey.noneExisting')}</span> : mode === 'existing' && (
                    <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy} className="mt-1.5 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-1.5 text-[13px] text-zinc-100">
                      {driveAccounts.map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  )}
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-zinc-200">
                <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} disabled={busy} className="mt-1 accent-sky-400" />
                <span className="flex-1">{t('uiKey.targetNew')}
                  {mode === 'new' && <input dir="ltr" value={name} onChange={(e) => setName(e.target.value.replace(/\s+/g, '_'))} placeholder={t('uiKey.accountName')} aria-label={t('uiKey.accountName')} disabled={busy} className={`${inputCls} mt-1.5`} />}
                </span>
              </label>
            </div>
          </div>
          {busy && <div className="flex items-center gap-2 text-[12.5px] text-sky-300"><Loader2 size={14} className="animate-spin" />{t('uiKey.connecting')}</div>}
        </div>
      );
    }
  };

  const titles = [t('uiKey.s1'), t('uiKey.s2'), t('uiKey.s3'), t('uiKey.s4'), t('uiKey.s5')];

  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center bg-scrim/60 backdrop-blur-sm" dir="rtl" onMouseDown={() => !busy && onClose()}>
      <div role="dialog" aria-label={t('uiKey.title')} onMouseDown={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-[560px] max-w-[94vw] flex-col overflow-hidden rounded-xl border border-white/10 bg-modal/95 text-zinc-200 shadow-2xl backdrop-blur-xl">
        <div className="flex items-start gap-3 border-b border-white/[0.08] p-5">
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium text-white">{t('uiKey.title')}</div>
            {step === 1 && <div className="mt-1 text-[12.5px] leading-relaxed text-zinc-500">{t('uiKey.intro')}</div>}
          </div>
          <button onClick={onClose} disabled={busy} aria-label={t('uiKey.close')} className="rounded-md p-1.5 text-zinc-500 hover:bg-white/[0.07] hover:text-zinc-200"><X size={16} /></button>
        </div>
        <div className="px-5 pt-4">
          <div className="mb-2 flex gap-1.5" aria-hidden>{Array.from({ length: TOTAL }).map((_, i) => <div key={i} className={`h-1 flex-1 rounded-full ${i < step ? 'bg-sky-400' : 'bg-white/[0.1]'}`} />)}</div>
          <div className="mb-3 flex items-baseline justify-between"><span className="text-[14px] font-medium text-white">{titles[step - 1]}</span><span className="text-[11.5px] text-zinc-500">{t('uiKey.step', { n: step, total: TOTAL })}</span></div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{body()}</div>
        <div className="flex items-center gap-2 border-t border-white/[0.08] p-4">
          {step < TOTAL ? (
            <button onClick={() => setStep((s) => s + 1)} className="flex items-center gap-2 rounded-md bg-sky-500/90 px-4 py-1.5 text-[13px] text-onaccent hover:bg-sky-500">{t('uiKey.next')}<ArrowLeft size={14} /></button>
          ) : (
            <button onClick={connect} disabled={!canConnect} className="flex items-center gap-2 rounded-md bg-sky-500/90 px-4 py-1.5 text-[13px] text-onaccent hover:bg-sky-500 disabled:opacity-40">{busy && <Loader2 size={14} className="animate-spin" />}{t('uiKey.connect')}</button>
          )}
          {step > 1 && <button onClick={() => setStep((s) => s - 1)} disabled={busy} className="flex items-center gap-2 rounded-md px-3.5 py-1.5 text-[13px] text-zinc-300 hover:bg-white/[0.07]"><ArrowRight size={14} />{t('uiKey.back')}</button>}
        </div>
      </div>
    </div>
  );
};
export default GoogleKeyWizard;
