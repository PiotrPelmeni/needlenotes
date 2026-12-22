import { useCallback, useEffect, useRef } from 'react';
import { clampZoom, useProjectStore } from '@/core/store';
import { Canvas2DRenderer } from '@/rendering/Canvas2DRenderer';
import type { ViewTransform } from '@/editor/transforms/geometry';
import { useCanvasInteraction } from '@/editor/interaction/useCanvasInteraction';
import { onCutoutUpdate } from '@/features/cutout/cutoutRuntime';
import { onSkinMaskUpdate } from '@/features/skin-detection/skinMaskRuntime';
import { onBodyRegionsUpdate } from '@/features/body-regions/bodyRegionsRuntime';

const renderer = new Canvas2DRenderer();

interface EditorCanvasProps {
  onZoomLabel: (pct: number) => void;
}

export function EditorCanvas({ onZoomLabel }: EditorCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<ViewTransform>({ scale: 1, offsetX: 0, offsetY: 0 });
  const rafRef = useRef<number | null>(null);

  const bodyImage = useProjectStore((s) => s.bodyImage);
  const tattoos = useProjectStore((s) => s.tattoos);
  const selectedId = useProjectStore((s) => s.selectedId);
  const featureFlags = useProjectStore((s) => s.featureFlags);
  const zoomFactor = useProjectStore((s) => s.zoomFactor);
  const pan = useProjectStore((s) => s.pan);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const rect = wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!bodyImage) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const result = renderer.renderEditorFrame({
      ctx,
      dpr,
      viewportW: rect.width,
      viewportH: rect.height,
      bodyImage,
      tattoos,
      selectedId,
      featureFlags,
      zoomFactor,
      pan
    });
    viewRef.current = { scale: result.editorScale, offsetX: result.offsetX, offsetY: result.offsetY };

    const fit = Math.min(rect.width / bodyImage.width, rect.height / bodyImage.height) * 0.94;
    onZoomLabel(Math.round((result.editorScale / fit) * 100));
  }, [bodyImage, tattoos, selectedId, featureFlags, zoomFactor, pan, onZoomLabel]);

  const requestDraw = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      draw();
    });
  }, [draw]);

  useEffect(() => {
    requestDraw();
  }, [draw, requestDraw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => requestDraw());
    ro.observe(wrap);
    window.addEventListener('resize', requestDraw);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', requestDraw);
    };
  }, [requestDraw]);

  useEffect(() => onCutoutUpdate(() => requestDraw()), [requestDraw]);
  // Warp, skin clipping and the form map all wait on the skin mask.
  useEffect(() => onSkinMaskUpdate(() => requestDraw()), [requestDraw]);
  // Region clipping and the hover highlight wait on the body regions.
  useEffect(() => onBodyRegionsUpdate(() => requestDraw()), [requestDraw]);

  const interaction = useCanvasInteraction({ canvasRef, viewRef, requestDraw });

  // Native listener: React registers wheel handlers as passive, so preventDefault() would be ignored there.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const onWheel = (e: WheelEvent) => {
      const store = useProjectStore.getState();
      const view = viewRef.current;
      if (!store.bodyImage || !view || !(store.wheelZoomEnabled || e.ctrlKey)) return;
      e.preventDefault();

      // Keep the photo point under the cursor fixed while zooming.
      const rect = wrap.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      const delta = Math.max(-100, Math.min(100, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      const zoom = clampZoom(store.zoomFactor * Math.exp(-delta * 0.002));
      const scale = view.scale * (zoom / store.zoomFactor);
      const k = scale / view.scale;
      const offsetX = cx - (cx - view.offsetX) * k;
      const offsetY = cy - (cy - view.offsetY) * k;
      store.setView(zoom, {
        x: offsetX - (rect.width - store.bodyImage.width * scale) / 2,
        y: offsetY - (rect.height - store.bodyImage.height * scale) / 2
      });
    };
    wrap.addEventListener('wheel', onWheel, { passive: false });
    return () => wrap.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <div className="canvas-wrap" id="canvasWrap" ref={wrapRef}>
      <canvas
        id="editorCanvas"
        ref={canvasRef}
        onPointerDown={interaction.onPointerDown}
        onPointerMove={interaction.onPointerMove}
        onPointerUp={interaction.onPointerUp}
        onPointerCancel={interaction.onPointerCancel}
      />
    </div>
  );
}
