import React, { useEffect, useRef, useState } from 'react';

const MIN = 1; const MAX = 8;

/**
 * A picture you can zoom like in Preview: pinch with two fingers on the trackpad (or Ctrl/Cmd + scroll), double-click to
 * zoom in/out, and when zoomed, drag or scroll with two fingers to move around. The point under the fingers stays put.
 */
export const ZoomImage = ({ src, alt, className, onLoad, onError }: {
  src: string; alt: string; className?: string; onLoad?: () => void; onError?: () => void;
}) => {
  const box = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const state = useRef({ z: 1, x: 0, y: 0 });
  state.current = { z, x: pan.x, y: pan.y };

  useEffect(() => { setZ(1); setPan({ x: 0, y: 0 }); }, [src]);

  /** zoom to `next` keeping the screen point (cx, cy) fixed (coordinates relative to the box centre) */
  const zoomAt = (next: number, cx: number, cy: number) => {
    const { z: cur, x, y } = state.current;
    const nz = Math.min(MAX, Math.max(MIN, next));
    if (nz === cur) return;
    const k = nz / cur;
    const nx = nz === 1 ? 0 : cx - (cx - x) * k;
    const ny = nz === 1 ? 0 : cy - (cy - y) * k;
    setZ(nz); setPan({ x: nx, y: ny });
  };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect();
      const cx = e.clientX - (r.left + r.width / 2); const cy = e.clientY - (r.top + r.height / 2);
      if (e.ctrlKey || e.metaKey) { // trackpad pinch arrives as ctrl + wheel
        e.preventDefault();
        zoomAt(state.current.z * Math.exp(-e.deltaY * 0.01), cx, cy);
      } else if (state.current.z > 1) {
        e.preventDefault();
        setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const drag = (e: React.PointerEvent) => {
    if (state.current.z <= 1 || e.button !== 0) return;
    e.preventDefault();
    const sx = e.clientX; const sy = e.clientY; const { x, y } = state.current;
    const move = (ev: PointerEvent) => setPan({ x: x + ev.clientX - sx, y: y + ev.clientY - sy });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const dbl = (e: React.MouseEvent) => {
    const r = box.current!.getBoundingClientRect();
    zoomAt(state.current.z > 1 ? 1 : 2.5, e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2));
  };

  return (
    <div
      ref={box} onPointerDown={drag} onDoubleClick={dbl}
      className={`relative h-full w-full overflow-hidden ${z > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
    >
      <img
        src={src} alt={alt} draggable={false} onLoad={onLoad} onError={onError}
        style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${z})`, transformOrigin: 'center center' }}
        className={`h-full w-full select-none object-contain ${className ?? ''}`}
      />
      {z > 1 && (
        <button onClick={() => { setZ(1); setPan({ x: 0, y: 0 }); }} className="tabular absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-neutral-800/90 px-2 py-0.5 text-[11.5px] text-neutral-100">
          {Math.round(z * 100)}%
        </button>
      )}
    </div>
  );
};
export default ZoomImage;
