import type { ImageSource } from '@/core/imageStore';
import type { WarpModel } from './WarpModel';

/**
 * Draws `image` warped through `model` by subdividing it into a mesh (Section
 * 10 of the architecture plan) and texture-mapping each triangle with a
 * per-triangle affine transform — the standard technique for mesh/image
 * warping on a Canvas2D context (Canvas has no native quad/mesh texturing).
 *
 * `ctx` is expected to already be translated/rotated/scaled so that (0,0) is
 * the tattoo's center and 1 unit == 1 natural pixel.
 */
export function drawWarpedTattoo(
  ctx: CanvasRenderingContext2D,
  image: ImageSource,
  model: WarpModel,
  width: number,
  height: number,
  cols = 24,
  rows = 24
): void {
  const mesh = model.getMesh(width, height, cols, rows);
  const stride = mesh.cols + 1;

  // Warp every vertex once; collect the warped bounding box.
  const src: Pt[] = [];
  const dst: Pt[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const v of mesh.vertices) {
    src.push({ x: (v.u + 0.5) * width, y: (v.v + 0.5) * height });
    const d = model.transformPoint(v.x, v.y, width, height);
    dst.push(d);
    if (d.x < minX) minX = d.x;
    if (d.y < minY) minY = d.y;
    if (d.x > maxX) maxX = d.x;
    if (d.y > maxY) maxY = d.y;
  }
  if (!isFinite(minX) || maxX <= minX || maxY <= minY) return;

  // Why not just draw each cell straight onto `ctx`? Neighbouring cells must
  // overlap slightly, or the clip's antialiased edges leave hairline seams.
  // But where the motif is semi-transparent (shading, hatching, opacity < 1)
  // that overlap is painted twice and shows up as a darker grid. Overlap is
  // only harmless on *opaque* pixels, so the motif is warped as two opaque
  // images — premultiplied colour, and alpha as grey — and recombined per
  // pixel afterwards. Bilinear filtering of premultiplied values is also
  // the correct way to sample, so edges don't pick up dark fringes.
  const m = ctx.getTransform();
  const density = Math.max(1e-3, Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)));
  const pad = 2 / density;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  const layerScale = Math.min(density, MAX_LAYER_PX / (maxX - minX), MAX_LAYER_PX / (maxY - minY));
  const lw = Math.max(1, Math.ceil((maxX - minX) * layerScale));
  const lh = Math.max(1, Math.ceil((maxY - minY) * layerScale));

  const { color, alpha } = splitOpaque(image, width, height);
  // ~1 layer pixel of overlap between neighbouring cells, in local units.
  const inflate = 1 / layerScale;

  const warpInto = (layer: HTMLCanvasElement, tex: HTMLCanvasElement): CanvasRenderingContext2D => {
    const lctx = layer.getContext('2d', { willReadFrequently: true })!;
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.globalAlpha = 1;
    lctx.globalCompositeOperation = 'source-over';
    lctx.fillStyle = '#000';
    lctx.fillRect(0, 0, lw, lh);
    lctx.imageSmoothingEnabled = true;
    lctx.imageSmoothingQuality = 'high';
    lctx.setTransform(layerScale, 0, 0, layerScale, -minX * layerScale, -minY * layerScale);
    for (let r = 0; r < mesh.rows; r++) {
      for (let c = 0; c < mesh.cols; c++) {
        const i00 = r * stride + c;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        drawTexturedTriangle(lctx, tex, width, height, src[i00], src[i10], src[i11], dst[i00], dst[i10], dst[i11], inflate);
        drawTexturedTriangle(lctx, tex, width, height, src[i00], src[i11], src[i01], dst[i00], dst[i11], dst[i01], inflate);
      }
    }
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    return lctx;
  };

  const colorCtx = warpInto(getCanvas('colorLayer', lw, lh), color);
  const alphaCtx = warpInto(getCanvas('alphaLayer', lw, lh), alpha);

  const out = colorCtx.getImageData(0, 0, lw, lh);
  const od = out.data;
  const ad = alphaCtx.getImageData(0, 0, lw, lh).data;
  for (let i = 0; i < od.length; i += 4) {
    const al = ad[i];
    if (al === 0) {
      od[i + 3] = 0;
      continue;
    }
    const k = 255 / al;
    od[i] = Math.min(255, od[i] * k);
    od[i + 1] = Math.min(255, od[i + 1] * k);
    od[i + 2] = Math.min(255, od[i + 2] * k);
    od[i + 3] = al;
  }
  colorCtx.putImageData(out, 0, 0);

  ctx.drawImage(colorCtx.canvas, 0, 0, lw, lh, minX, minY, lw / layerScale, lh / layerScale);
}

/**
 * Two opaque stand-ins for `image` at `width`×`height`: its premultiplied
 * colour on black, and its alpha as grey (white = opaque) on black.
 */
