import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Minus, PanelRight, Plus } from 'lucide-react';
import { useTranslation } from '../../i18n/context';

type PdfDoc = { numPages: number; getPage: (n: number) => Promise<any>; destroy: () => Promise<void> };

/** Loads pdf.js only when a PDF is opened, so it costs nothing otherwise. */
const loadPdfJs = async () => {
  const lib: any = await import('pdfjs-dist');
  if (!lib.GlobalWorkerOptions.workerSrc) {
    const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    lib.GlobalWorkerOptions.workerSrc = worker.default;
  }
  return lib;
};

/** One page drawn on a canvas, only when it comes near the visible area. Its box has the right size from the start. */
const PageCanvas = ({ doc, n, scale, base, root, onRendered, className = '' }: {
  doc: PdfDoc; n: number; scale: number; base: { w: number; h: number }; root: HTMLElement | null; onRendered?: () => void; className?: string;
}) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: base.w * scale, h: base.h * scale });
  const [near, setNear] = useState(false);
  // new zoom: the box takes its new size at once (the old drawing is stretched until the sharp one is ready)
  useLayoutEffect(() => { setSize((s) => { const ratio = s.w / s.h; return { w: ratio * base.h * scale, h: base.h * scale }; }); }, [scale]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { setNear(true); io.disconnect(); } }, { root, rootMargin: '800px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near) return;
    let task: any; let off = false;
    doc.getPage(n).then((p: any) => {
      if (off || !canvas.current) return;
      const css = p.getViewport({ scale });
      setSize({ w: css.width, h: css.height });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const v = p.getViewport({ scale: scale * dpr });
      const c = canvas.current; c.width = Math.floor(v.width); c.height = Math.floor(v.height);
      task = p.render({ canvasContext: c.getContext('2d'), viewport: v });
      task.promise.then(() => { if (!off) onRendered?.(); }).catch(() => {});
    });
    return () => { off = true; try { task?.cancel(); } catch { /* finished */ } };
  }, [doc, n, scale, near]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} data-page={n} className={`shrink-0 overflow-hidden bg-white ${className}`} style={{ width: size.w, height: size.h }}>
      <canvas ref={canvas} style={{ width: size.w, height: size.h }} />
    </div>
  );
};

const THUMB_W = 104;

/**
 * PDF viewer for the preview: the pages scroll in the middle, a column of small pages on the side to jump around,
 * and a plain bar with the page number and zoom. The whole file is read in ONE request (fast from the cloud too).
 */
