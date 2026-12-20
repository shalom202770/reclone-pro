import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Pause, PictureInPicture2, Play, Repeat, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return '0:00';
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

/** Drag or click to jump. Shows what is already loaded (buffered) behind the played part. */
const Scrub = ({ value, max, buffered, onSeek, label }: { value: number; max: number; buffered: number; onSeek: (v: number) => void; label: string }) => {
  const ref = useRef<HTMLDivElement>(null);
  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (max || 0);
  };
  const down = (e: React.PointerEvent) => {
    if (!max) return;
    onSeek(at(e.clientX));
    const move = (ev: PointerEvent) => onSeek(at(ev.clientX));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const pct = max ? (value / max) * 100 : 0;
  const bpct = max ? (buffered / max) * 100 : 0;
  return (
    <div
      ref={ref} dir="ltr" role="slider" aria-label={label} aria-valuemin={0} aria-valuemax={Math.round(max)} aria-valuenow={Math.round(value)} tabIndex={-1}
      onPointerDown={down}
      className="group relative flex h-5 flex-1 cursor-pointer items-center"
    >
      <div className="relative h-1 w-full overflow-hidden rounded-full bg-neutral-50/25">
        <div className="absolute inset-y-0 left-0 bg-neutral-50/30" style={{ width: `${bpct}%` }} />
        <div className="absolute inset-y-0 left-0 bg-neutral-50" style={{ width: `${pct}%` }} />
      </div>
      <div className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-neutral-50 opacity-0 transition-opacity group-hover:opacity-100" style={{ left: `${pct}%` }} />
    </div>
  );
};

/**
 * Our own player for the preview: play/pause, 10 seconds back and forward, a scrub bar, playback speed, repeat,
 * volume, and for video picture-in-picture and full screen. Click the video to play or pause.
 */
