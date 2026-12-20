import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Loader2 } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

type Stage = 'version' | 'download' | 'verify' | 'unpack' | 'done';

/** Ask any part of the app to offer the ffmpeg download (e.g. a conversion that found no ffmpeg). */
export const requestFfmpeg = () => window.dispatchEvent(new CustomEvent('reclone:need-ffmpeg'));

/**
 * ffmpeg makes video thumbnails and converts video / sound. When it is missing (or to update it) this window downloads
 * a ready-made build, checked against its published checksum, into the app's own folder. Nothing is installed system-wide.
 */
export const FfmpegSetup = ({ onClose, onDone, update }: { onClose: () => void; onDone: (version: string) => void; update?: boolean }) => {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState<Stage>('version');
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const isWin = /win/i.test(navigator.platform);

  useEffect(() => window.electronAPI?.onFfmpegInstallProgress((p) => { setStage(p.stage); setPercent(p.percent); }), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const install = async () => {
    const api = window.electronAPI;
    if (!api) return;
    setBusy(true); setError(null); setStage('version'); setPercent(0);
    const res = await api.installFfmpeg().catch((e: any) => ({ success: false, message: String(e?.message || e) }));
    setBusy(false);
    if (res.success) onDone(res.message); else setError(res.message);
  };

  const label = stage === 'download' ? t('ffmpegSetup.downloading', { percent }) : t(`ffmpegSetup.stage_${stage}`);

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-scrim/55 backdrop-blur-sm" dir="rtl" role="dialog" aria-modal="true" aria-label={t('ffmpegSetup.title')}>
      <div className="w-[440px] rounded-xl border border-white/10 bg-modal p-6 text-zinc-200 shadow-2xl">
        <div className="mb-1 text-[15px] font-medium text-white">{update ? t('ffmpegSetup.updateTitle') : t('ffmpegSetup.title')}</div>
        <p className="mb-2 text-[13px] leading-relaxed text-zinc-400">{t('ffmpegSetup.body')}</p>
        <p className="mb-4 text-[12px] leading-relaxed text-zinc-500">{t(isWin ? 'ffmpegSetup.sizeWin' : 'ffmpegSetup.size')}</p>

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
            <Download size={14} strokeWidth={1.7} />{error ? t('ffmpegSetup.retry') : t('ffmpegSetup.download')}
          </button>
          <div className="flex-1" />
          <button onClick={onClose} disabled={busy} className="rounded-md px-3 py-1.5 text-[13px] text-zinc-400 transition-colors enabled:hover:bg-white/[0.07] disabled:opacity-50">{t('ffmpegSetup.later')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
export default FfmpegSetup;
