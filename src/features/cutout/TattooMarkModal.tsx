import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { imageStore } from '@/core/imageStore';
import type { MarkStroke, StrokeKind, Tattoo } from '@/types/project';
import { buildWorkingImage, type WorkingImage } from './workingImage';
import { computeInkMask } from './inkMask';

interface Props {
  tattoo: Tattoo;
  onApply: (strokes: MarkStroke[]) => void;
  onClose: () => void;
}

const MAX_DISPLAY_W = 640;
/** Leaves room for the modal's header, hint, toolbar and action row on short screens. */
const MODAL_CHROME_H = 330;
const INK_COLOR = 'rgba(224, 87, 79, 0.75)';
const SKIN_COLOR = 'rgba(90, 170, 255, 0.75)';

/**
 * "Click or scribble, then detect": the user paints over the
 * tattoo (and optionally over skin they want excluded) and immediately sees
 * what the detection makes of it, so they can add another stroke where it
 * missed something instead of fighting a tolerance slider.
 */
export function TattooMarkModal({ tattoo, onApply, onClose }: Props) {
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const scaleRef = useRef(1);
  const workRef = useRef<WorkingImage | null>(null);
  const strokesRef = useRef<MarkStroke[]>(tattoo.cutout.strokes);
  const paintingRef = useRef(false);
  const previewRef = useRef<HTMLCanvasElement | null>(null);

  const [dispW, setDispW] = useState(0);
  const [dispH, setDispH] = useState(0);
  const [mode, setMode] = useState<StrokeKind>('ink');
  const [brush, setBrush] = useState(14);
  const [version, setVersion] = useState(0);
  const [coverage, setCoverage] = useState<number | null>(null);

  const drawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || !dispW || !dispH) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, dispW, dispH);

    if (previewRef.current) {
      ctx.drawImage(previewRef.current, 0, 0, dispW, dispH);
    }

    const s = scaleRef.current;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of strokesRef.current) {
      const color = stroke.kind === 'ink' ? INK_COLOR : SKIN_COLOR;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      const r = Math.max(0.5, stroke.radius * s);
      const pts = stroke.points;
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0].x * s, pts[0].y * s, r, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.lineWidth = r * 2;
      ctx.beginPath();
      ctx.moveTo(pts[0].x * s, pts[0].y * s);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * s, pts[i].y * s);
      ctx.stroke();
    }
  }, [dispW, dispH]);

  useEffect(() => {
    const canvas = baseCanvasRef.current;
    const overlay = overlayCanvasRef.current;
    const entry = imageStore.get(tattoo.id);
    if (!canvas || !overlay || !entry) return;

    const maxH = Math.max(240, Math.min(520, window.innerHeight - MODAL_CHROME_H));
    const s = Math.min(MAX_DISPLAY_W / tattoo.naturalWidth, maxH / tattoo.naturalHeight, 1);
    scaleRef.current = s;
    const w = Math.max(1, Math.round(tattoo.naturalWidth * s));
    const h = Math.max(1, Math.round(tattoo.naturalHeight * s));
    setDispW(w);
    setDispH(h);

    const dpr = window.devicePixelRatio || 1;
    for (const c of [canvas, overlay]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = w + 'px';
      c.style.height = h + 'px';
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(entry.img, 0, 0, w, h);

    workRef.current = buildWorkingImage(entry.img, tattoo.naturalWidth, tattoo.naturalHeight);
    setVersion((v) => v + 1);
  }, [tattoo]);

  // Recompute the detection preview whenever a stroke was finished/removed.
  useEffect(() => {
    const work = workRef.current;
    if (!work) return;

    const strokes = strokesRef.current;
    if (!strokes.some((st) => st.kind === 'ink' && st.points.length > 0)) {
      previewRef.current = null;
      setCoverage(null);
      drawOverlay();
      return;
    }

    const { rgba, ww, wh, ratio } = work;
    const result = computeInkMask({ rgba, ww, wh, ratio, strokes, sensitivity: tattoo.cutout.sensitivity });
    if (!result) {
      previewRef.current = null;
      setCoverage(null);
      drawOverlay();
      return;
    }
    const mask = result.support;

    const tint = document.createElement('canvas');
    tint.width = ww;
    tint.height = wh;
    const tctx = tint.getContext('2d')!;
    const img = tctx.createImageData(ww, wh);
    let marked = 0;
    for (let i = 0; i < ww * wh; i++) {
      if (!mask[i]) continue;
      marked++;
      const o = i * 4;
      img.data[o] = 198;
      img.data[o + 1] = 152;
      img.data[o + 2] = 46;
      img.data[o + 3] = 150;
    }
    tctx.putImageData(img, 0, 0);
    previewRef.current = tint;
    setCoverage(marked);
    drawOverlay();
  }, [version, tattoo.cutout.sensitivity, drawOverlay]);

  function toNatural(e: ReactPointerEvent) {
    const rect = stageRef.current!.getBoundingClientRect();
    const s = scaleRef.current || 1;
    return { x: (e.clientX - rect.left) / s, y: (e.clientY - rect.top) / s };
  }

  function onPointerDown(e: ReactPointerEvent) {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    paintingRef.current = true;
    const radius = brush / (scaleRef.current || 1);
    strokesRef.current = [...strokesRef.current, { kind: mode, radius, points: [toNatural(e)] }];
    drawOverlay();
  }

  function onPointerMove(e: ReactPointerEvent) {
    if (!paintingRef.current) return;
    const current = strokesRef.current[strokesRef.current.length - 1];
    if (!current) return;
    current.points.push(toNatural(e));
    drawOverlay();
  }

  function onPointerUp() {
    if (!paintingRef.current) return;
    paintingRef.current = false;
    // New array identity so the runtime's cache treats this as a change.
    strokesRef.current = strokesRef.current.map((s) => ({ ...s, points: [...s.points] }));
    setVersion((v) => v + 1);
  }

  function undoStroke() {
    strokesRef.current = strokesRef.current.slice(0, -1);
    setVersion((v) => v + 1);
  }

  function clearStrokes() {
    strokesRef.current = [];
    setVersion((v) => v + 1);
  }

  const strokeCount = strokesRef.current.length;

  return (
    <div className="modal-overlay" onPointerUp={onPointerUp}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="section-label" style={{ marginBottom: 0 }}>
            Mark tattoo
          </div>
          <button className="btn icon small ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-hint">
          Click the tattoo or scribble over it — detection grows from there across connected areas of matching colour (marked in gold). Each separate area needs its own stroke. Use “Skin” to exclude areas that were detected by mistake.
        </div>

        <div className="mark-toolbar">
          <button className={'btn small' + (mode === 'ink' ? ' active' : '')} onClick={() => setMode('ink')}>
            <span className="swatch ink" /> Tattoo
          </button>
          <button className={'btn small' + (mode === 'skin' ? ' active' : '')} onClick={() => setMode('skin')}>
            <span className="swatch skin" /> Skin
          </button>
          <label className="brush-field">
            Brush
            <input type="range" min={3} max={40} value={brush} onChange={(e) => setBrush(Number(e.target.value))} />
          </label>
          <div style={{ flex: 1 }} />
          <button className="btn small ghost" disabled={!strokeCount} onClick={undoStroke}>
            Undo
          </button>
          <button className="btn small ghost" disabled={!strokeCount} onClick={clearStrokes}>
            Clear all
          </button>
        </div>

        <div
          ref={stageRef}
          className="region-stage mark-stage"
          style={{ width: dispW || undefined, height: dispH || undefined }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
        >
          <canvas ref={baseCanvasRef} />
          <canvas ref={overlayCanvasRef} className="mark-overlay" />
        </div>

        <div className="modal-actions">
          <div className="status-line" style={{ marginTop: 0 }}>
            {coverage === null
              ? 'Nothing marked yet.'
              : coverage === 0
                ? 'No area detected — use a bigger brush or more strokes.'
                : `Detected: ${strokeCount} marking${strokeCount === 1 ? '' : 's'}.`}
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn small ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn small primary" onClick={() => onApply(strokesRef.current)}>
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