export const MediaPlayer = ({ src, kind, cover, onReady }: { src: string; kind: 'video' | 'audio'; cover?: React.ReactNode; onReady?: () => void }) => {
  const { t } = useTranslation();
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [buf, setBuf] = useState(0);
  const [muted, setMuted] = useState(false);
  const [vol, setVol] = useState(1);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const upd = () => {
      setTime(el.currentTime); setDur(el.duration || 0);
      try { setBuf(el.buffered.length ? el.buffered.end(el.buffered.length - 1) : 0); } catch { /* none yet */ }
    };
    const on = (n: string, f: () => void) => { el.addEventListener(n, f); return () => el.removeEventListener(n, f); };
    const offs = [
      on('timeupdate', upd), on('progress', upd), on('durationchange', upd),
      on('play', () => setPlaying(true)), on('pause', () => setPlaying(false)), on('ended', () => setPlaying(false)),
      on('loadeddata', () => onReady?.()), on('error', () => setFailed(true)),
    ];
    el.play().catch(() => { /* autoplay can be refused: the play button is there */ });
    return () => offs.forEach((f) => f());
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps

  const el = () => ref.current;
  const toggle = () => { const m = el(); if (!m) return; if (m.paused) m.play().catch(() => {}); else m.pause(); };
  const seek = (v: number) => { const m = el(); if (m) { m.currentTime = Math.max(0, Math.min(v, m.duration || v)); setTime(m.currentTime); } };
  const setVolume = (v: number) => { const m = el(); if (!m) return; m.volume = v; m.muted = v === 0; setVol(v); setMuted(v === 0); };
  const toggleMute = () => { const m = el(); if (!m) return; m.muted = !m.muted; setMuted(m.muted); };
  const pickRate = (r: number) => { const m = el(); if (m) m.playbackRate = r; setRate(r); setSpeedOpen(false); };
  const toggleLoop = () => { const m = el(); if (m) m.loop = !m.loop; setLoop((x) => !x); };

  if (failed) return <div className="text-[13px] text-zinc-400">{t('preview.cannotPlay')}</div>;

  const btn = 'rounded p-1 text-neutral-200 transition-colors hover:bg-neutral-50/[0.12]';
  const bar = (
    <div dir="ltr" className="flex w-full max-w-[640px] items-center gap-1.5 rounded-xl bg-neutral-800/90 px-2.5 py-1.5 text-neutral-100 shadow-lg">
      <button onClick={() => seek(time - 10)} aria-label={t('preview.back10')} title={t('preview.back10')} className={btn}><RotateCcw size={15} strokeWidth={1.7} /></button>
      <button onClick={toggle} aria-label={playing ? t('preview.pause') : t('preview.play')} className={btn}>
        {playing ? <Pause size={16} fill="currentColor" strokeWidth={0} /> : <Play size={16} fill="currentColor" strokeWidth={0} />}
      </button>
      <button onClick={() => seek(time + 10)} aria-label={t('preview.fwd10')} title={t('preview.fwd10')} className={btn}><RotateCw size={15} strokeWidth={1.7} /></button>
      <span className="tabular w-11 text-end text-[11px] text-neutral-300">{fmt(time)}</span>
      <Scrub value={time} max={dur} buffered={buf} onSeek={seek} label={t('preview.seek')} />
      <span className="tabular w-11 text-[11px] text-neutral-400">{fmt(dur)}</span>
      <div className="relative">
        <button onClick={() => setSpeedOpen((o) => !o)} aria-label={t('preview.speed')} title={t('preview.speed')} aria-expanded={speedOpen}
          className={`tabular min-w-[38px] rounded px-1.5 py-0.5 text-[11.5px] transition-colors hover:bg-neutral-50/[0.12] ${rate !== 1 ? 'text-neutral-50' : 'text-neutral-300'}`}>{rate}×</button>
        {speedOpen && (
          <div role="menu" className="absolute bottom-full left-1/2 mb-2 -translate-x-1/2 overflow-hidden rounded-lg bg-neutral-800 py-1 shadow-xl">
            {SPEEDS.map((r) => (
              <button key={r} role="menuitemradio" aria-checked={r === rate} onClick={() => pickRate(r)}
                className={`tabular block w-full px-4 py-1 text-[12px] transition-colors hover:bg-neutral-50/[0.1] ${r === rate ? 'text-neutral-50' : 'text-neutral-300'}`}>{r}×</button>
            ))}
          </div>
        )}
      </div>
      <button onClick={toggleLoop} aria-label={t('preview.loop')} title={t('preview.loop')} aria-pressed={loop} className={`${btn} ${loop ? 'bg-neutral-50/[0.16]' : ''}`}><Repeat size={14} strokeWidth={1.7} /></button>
      <button onClick={toggleMute} aria-label={t('preview.mute')} className={btn}>
        {muted || vol === 0 ? <VolumeX size={15} strokeWidth={1.7} /> : <Volume2 size={15} strokeWidth={1.7} />}
      </button>
      <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : vol} onChange={(e) => setVolume(Number(e.target.value))} aria-label={t('preview.volume')} className="rc-range rc-range-on-dark w-14" />
      {kind === 'video' && (
        <>
          {'requestPictureInPicture' in HTMLVideoElement.prototype && (
            <button onClick={() => (ref.current as HTMLVideoElement)?.requestPictureInPicture?.().catch(() => {})} aria-label={t('preview.pip')} title={t('preview.pip')} className={btn}><PictureInPicture2 size={15} strokeWidth={1.7} /></button>
          )}
          <button onClick={() => ref.current?.requestFullscreen?.().catch(() => {})} aria-label={t('preview.fullscreen')} title={t('preview.fullscreen')} className={btn}><Maximize2 size={14} strokeWidth={1.7} /></button>
        </>
      )}
    </div>
  );

  if (kind === 'audio') {
    return (
      <div className="flex w-full flex-col items-center gap-8 px-8">
        {cover}
        <audio ref={ref} src={src} preload="auto" />
        {bar}
      </div>
    );
  }
  return (
    <div className="group/video relative flex h-full w-full items-center justify-center bg-black">
      <video ref={ref} src={src} preload="auto" playsInline onClick={toggle} className="h-full w-full object-contain" />
      <div className={`absolute inset-x-0 bottom-4 flex justify-center px-6 transition-opacity duration-200 ${playing && !speedOpen ? 'opacity-0 group-hover/video:opacity-100' : 'opacity-100'}`}>{bar}</div>
    </div>
  );
};
export default MediaPlayer;
