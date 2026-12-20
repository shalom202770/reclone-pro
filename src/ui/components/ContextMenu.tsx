import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface MenuEntry {
  key: string;
  label: string;
  icon?: React.ReactNode;
  danger?: boolean;
  onSelect: () => void;
}
export type MenuItem = MenuEntry | 'separator';

/** Dark context menu, positioned at the cursor and kept inside the window. */
export const ContextMenu = ({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
  }, [x, y, items.length]);

  useEffect(() => {
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      dir="rtl"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[100] min-w-[190px] rounded-lg border border-white/10 bg-pop/95 backdrop-blur-xl p-1 text-[13px] text-zinc-200 shadow-2xl"
    >
      {items.map((it, i) =>
        it === 'separator' ? (
          <div key={`s${i}`} className="my-1 h-px bg-white/[0.08]" />
        ) : (
          <button
            key={it.key}
            onClick={() => { onClose(); it.onSelect(); }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start transition-colors ${
              it.danger ? 'text-red-300 hover:bg-red-500/15' : 'hover:bg-sky-500/15'
            }`}
          >
            <span className="flex w-4 justify-center text-zinc-400">{it.icon}</span>
            <span>{it.label}</span>
          </button>
        ),
      )}
    </div>,
    document.body,
  );
};
export default ContextMenu;
