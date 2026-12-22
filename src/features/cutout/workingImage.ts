import type { ImageSource } from '@/core/imageStore';
import type { MarkStroke, StrokeKind } from '@/types/project';

export const WORKING_SIZE = 512;

export interface WorkingImage {
  rgba: Uint8ClampedArray;
  ww: number;
  wh: number;
  /** working px per natural px */
  ratio: number;
}

/** Downscales `image` to the analysis working resolution and reads its pixels back (alpha included). */
export function buildWorkingImage(image: ImageSource, naturalWidth: number, naturalHeight: number): WorkingImage {
  const ratio = Math.min(1, WORKING_SIZE / Math.max(naturalWidth, naturalHeight));
  const ww = Math.max(1, Math.round(naturalWidth * ratio));
  const wh = Math.max(1, Math.round(naturalHeight * ratio));

  const work = document.createElement('canvas');
  work.width = ww;
  work.height = wh;
  const ctx = work.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, ww, wh);
  return { rgba: ctx.getImageData(0, 0, ww, wh).data, ww, wh, ratio };
}

/** Paints every stroke of the given kind into a working-resolution 0/1 mask. */
export function rasterizeStrokes(strokes: MarkStroke[], kind: StrokeKind, ratio: number, ww: number, wh: number): Uint8Array {
  const out = new Uint8Array(ww * wh);
  const relevant = strokes.filter((s) => s.kind === kind && s.points.length > 0);
  if (!relevant.length) return out;

  const canvas = document.createElement('canvas');
  canvas.width = ww;
  canvas.height = wh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of relevant) {
    const r = Math.max(0.5, stroke.radius * ratio);
    const pts = stroke.points;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x * ratio, pts[0].y * ratio, r, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.lineWidth = r * 2;
    ctx.beginPath();
    ctx.moveTo(pts[0].x * ratio, pts[0].y * ratio);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x * ratio, pts[i].y * ratio);
    ctx.stroke();
  }

  const data = ctx.getImageData(0, 0, ww, wh).data;
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4 + 3] > 127 ? 1 : 0;
  return out;
}

/** Median brush radius of the given strokes, in natural px (0 if there are none). */
export function medianStrokeRadius(strokes: MarkStroke[], kind: StrokeKind): number {
  const radii = strokes.filter((s) => s.kind === kind && s.points.length > 0).map((s) => s.radius);
  if (!radii.length) return 0;
  radii.sort((a, b) => a - b);
  return radii[Math.floor(radii.length / 2)];
}
