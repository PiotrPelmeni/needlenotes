import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { imageStore } from '@/core/imageStore';
import type { Tattoo, TattooRegion } from '@/types/project';

interface Props {
  tattoo: Tattoo;
  onApply: (region: TattooRegion | null) => void;
  onClose: () => void;
}

type Handle = 'nw' | 'ne' | 'sw' | 'se';
type DragMode = { kind: 'new' } | { kind: 'move' } | { kind: 'resize'; handle: Handle };

interface BoxPx {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MAX_DISPLAY_W = 640;
const MAX_DISPLAY_H = 480;
const MIN_BOX_PX = 16;

/**
 * Lets the user drag a crop rectangle over the *originally uploaded* tattoo
 * photo (kept aside in `imageStore.getOriginal`, unaffected by any crop
 * already applied) so a photo of any aspect ratio/orientation can be
 * restricted down to just the tattoo. Confirming actually re-renders the
 * source image to that rectangle (`store.setTattooCrop`) — unlike
 * `TattooRegionPicker`, which only narrows where background removal *looks*.
 */
export function TattooCropModal({ tattoo, onApply, onClose }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const scaleRef = useRef(1);
  const dragRef = useRef<{ mode: DragMode; startClientX: number; startClientY: number; startBox: BoxPx } | null>(null);

  const [dispW, setDispW] = useState(0);
  const [dispH, setDispH] = useState(0);
  const [box, setBox] = useState<BoxPx | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const original = imageStore.getOriginal(tattoo.id) ?? imageStore.get(tattoo.id);
    if (!canvas || !original) return;

    const s = Math.min(MAX_DISPLAY_W / original.width, MAX_DISPLAY_H / original.height, 1);
    scaleRef.current = s;
    const w = Math.max(1, Math.round(original.width * s));
    const h = Math.max(1, Math.round(original.height * s));
    setDispW(w);
    setDispH(h);

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(original.img, 0, 0, w, h);

    if (tattoo.crop) {
      const c = tattoo.crop;
      setBox({ x: c.x * s, y: c.y * s, width: c.width * s, height: c.height * s });
    } else {
      setBox({ x: 0, y: 0, width: w, height: h });
    }
  }, [tattoo]);

  function clampBox(b: BoxPx): BoxPx {
    let width = Math.max(MIN_BOX_PX, Math.min(b.width, dispW));
    let height = Math.max(MIN_BOX_PX, Math.min(b.height, dispH));
    const x = Math.max(0, Math.min(dispW - width, b.x));
    const y = Math.max(0, Math.min(dispH - height, b.y));
    width = Math.min(width, dispW - x);
    height = Math.min(height, dispH - y);
    return { x, y, width, height };
  }

  function beginDrag(mode: DragMode, e: ReactPointerEvent) {
    if (!box) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    dragRef.current = { mode, startClientX: e.clientX, startClientY: e.clientY, startBox: box };
    e.stopPropagation();
  }

  function onStagePointerDown(e: ReactPointerEvent) {
    const rect = stageRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const newBox: BoxPx = { x, y, width: 0, height: 0 };
    setBox(newBox);
    dragRef.current = { mode: { kind: 'new' }, startClientX: e.clientX, startClientY: e.clientY, startBox: newBox };
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e: ReactPointerEvent) {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    const s = drag.startBox;

    if (drag.mode.kind === 'new') {
      const rect = stageRef.current!.getBoundingClientRect();
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      const x0 = Math.min(s.x, curX);
      const y0 = Math.min(s.y, curY);
      const x1 = Math.max(s.x, curX);
      const y1 = Math.max(s.y, curY);
      setBox({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    } else if (drag.mode.kind === 'move') {
      setBox(clampBox({ x: s.x + dx, y: s.y + dy, width: s.width, height: s.height }));
    } else {
      const handle = drag.mode.handle;
      let { x, y, width, height } = s;
      if (handle === 'se') {
        width = s.width + dx;
        height = s.height + dy;
      } else if (handle === 'sw') {
        x = s.x + dx;
        width = s.width - dx;
        height = s.height + dy;
      } else if (handle === 'ne') {
        y = s.y + dy;
        width = s.width + dx;
        height = s.height - dy;
      } else {
        x = s.x + dx;
        y = s.y + dy;
        width = s.width - dx;
        height = s.height - dy;
      }
      setBox(clampBox({ x, y, width, height }));
    }
  }

  function onPointerUp() {
    if (dragRef.current?.mode.kind === 'new') {
      setBox((b) => (b ? clampBox(b) : b));
    }
    dragRef.current = null;
  }

  function handleApply() {
    if (!box) {
      onApply(null);
      onClose();
      return;
    }
    const s = scaleRef.current || 1;
    const region: TattooRegion = {
      x: Math.round(box.x / s),
      y: Math.round(box.y / s),
      width: Math.round(box.width / s),
      height: Math.round(box.height / s)
    };
    // A crop covering (approximately) the whole original photo is the same as no crop.
    const isFullImage = Math.abs(region.x) < 1 && Math.abs(region.y) < 1 && Math.abs(region.width * s - dispW) < 1 && Math.abs(region.height * s - dispH) < 1;
    onApply(isFullImage ? null : region);
    onClose();
  }

  function handleReset() {
    onApply(null);
    onClose();
  }

  return (
    <div className="modal-overlay" onPointerUp={onPointerUp}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="section-label" style={{ marginBottom: 0 }}>
            Crop tattoo
          </div>
          <button className="btn icon small ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-hint">
          Drag a rectangle over the area to use as the tattoo — this crops any photo, whatever its format or aspect ratio, to exactly the motif. The rest of the photo is discarded.
        </div>
        <div
          ref={stageRef}
          className="region-stage"
          style={{ width: dispW || undefined, height: dispH || undefined }}
          onPointerDown={onStagePointerDown}
          onPointerMove={onPointerMove}
        >
          <canvas ref={canvasRef} />
          {box && (
            <div
              className="region-box"
              style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
              onPointerDown={(e) => beginDrag({ kind: 'move' }, e)}
            >
              {(['nw', 'ne', 'sw', 'se'] as Handle[]).map((h) => (
                <div key={h} className={'region-handle ' + h} onPointerDown={(e) => beginDrag({ kind: 'resize', handle: h }, e)} />
              ))}
            </div>
          )}
        </div>
        <div className="modal-actions">
          <button className="btn small ghost" onClick={handleReset}>
            Use whole image
          </button>
          <div style={{ flex: 1 }} />
          <button className="btn small ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn small primary" onClick={handleApply}>
            Crop
          </button>
        </div>
      </div>
    </div>
  );
}
