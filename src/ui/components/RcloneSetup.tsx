import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2, RefreshCw } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

type Stage = 'version' | 'download' | 'verify' | 'unpack' | 'done';

/**
 * Rclone is the engine behind every cloud action. When it is not on the computer, this window downloads the official build
 * (checked against rclone's published checksum) into the app's own folder, so nothing has to be installed by hand.
 */
export const RcloneSetup = ({ onClose, onDone, reinstall }: { onClose: () => void; onDone: () => void; reinstall?: boolean }) => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<Stage>('version');
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => window.electronAPI?.onRcloneInstallProgress((p) => { setStage(p.stage); setPercent(p.percent); }), []);

  const install = async () => {
    const api = window.electronAPI;
    if (!api) return;
    setBusy(true); setError(null); setStage('version'); setPercent(0);
    const res = await api.installRcloneDownload().catch((e: any) => ({ success: false, message: String(e?.message || e) }));
    setBusy(false);
    if (res.success) onDone(); else setError(res.message);
  };
  const recheck = async () => {
    const r = await window.electronAPI?.detectRclone().catch(() => null);
    if (r?.detected) onDone(); else setError(t('rcloneSetup.notFound'));
  };

  const label = stage === 'download' ? t('rcloneSetup.downloading', { percent }) : t(`rcloneSetup.stage_${stage}`);

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim/55 backdrop-blur-sm" dir="rtl" role="dialog" aria-modal="true" aria-label={t('rcloneSetup.title')}>
      <div className="w-[420px] rounded-xl border border-white/10 bg-modal p-6 text-zinc-200 shadow-2xl">
        <div className="mb-1 text-[15px] font-medium text-white">{reinstall ? t('rcloneSetup.updateTitle') : t('rcloneSetup.title')}</div>
        <p className="mb-4 text-[13px] leading-relaxed text-zinc-400">{reinstall ? t('rcloneSetup.updateBody') : t('rcloneSetup.body')}</p>

        {busy && (
          <div className="mb-4">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
              <div className="h-full rounded-full bg-sky-400 transition-[width] duration-200" style={{ width: `${stage === 'download' ? percent : stage === 'version' ? 3 : 100}%` }} />
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-[12px] text-zinc-400"><Loader2 size={12} className="animate-spin" />{label}</div>
          </div>
        )}
        {error && <div role="alert" className="mb-4 rounded-md bg-red-500/10 px-3 py-2 text-[12.5px] text-red-300">{error}</div>}

        <div className="flex items-center gap-2">
          <button onClick={install} disabled={busy} className="flex items-center gap-2 rounded-md bg-sky-500 px-4 py-1.5 text-[13px] text-onaccent transition-colors enabled:hover:bg-sky-400 disabled:opacity-50">
            <Download size={14} strokeWidth={1.7} />{error ? t('rcloneSetup.retry') : t('rcloneSetup.download')}
          </button>
          {!reinstall && (
            <button onClick={recheck} disabled={busy} className="flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] text-zinc-300 transition-colors enabled:hover:bg-white/[0.07] disabled:opacity-50">
              <RefreshCw size={13} strokeWidth={1.5} />{t('rcloneSetup.recheck')}
            </button>
          )}
          <div className="flex-1" />
          <button onClick={onClose} disabled={busy} className="rounded-md px-3 py-1.5 text-[13px] text-zinc-400 transition-colors enabled:hover:bg-white/[0.07] disabled:opacity-50">{reinstall ? t('uiTools.close') : t('rcloneSetup.later')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
export default RcloneSetup;
