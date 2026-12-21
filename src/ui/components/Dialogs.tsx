import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2 } from 'lucide-react';

const Backdrop = ({ children, onClose }: { children: React.ReactNode; onClose: () => void }) => createPortal(
  <div className="fixed inset-0 z-[110] flex items-center justify-center bg-scrim/55 backdrop-blur-sm" onMouseDown={onClose} dir="rtl">
    <div
      onMouseDown={(e) => e.stopPropagation()}
      className="w-[360px] rounded-xl border border-white/10 bg-modal p-5 text-zinc-200 shadow-2xl"
    >
      {children}
    </div>
  </div>,
  document.body,
);

const btn = 'rounded-md px-3.5 py-1.5 text-[13px] transition-colors';

/** Asks for a single line of text (rename, new folder). */
export const PromptDialog = ({
  title, initial = '', confirmLabel, cancelLabel, placeholder, selectBase, onSubmit, onClose,
}: {
  title: string; initial?: string; confirmLabel: string; cancelLabel: string; placeholder?: string;
  selectBase?: boolean; onSubmit: (value: string) => void; onClose: () => void;
}) => {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, selectBase && dot > 0 ? dot : initial.length);
  }, []);
  const submit = () => { const v = value.trim(); if (v && !/[\\/]/.test(v)) onSubmit(v); };
  return (
    <Backdrop onClose={onClose}>
      <div className="mb-3 text-sm font-medium">{title}</div>
      <input
        ref={ref}
        dir="auto"
        value={value}
        placeholder={placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onClose(); }}
        className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm outline-none focus:border-sky-400/60"
      />
      <div className="mt-4 flex justify-start gap-2">
        <button onClick={submit} className={`${btn} bg-sky-500/90 text-onaccent hover:bg-sky-500`}>{confirmLabel}</button>
        <button onClick={onClose} className={`${btn} text-zinc-300 hover:bg-white/[0.06]`}>{cancelLabel}</button>
      </div>
    </Backdrop>
  );
};

export const ConfirmDialog = ({
  title, message, confirmLabel, cancelLabel, danger, onConfirm, onClose,
}: {
  title: string; message: string; confirmLabel: string; cancelLabel: string; danger?: boolean;
  onConfirm: () => void; onClose: () => void;
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === 'Enter') onConfirm(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onConfirm]);
  return (
    <Backdrop onClose={onClose}>
      <div className="mb-2 text-sm font-medium">{title}</div>
      <div className="text-[13px] leading-relaxed text-zinc-400">{message}</div>
      <div className="mt-4 flex justify-start gap-2">
        <button onClick={onConfirm} className={`${btn} text-onaccent ${danger ? 'bg-red-500/85 hover:bg-red-500' : 'bg-sky-500/90 hover:bg-sky-500'}`}>{confirmLabel}</button>
        <button onClick={onClose} className={`${btn} text-zinc-300 hover:bg-white/[0.06]`}>{cancelLabel}</button>
      </div>
    </Backdrop>
  );
};

export const Toast = ({ message, kind, onDone }: { message: string; kind: 'ok' | 'error'; onDone: () => void }) => {
  useEffect(() => { const t = setTimeout(onDone, Math.max(2600, Math.min(7000, message.length * 70))); return () => clearTimeout(t); }, [message]);
  const ok = kind === 'ok';
  return (
    // sits above the transfers bar, not on its edge
    <div className="pointer-events-none fixed bottom-14 left-1/2 z-[120] -translate-x-1/2" dir="rtl" role="status" aria-live="polite">
      <div className="flex max-w-[min(520px,90vw)] items-center gap-2.5 rounded-lg border border-white/[0.12] bg-pop px-3.5 py-2.5 text-[13px] text-zinc-100 shadow-[0_8px_28px_rgba(0,0,0,0.3)]">
        {ok ? <CheckCircle2 size={16} strokeWidth={1.8} className="shrink-0 text-green-400" /> : <AlertCircle size={16} strokeWidth={1.8} className="shrink-0 text-red-400" />}
        <span dir="auto" className="min-w-0 break-words">{message}</span>
      </div>
    </div>
  );
};