export const PdfView = ({ url, onReady }: { url: string; onReady?: () => void }) => {
  const { t } = useTranslation();
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [base, setBase] = useState<{ w: number; h: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [thumbs, setThumbs] = useState(true);
  const [main, setMain] = useState<HTMLDivElement | null>(null);
  const [side, setSide] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    let off = false; let loaded: PdfDoc | null = null;
    setDoc(null); setErr(null); setZoom(1); setPage(1); setPageInput('1');
    loadPdfJs().then(async (lib) => {
      // one plain download instead of many small range requests: each request to a cloud drive costs a round trip
      const d: PdfDoc = await lib.getDocument({ url, disableRange: true, disableAutoFetch: true, isEvalSupported: false }).promise;
      if (off) { d.destroy(); return; }
      loaded = d;
      const p = await d.getPage(1);
      const v = p.getViewport({ scale: 1 });
      setBase({ w: v.width, h: v.height });
      setDoc(d);
    }).catch((e) => { if (!off) setErr(String(e?.message || e)); });
    return () => { off = true; loaded?.destroy().catch(() => {}); };
  }, [url]);

  // fit the page width to the reading area
  useEffect(() => {
    if (!main || !base) return;
    const calc = () => setFit(Math.max(0.3, Math.min(1.6, (main.clientWidth - 56) / base.w)));
    calc();
    const ro = new ResizeObserver(calc); ro.observe(main);
    return () => ro.disconnect();
  }, [main, base]);

  const scale = fit * zoom;
  const pagesBox = useRef<HTMLDivElement>(null);

  // Pinch with two fingers (arrives as ctrl + wheel): scale the pages live with CSS, and draw them sharp once the fingers stop.
  const pinch = useRef<{ f: number; ox: number; oy: number; timer: number } | null>(null);
  useEffect(() => {
    if (!main) return;
    const wheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = main.getBoundingClientRect();
      const p = pinch.current ?? { f: 1, ox: e.clientX - r.left + main.scrollLeft, oy: e.clientY - r.top + main.scrollTop, timer: 0 };
      p.f = Math.min(4 / zoomRef.current, Math.max(0.4 / zoomRef.current, p.f * Math.exp(-e.deltaY * 0.01)));
      pinch.current = p;
      const box = pagesBox.current;
      if (box) { box.style.transformOrigin = `${p.ox}px ${p.oy}px`; box.style.transform = `scale(${p.f})`; }
      window.clearTimeout(p.timer);
      p.timer = window.setTimeout(() => {
        const done = pinch.current; pinch.current = null;
        if (!done) return;
        const vx = done.ox - main.scrollLeft; const vy = done.oy - main.scrollTop; // where the fingers were on screen
        if (box) { box.style.transform = ''; box.style.transformOrigin = ''; }
        setZoom((z) => Math.min(4, Math.max(0.4, z * done.f)));
        requestAnimationFrame(() => { main.scrollLeft = done.ox * done.f - vx; main.scrollTop = done.oy * done.f - vy; });
      }, 160);
    };
    main.addEventListener('wheel', wheel, { passive: false });
    return () => main.removeEventListener('wheel', wheel);
  }, [main]);

  // which page is on screen
  const onScroll = useCallback(() => {
    if (!main) return;
    const mid = main.scrollTop + main.clientHeight * 0.35;
    const pages = main.querySelectorAll<HTMLElement>('[data-page]');
    let cur = 1;
    for (const el of Array.from(pages)) { if (el.offsetTop <= mid) cur = Number(el.dataset.page); else break; }
    setPage(cur); setPageInput(String(cur));
  }, [main]);

  // keep the current small page visible in the side column
  useEffect(() => {
    const el = side?.querySelector<HTMLElement>(`[data-thumb="${page}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [page, side]);

  const goTo = (n: number) => {
    if (!doc || !main) return;
    const p = Math.max(1, Math.min(doc.numPages, n));
    const el = main.querySelector<HTMLElement>(`[data-page="${p}"]`);
    if (el) main.scrollTo({ top: el.offsetTop - 16, behavior: 'smooth' });
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); setZoom((z) => Math.min(4, z * 1.2)); }
      if (e.key === '-') { e.preventDefault(); setZoom((z) => Math.max(0.4, z / 1.2)); }
      if (e.key === '0') { e.preventDefault(); setZoom(1); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  if (err) return <div className="p-6 text-center text-[13px] text-zinc-400">{t('preview.error', { error: err })}</div>;
  if (!doc || !base) return null; // the quick-look window shows its loading ring meanwhile

  const count = Math.min(doc.numPages, 1000);
  const tb = 'rounded p-1 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100';
  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-white/[0.07] px-2 text-[12.5px] text-zinc-300">
        <button onClick={() => setThumbs((v) => !v)} aria-pressed={thumbs} aria-label={t('preview.pagesPanel')} title={t('preview.pagesPanel')} className={`${tb} ${thumbs ? 'bg-white/[0.08] text-zinc-100' : ''}`}><PanelRight size={15} strokeWidth={1.6} /></button>
        <div className="mx-2 flex items-center gap-1.5">
          <span>{t('preview.page')}</span>
          <input
            value={pageInput} inputMode="numeric" aria-label={t('preview.page')}
            onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') goTo(Number(pageInput) || 1); }}
            onBlur={() => setPageInput(String(page))}
            className="tabular w-10 rounded border border-white/[0.12] bg-transparent px-1 py-0.5 text-center text-[12px] outline-none focus:border-sky-400/60"
          />
          <span className="text-zinc-500">{t('preview.ofPages', { count: doc.numPages })}</span>
        </div>
        <div className="flex-1" />
        <button onClick={() => setZoom((z) => Math.max(0.4, z / 1.2))} aria-label={t('preview.zoomOut')} title={t('preview.zoomOut')} className={tb}><Minus size={15} /></button>
        <button onClick={() => setZoom(1)} title={t('preview.fitWidth')} className="tabular w-12 rounded py-0.5 text-center text-[12px] text-zinc-300 hover:bg-white/[0.08]">{Math.round(scale * 100)}%</button>
        <button onClick={() => setZoom((z) => Math.min(4, z * 1.2))} aria-label={t('preview.zoomIn')} title={t('preview.zoomIn')} className={tb}><Plus size={15} /></button>
      </div>
      <div className="flex min-h-0 flex-1">
        {thumbs && (
          <div ref={setSide} className="w-[148px] shrink-0 overflow-y-auto border-e border-white/[0.07] bg-black/10 py-3" aria-label={t('preview.pagesPanel')}>
            {Array.from({ length: count }, (_, i) => (
              <button key={i} data-thumb={i + 1} onClick={() => goTo(i + 1)} aria-label={t('preview.goPage', { n: i + 1 })} className="flex w-full flex-col items-center gap-1 py-1.5">
                <span className={`block rounded-[2px] p-[3px] ${page === i + 1 ? 'bg-sky-500/70' : 'bg-transparent'}`}>
                  <PageCanvas doc={doc} n={i + 1} scale={THUMB_W / base.w} base={base} root={side} className="shadow-[0_1px_3px_rgba(0,0,0,0.3)]" />
                </span>
                <span className={`tabular text-[11px] ${page === i + 1 ? 'text-zinc-100' : 'text-zinc-500'}`}>{i + 1}</span>
              </button>
            ))}
          </div>
        )}
        <div ref={setMain} onScroll={onScroll} className="relative min-w-0 flex-1 overflow-auto bg-neutral-500/15">
          <div ref={pagesBox} className="flex min-w-fit flex-col items-center gap-4 px-7 py-4">
            {Array.from({ length: count }, (_, i) => (
              <PageCanvas key={i} doc={doc} n={i + 1} scale={scale} base={base} root={main}
                onRendered={i === 0 ? onReady : undefined} className="shadow-[0_1px_4px_rgba(0,0,0,0.3)]" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
export default PdfView;