function splitOpaque(image: ImageSource, width: number, height: number): { color: HTMLCanvasElement; alpha: HTMLCanvasElement } {
  // At the source's own resolution (it may be stored smaller than
  // `width`×`height`, e.g. a repeated pattern); drawTexturedTriangle scales.
  const nw = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const nh = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const w = Math.max(1, Math.min(4096, Math.round(nw || width)));
  const h = Math.max(1, Math.min(4096, Math.round(nh || height)));

  const color = getCanvas('colorTex', w, h);
  const cctx = color.getContext('2d')!;
  cctx.setTransform(1, 0, 0, 1, 0, 0);
  cctx.globalCompositeOperation = 'source-over';
  cctx.fillStyle = '#000';
  cctx.fillRect(0, 0, w, h);
  cctx.drawImage(image, 0, 0, w, h);

  const alpha = getCanvas('alphaTex', w, h);
  const actx = alpha.getContext('2d')!;
  actx.setTransform(1, 0, 0, 1, 0, 0);
  actx.globalCompositeOperation = 'source-over';
  actx.clearRect(0, 0, w, h);
  actx.drawImage(image, 0, 0, w, h);
  actx.globalCompositeOperation = 'source-in';
  actx.fillStyle = '#fff';
  actx.fillRect(0, 0, w, h);
  actx.globalCompositeOperation = 'destination-over';
  actx.fillStyle = '#000';
  actx.fillRect(0, 0, w, h);
  actx.globalCompositeOperation = 'source-over';

  return { color, alpha };
}

/** Upper bound for the warp layer's side, so a huge zoom stays cheap. */
const MAX_LAYER_PX = 4096;

const canvases = new Map<string, HTMLCanvasElement>();
/** Reusable scratch canvas of exactly `w`×`h` (resizing also clears it). */
function getCanvas(key: string, w: number, h: number): HTMLCanvasElement {
  let c = canvases.get(key);
  if (!c) {
    c = document.createElement('canvas');
    canvases.set(key, c);
  }
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

interface Pt {
  x: number;
  y: number;
}

/**
 * Renders one texture-mapped triangle by clipping to the destination
 * triangle and applying the unique affine transform that maps the three
 * source points onto the three destination points, then drawing the whole
 * source image through that transform (only the clipped triangle survives).
 */
function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  width: number,
  height: number,
  s0: Pt,
  s1: Pt,
  s2: Pt,
  d0: Pt,
  d1: Pt,
  d2: Pt,
  inflate: number
): void {
  const denom = s0.x * (s1.y - s2.y) + s1.x * (s2.y - s0.y) + s2.x * (s0.y - s1.y);
  if (denom === 0) return;

  const a = (d0.x * (s1.y - s2.y) + d1.x * (s2.y - s0.y) + d2.x * (s0.y - s1.y)) / denom;
  const b = (d0.y * (s1.y - s2.y) + d1.y * (s2.y - s0.y) + d2.y * (s0.y - s1.y)) / denom;
  const c = (d0.x * (s2.x - s1.x) + d1.x * (s0.x - s2.x) + d2.x * (s1.x - s0.x)) / denom;
  const d = (d0.y * (s2.x - s1.x) + d1.y * (s0.x - s2.x) + d2.y * (s1.x - s0.x)) / denom;
  const e = (d0.x * (s1.x * s2.y - s2.x * s1.y) + d1.x * (s2.x * s0.y - s0.x * s2.y) + d2.x * (s0.x * s1.y - s1.x * s0.y)) / denom;
  const f = (d0.y * (s1.x * s2.y - s2.x * s1.y) + d1.y * (s2.x * s0.y - s0.x * s2.y) + d2.y * (s0.x * s1.y - s1.x * s0.y)) / denom;

  // Clip to a slightly inflated triangle so neighbouring cells overlap and
  // the clip's antialiased edge never leaves a hairline seam. The affine
  // transform is still the true triangle's; it just extrapolates linearly
  // into that sliver. The texture is opaque (see drawWarpedTattoo), so the
  // overlap is invisible.
  const [i0, i1, i2] = inflateTriangle(d0, d1, d2, inflate);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(i0.x, i0.y);
  ctx.lineTo(i1.x, i1.y);
  ctx.lineTo(i2.x, i2.y);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  // Sized explicitly: the source may be stored at a lower resolution than
  // `width`×`height` (e.g. a large repeated pattern, see patternRender.ts).
  ctx.drawImage(image, 0, 0, width, height);
  ctx.restore();
}

function inflateTriangle(p0: Pt, p1: Pt, p2: Pt, amount: number): [Pt, Pt, Pt] {
  const cx = (p0.x + p1.x + p2.x) / 3;
  const cy = (p0.y + p1.y + p2.y) / 3;
  const push = (p: Pt): Pt => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: p.x + (dx / len) * amount, y: p.y + (dy / len) * amount };
  };
  return [push(p0), push(p1), push(p2)];
}
