import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { BODY_IMAGE_KEY, imageStore } from '@/core/imageStore';
import { useProjectStore } from '@/core/store';
import type { BodyRegionId, RegionStroke } from '@/types/project';
import { IconHand, IconZoomIn, IconZoomOut } from '@/components/icons';
import { applyStrokes, getBaseLabels, getPresentRegions, REGION_INFO, REGION_ORDER, renderLabels } from './bodyRegionsRuntime';

interface Props {
  onClose: () => void;
}

const MAX_DISPLAY_W = 780;
const MODAL_CHROME_H = 300;
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

/** Screen = photo × fit × zoom + pan (all in CSS pixels of the stage). */
interface View {
  zoom: number;
  panX: number;
  panY: number;
}

/**
 * Paint over the body photo to move skin from one region to another — for
 * where the automatic split guessed wrong (typically where an arm lies
 * against the torso). Strokes only ever relabel skin, so painting past the
 * silhouette is harmless.
 *
 * The stage can be zoomed (wheel at the cursor, +/− buttons) and moved
 * (hand tool, space, or middle/right mouse button) for fine edges.
 */
export function RegionEditModal({ onClose }: Props) {
  const savedStrokes = useProjectStore((s) => s.regionStrokes);
  const setRegionStrokes = useProjectStore((s) => s.setRegionStrokes);

  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  /** Photo → stage scale at zoom 1 (photo fitted into the stage). */
  const fitRef = useRef(1);
  const viewRef = useRef<View>({ zoom: 1, panX: 0, panY: 0 });
  const strokesRef = useRef<RegionStroke[]>(savedStrokes.map((s) => ({ ...s, points: [...s.points] })));
  const labelsCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintingRef = useRef(false);
  const panDragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const cursorRef = useRef<{ x: number; y: number } | null>(null);
  const spaceRef = useRef(false);

  const [dispW, setDispW] = useState(0);
  const [dispH, setDispH] = useState(0);
  const [region, setRegion] = useState<BodyRegionId>(() => getPresentRegions()[0] ?? 'torso');
  const [brush, setBrush] = useState(16);
  const [version, setVersion] = useState(0);
  const [present] = useState(getPresentRegions);
  const [zoomPct, setZoomPct] = useState(100);
  const [handTool, setHandTool] = useState(false);
  const [panning, setPanning] = useState(false);

  const scale = () => fitRef.current * viewRef.current.zoom;

  const drawBase = useCallback(() => {
    const canvas = baseCanvasRef.current;
    const entry = imageStore.get(BODY_IMAGE_KEY);
    if (!canvas || !entry || !dispW) return;
    const ctx = canvas.getContext('2d')!;
    const dpr = window.devicePixelRatio || 1;
    const v = viewRef.current;
    const s = fitRef.current * v.zoom;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * v.panX, dpr * v.panY);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(entry.img, 0, 0, entry.width, entry.height);
  }, [dispW]);

  const drawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    const entry = imageStore.get(BODY_IMAGE_KEY);
    if (!canvas || !entry || !dispW || !dispH) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const v = viewRef.current;
    const s = fitRef.current * v.zoom;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, dispW, dispH);

    ctx.save();
    ctx.translate(v.panX, v.panY);
    ctx.scale(s, s);
    if (labelsCanvasRef.current) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(labelsCanvasRef.current, 0, 0, entry.width, entry.height);
    }
    // The stroke being painted, until it is folded into the labels on release.
    const current = paintingRef.current ? strokesRef.current[strokesRef.current.length - 1] : null;
    if (current) {
      const [r, g, b] = REGION_INFO[current.region].color;
      ctx.strokeStyle = ctx.fillStyle = `rgba(${r},${g},${b},0.55)`;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const pts = current.points;
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, current.radius, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.lineWidth = current.radius * 2;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Brush outline under the cursor, at its real size on screen.
    const c = cursorRef.current;
    if (c && !panDragRef.current && !handTool && !spaceRef.current) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, brush, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(c.x, c.y, brush + 1.5, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.stroke();
    }
  }, [dispW, dispH, brush, handTool]);

  const redraw = useCallback(() => {
    drawBase();
    drawOverlay();
  }, [drawBase, drawOverlay]);

  /** Keeps the photo covering the stage (no scrolling it out of view). */
  const clampView = useCallback(
    (v: View): View => {
      const entry = imageStore.get(BODY_IMAGE_KEY);
      if (!entry) return v;
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom));
      const w = entry.width * fitRef.current * zoom;
      const h = entry.height * fitRef.current * zoom;
      const clampAxis = (pan: number, size: number, stage: number) =>
        size <= stage ? (stage - size) / 2 : Math.max(stage - size, Math.min(0, pan));
      return { zoom, panX: clampAxis(v.panX, w, dispW), panY: clampAxis(v.panY, h, dispH) };
    },
    [dispW, dispH]
  );

  const setView = useCallback(
    (v: View) => {
      viewRef.current = clampView(v);
      setZoomPct(Math.round(viewRef.current.zoom * 100));
      redraw();
    },
    [clampView, redraw]
  );

  /** Zooms keeping the stage point (sx, sy) fixed — the cursor for the wheel, the centre for the buttons. */
  const zoomAt = useCallback(
    (factor: number, sx: number, sy: number) => {
      const v = viewRef.current;
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom * factor));
      const k = zoom / v.zoom;
      setView({ zoom, panX: sx - (sx - v.panX) * k, panY: sy - (sy - v.panY) * k });
    },
    [setView]
  );

  useEffect(() => {
    const canvas = baseCanvasRef.current;
    const overlay = overlayCanvasRef.current;
    const entry = imageStore.get(BODY_IMAGE_KEY);
    if (!canvas || !overlay || !entry) return;
    const maxH = Math.max(260, Math.min(640, window.innerHeight - MODAL_CHROME_H));
    const maxW = Math.min(MAX_DISPLAY_W, window.innerWidth - 80);
    const s = Math.min(maxW / entry.width, maxH / entry.height, 1);
    fitRef.current = s;
    const w = Math.max(1, Math.round(entry.width * s));
    const h = Math.max(1, Math.round(entry.height * s));
    setDispW(w);
    setDispH(h);
    const dpr = window.devicePixelRatio || 1;
    for (const c of [canvas, overlay]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
      c.style.width = w + 'px';
      c.style.height = h + 'px';
    }
  }, []);

  useEffect(() => {
    redraw();
  }, [redraw]);

  // Re-label after every finished stroke, so the colours show the real result.
  useEffect(() => {
    const base = getBaseLabels();
    const entry = imageStore.get(BODY_IMAGE_KEY);
    if (!base || !entry) return;
    const labels = applyStrokes(base, strokesRef.current, base.width / entry.width);
    labelsCanvasRef.current = renderLabels(labels, null, 135);
    drawOverlay();
  }, [version, drawOverlay]);

  // Native listener: React's wheel handlers are passive, so preventDefault() would be ignored.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const delta = Math.max(-100, Math.min(100, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      zoomAt(Math.exp(-delta * 0.0025), e.clientX - rect.left, e.clientY - rect.top);
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // Space held = temporary hand tool, as in image editors.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT')) return;
      e.preventDefault();
      spaceRef.current = true;
      setPanning(true);
      drawOverlay();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceRef.current = false;
      if (!panDragRef.current) setPanning(false);
      drawOverlay();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [drawOverlay]);

  function stagePoint(e: ReactPointerEvent) {
    const rect = stageRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function toPhoto(e: ReactPointerEvent) {
    const p = stagePoint(e);
    const v = viewRef.current;
    const s = scale() || 1;
    return { x: (p.x - v.panX) / s, y: (p.y - v.panY) / s };
  }

  function onPointerDown(e: ReactPointerEvent) {
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    if (handTool || spaceRef.current || e.button === 1 || e.button === 2) {
      e.preventDefault();
      const p = stagePoint(e);
      panDragRef.current = { x: p.x, y: p.y, panX: viewRef.current.panX, panY: viewRef.current.panY };
      setPanning(true);
      drawOverlay();
      return;
    }
    if (e.button !== 0) return;
    paintingRef.current = true;
    strokesRef.current = [...strokesRef.current, { region, radius: brush / (scale() || 1), points: [toPhoto(e)] }];
    drawOverlay();
  }

  function onPointerMove(e: ReactPointerEvent) {
    cursorRef.current = stagePoint(e);
    const drag = panDragRef.current;
    if (drag) {
      const p = stagePoint(e);
      setView({ zoom: viewRef.current.zoom, panX: drag.panX + p.x - drag.x, panY: drag.panY + p.y - drag.y });
      return;
    }
    if (paintingRef.current) strokesRef.current[strokesRef.current.length - 1]?.points.push(toPhoto(e));
    drawOverlay();
  }

  function onPointerUp() {
    if (panDragRef.current) {
      panDragRef.current = null;
      if (!spaceRef.current) setPanning(false);
      drawOverlay();
      return;
    }
    if (!paintingRef.current) return;
    paintingRef.current = false;
    setVersion((v) => v + 1);
  }

  function onPointerLeave() {
    cursorRef.current = null;
    drawOverlay();
  }

  const strokeCount = strokesRef.current.length;
  const others = REGION_ORDER.filter((r) => !present.includes(r));
  const stageCursor = panning ? 'grabbing' : handTool ? 'grab' : 'none';

  return (
    <div className="modal-overlay" onPointerUp={onPointerUp}>
      <div className="modal region-edit-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="section-label" style={{ marginBottom: 0 }}>
            Correct body regions
          </div>
          <button className="btn icon small ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-hint">
          Pick a region and paint over the skin that belongs to it. Only skin is recoloured, so painting past the edge does no harm. “Left” and “right” refer to the side in the photo. The mouse wheel zooms; hold Space or the right mouse button to pan.
        </div>

        <div className="region-picker">
          {present.map((r) => (
            <button key={r} className={'btn small' + (region === r ? ' active' : '')} onClick={() => setRegion(r)}>
              <span className="region-swatch" style={{ background: `rgb(${REGION_INFO[r].color.join(',')})` }} />
              {REGION_INFO[r].label}
            </button>
          ))}
          {others.length > 0 && (
            <select
              className="select-field"
              style={{ width: 'auto', marginBottom: 0 }}
              value={others.includes(region) ? region : ''}
              onChange={(e) => e.target.value && setRegion(e.target.value as BodyRegionId)}
            >
              <option value="">More regions …</option>
              {others.map((r) => (
                <option key={r} value={r}>
                  {REGION_INFO[r].label}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="mark-toolbar">
          <label className="brush-field">
            Brush
            <input type="range" min={4} max={60} value={brush} onChange={(e) => setBrush(Number(e.target.value))} />
          </label>
          <div className="zoom-group">
            <button
              className="btn icon small ghost"
              title="Zoom out"
              aria-label="Zoom out"
              disabled={zoomPct <= MIN_ZOOM * 100}
              onClick={() => zoomAt(1 / 1.5, dispW / 2, dispH / 2)}
            >
              <IconZoomOut />
            </button>
            <button
              className="btn small ghost zoom-label"
              title="Show whole photo"
              onClick={() => setView({ zoom: 1, panX: 0, panY: 0 })}
            >
              {zoomPct}%
            </button>
            <button
              className="btn icon small ghost"
              title="Zoom in"
              aria-label="Zoom in"
              disabled={zoomPct >= MAX_ZOOM * 100}
              onClick={() => zoomAt(1.5, dispW / 2, dispH / 2)}
            >
              <IconZoomIn />
            </button>
            <button
              className={'btn icon small ghost' + (handTool ? ' active' : '')}
              title="Pan view (or hold Space)"
              aria-label="Pan view"
              aria-pressed={handTool}
              onClick={() => setHandTool((h) => !h)}
            >
              <IconHand />
            </button>
          </div>
          <div style={{ flex: 1 }} />
          <button
            className="btn small ghost"
            disabled={!strokeCount}
            onClick={() => {
              strokesRef.current = strokesRef.current.slice(0, -1);
              setVersion((v) => v + 1);
            }}
          >
            Undo
          </button>
          <button
            className="btn small ghost"
            disabled={!strokeCount}
            title="Back to automatic detection"
            onClick={() => {
              strokesRef.current = [];
              setVersion((v) => v + 1);
            }}
          >
            Discard all corrections
          </button>
        </div>

        <div
          ref={stageRef}
          className="region-stage mark-stage"
          style={{ width: dispW || undefined, height: dispH || undefined, cursor: stageCursor }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          onContextMenu={(e) => e.preventDefault()}
        >
          <canvas ref={baseCanvasRef} />
          <canvas ref={overlayCanvasRef} className="mark-overlay" />
        </div>

        <div className="modal-actions">
          <div className="status-line" style={{ marginTop: 0 }}>
            {strokeCount ? `${strokeCount} correction${strokeCount === 1 ? '' : 's'}` : 'Automatic detection'}
          </div>
          <div style={{ flex: 1 }} />
          <button className="btn small ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn small primary"
            onClick={() => {
              setRegionStrokes(strokesRef.current);
              onClose();
            }}
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
}
