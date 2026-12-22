import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Tattoo } from '@/types/project';
import { useProjectStore } from '@/core/store';
import { clientToProject, hitTestBody, hitTestHandles, localPointOf, type ViewTransform } from '@/editor/transforms/geometry';

type DragMode = 'move' | 'scale' | 'rotate';

interface DragState {
  mode: DragMode;
  target: Tattoo;
  startPX: number;
  startPY: number;
  startX: number;
  startY: number;
  startScale: number;
  startRotation: number;
  startDist: number;
}

interface GestureState {
  startDist: number;
  startAngle: number;
  mode: 'tattoo' | 'canvas';
  targetId: string | null;
  startZoom: number;
  startTattooScale: number;
  startTattooRotation: number;
}

interface UseCanvasInteractionArgs {
  canvasRef: RefObject<HTMLCanvasElement>;
  viewRef: RefObject<ViewTransform>;
  requestDraw: () => void;
}

export function useCanvasInteraction({ canvasRef, viewRef, requestDraw }: UseCanvasInteractionArgs) {
  const dragRef = useRef<DragState | null>(null);
  const gestureRef = useRef<GestureState | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const panRef = useRef<{ startClientX: number; startClientY: number; startPanX: number; startPanY: number } | null>(null);

  const startTwoFingerGesture = useCallback(() => {
    const canvas = canvasRef.current;
    const view = viewRef.current;
    if (!canvas || !view) return;
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) return;
    const midClientX = (pts[0].x + pts[1].x) / 2;
    const midClientY = (pts[0].y + pts[1].y) / 2;
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
    const angle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
    const rect = canvas.getBoundingClientRect();
    const midProject = clientToProject(midClientX, midClientY, rect, view);

    const store = useProjectStore.getState();
    const sel = store.tattoos.find((t) => t.id === store.selectedId) ?? null;
    const overSelected = !!(sel && sel.visible && hitTestBody(sel, midProject.x, midProject.y));

    gestureRef.current = {
      startDist: dist,
      startAngle: angle,
      mode: overSelected ? 'tattoo' : 'canvas',
      targetId: overSelected ? sel!.id : null,
      startZoom: store.zoomFactor,
      startTattooScale: overSelected ? sel!.transform.scale : 1,
      startTattooRotation: overSelected ? sel!.transform.rotation : 0
    };
  }, [canvasRef, viewRef]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const store = useProjectStore.getState();
      if (!store.bodyImage) return;
      const canvas = canvasRef.current;
      const view = viewRef.current;
      if (!canvas || !view) return;

      canvas.setPointerCapture(e.pointerId);
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 2) {
        dragRef.current = null;
        panRef.current = null;
        startTwoFingerGesture();
        return;
      }
      if (pointersRef.current.size > 2) return;

      if (store.panModeEnabled && e.button === 0) {
        panRef.current = { startClientX: e.clientX, startClientY: e.clientY, startPanX: store.pan.x, startPanY: store.pan.y };
        canvas.style.cursor = 'grabbing';
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const p = clientToProject(e.clientX, e.clientY, rect, view);
      const sel = store.tattoos.find((t) => t.id === store.selectedId) ?? null;

      let mode: DragMode | null = null;
      let target: Tattoo | null = sel;

      if (sel && sel.visible) {
        const h = hitTestHandles(sel, p.x, p.y, view.scale);
        if (h) {
          mode = h;
          target = sel;
        }
      }
      if (!mode) {
        for (let i = store.tattoos.length - 1; i >= 0; i--) {
          const t = store.tattoos[i];
          if (t.visible && hitTestBody(t, p.x, p.y)) {
            target = t;
            mode = 'move';
            if (store.selectedId !== t.id) store.selectTattoo(t.id);
            break;
          }
        }
      }
      if (!mode || !target) {
        store.selectTattoo(null);
        requestDraw();
        return;
      }

      const startLocal = localPointOf(target.transform.x, target.transform.y, target.transform.rotation, p.x, p.y);
      dragRef.current = {
        mode,
        target,
        startPX: p.x,
        startPY: p.y,
        startX: target.transform.x,
        startY: target.transform.y,
        startScale: target.transform.scale,
        startRotation: target.transform.rotation,
        startDist: Math.hypot(startLocal.x, startLocal.y) || 1
      };
      canvas.style.cursor = mode === 'move' ? 'grabbing' : mode === 'rotate' ? 'grab' : 'nwse-resize';
    },
    [canvasRef, viewRef, requestDraw, startTwoFingerGesture]
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (pointersRef.current.has(e.pointerId)) {
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      const canvas = canvasRef.current;
      const view = viewRef.current;
      if (!canvas || !view) return;
      const store = useProjectStore.getState();

      if (gestureRef.current && pointersRef.current.size === 2) {
        const g = gestureRef.current;
        const pts = Array.from(pointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
        const angle = Math.atan2(pts[1].y - pts[0].y, pts[1].x - pts[0].x);
        const scaleRatio = dist / g.startDist;
        const deltaAngle = angle - g.startAngle;
        if (g.mode === 'tattoo' && g.targetId) {
          store.updateTransform(g.targetId, {
            scale: Math.max(0.02, Math.min(30, g.startTattooScale * scaleRatio)),
            rotation: g.startTattooRotation + deltaAngle
          });
        } else {
          store.setZoom(g.startZoom * scaleRatio);
        }
        requestDraw();
        return;
      }

      const panDrag = panRef.current;
      if (panDrag) {
        store.setView(store.zoomFactor, {
          x: panDrag.startPanX + (e.clientX - panDrag.startClientX),
          y: panDrag.startPanY + (e.clientY - panDrag.startClientY)
        });
        return;
      }

      const drag = dragRef.current;
      if (!drag) {
        if (store.bodyImage && store.panModeEnabled) {
          canvas.style.cursor = 'grab';
        } else if (store.bodyImage && pointersRef.current.size <= 1) {
          const rect = canvas.getBoundingClientRect();
          const p = clientToProject(e.clientX, e.clientY, rect, view);
          const sel = store.tattoos.find((t) => t.id === store.selectedId) ?? null;
          let cursor = 'default';
          if (sel && sel.visible) {
            const h = hitTestHandles(sel, p.x, p.y, view.scale);
            if (h === 'rotate') cursor = 'grab';
            else if (h === 'scale') cursor = 'nwse-resize';
            else if (hitTestBody(sel, p.x, p.y)) cursor = 'grab';
          }
          canvas.style.cursor = cursor;
        }
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const p = clientToProject(e.clientX, e.clientY, rect, view);
      const id = drag.target.id;

      if (drag.mode === 'move') {
        store.updateTransform(id, {
          x: drag.startX + (p.x - drag.startPX),
          y: drag.startY + (p.y - drag.startPY)
        });
      } else if (drag.mode === 'scale') {
        const lp = localPointOf(drag.startX, drag.startY, drag.startRotation, p.x, p.y);
        const dist = Math.hypot(lp.x, lp.y) || 1;
        store.updateTransform(id, { scale: Math.max(0.02, Math.min(30, drag.startScale * (dist / drag.startDist))) });
      } else if (drag.mode === 'rotate') {
        const vx = p.x - drag.startX;
        const vy = p.y - drag.startY;
        let angle = Math.atan2(vy, vx) + Math.PI / 2;
        const snapDeg = 15;
        const tolDeg = 4;
        const deg = (angle * 180) / Math.PI;
        const nearest = Math.round(deg / snapDeg) * snapDeg;
        if (Math.abs(deg - nearest) < tolDeg) angle = (nearest * Math.PI) / 180;
        store.updateTransform(id, { rotation: angle });
      }
      requestDraw();
    },
    [canvasRef, viewRef, requestDraw]
  );

  const onPointerUp = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      pointersRef.current.delete(e.pointerId);
      const store = useProjectStore.getState();

      if (gestureRef.current) {
        if (pointersRef.current.size < 2) {
          gestureRef.current = null;
          store.pushHistory();
        } else {
          startTwoFingerGesture();
        }
        return;
      }
      if (panRef.current) {
        panRef.current = null;
        const canvas = canvasRef.current;
        if (canvas) canvas.style.cursor = 'grab';
        return;
      }
      if (!dragRef.current) return;
      dragRef.current = null;
      const canvas = canvasRef.current;
      if (canvas) canvas.style.cursor = 'default';
      store.pushHistory();
    },
    [canvasRef, startTwoFingerGesture]
  );

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}
