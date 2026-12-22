import { BODY_IMAGE_KEY, imageStore, type ImageSource } from '@/core/imageStore';

/**
 * Lighting of the body photo, split by scale. Ink sits *under* the skin, so
 * whatever light and shadow the skin shows in the photo also falls on the
 * tattoo — a groove between two abs darkens the ink in it just like the skin
 * around it. Rendering the tattoo flat on top ignores that and reads as a
 * sticker; modulating it with these maps puts it into the photo's light.
 *
 * - `light`  (low-res): luminance blurred just enough to drop pores/hair but
 *   keep muscle-scale form — the shading that goes onto the ink.
 * - `broad`  (low-res): much wider blur, i.e. the overall light falloff. The
 *   ratio light/broad isolates local form (recess vs. bulge) and drives the
 *   planning overlay.
 * - `lum` / `lumSmooth` (full-res): their difference is the fine skin texture
 *   (pores, fine wrinkles) that shows through healed ink.
 */
export interface ShadingMap {
  /** Body photo size */
  width: number;
  height: number;
  /** Size of the low-res `light` / `broad` grids */
  lw: number;
  lh: number;
  /** 0..1 luminance */
  light: Float32Array;
  broad: Float32Array;
  lum: Uint8Array;
  lumSmooth: Uint8Array;
}

/** Long side of the low-res lighting grid — muscle form spans tens of these pixels at any photo size. */
const LIGHT_SIZE = 512;
/** Blur radii as a fraction of the grid's long side. */
const LIGHT_BLUR = 0.006;
const BROAD_BLUR = 0.06;

let cached: { source: ImageSource; map: ShadingMap } | null = null;

export function clearShadingMapCache(): void {
  cached = null;
  overlayCache = null;
}

/** Lazily built once per body photo; synchronous so the render loop can call it directly. */
export function getShadingMap(): ShadingMap | null {
  const body = imageStore.get(BODY_IMAGE_KEY);
  if (!body) return null;
  if (cached && cached.source === body.img) return cached.map;
  const map = buildShadingMap(body.img, body.width, body.height);
  cached = map ? { source: body.img, map } : null;
  return map;
}

function buildShadingMap(img: ImageSource, width: number, height: number): ShadingMap | null {
  const full = readLuminance(img, width, height);
  if (!full) return null;
  const lum = new Uint8Array(full.length);
  for (let i = 0; i < full.length; i++) lum[i] = full[i];
  // Pores and fine wrinkles are a few pixels wide at typical photo sizes.
  const textureRadius = Math.max(2, Math.round(Math.max(width, height) / 700));
  const smooth = boxBlur(full, width, height, textureRadius, 2);
  const lumSmooth = new Uint8Array(smooth.length);
  for (let i = 0; i < smooth.length; i++) lumSmooth[i] = smooth[i];

  const ratio = Math.min(1, LIGHT_SIZE / Math.max(width, height));
  const lw = Math.max(1, Math.round(width * ratio));
  const lh = Math.max(1, Math.round(height * ratio));
  const small = readLuminance(img, lw, lh);
  if (!small) return null;
  for (let i = 0; i < small.length; i++) small[i] /= 255;
  const long = Math.max(lw, lh);
  const light = boxBlur(small, lw, lh, Math.max(1, Math.round(long * LIGHT_BLUR)), 3);
  const broad = boxBlur(small, lw, lh, Math.max(2, Math.round(long * BROAD_BLUR)), 3);

  return { width, height, lw, lh, light, broad, lum, lumSmooth };
}

function readLuminance(img: ImageSource, w: number, h: number): Float32Array | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0; i < out.length; i++) {
    const o = i * 4;
    out[i] = 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2];
  }
  return out;
}

/** Repeated separable box blur (3 passes ≈ Gaussian), edges clamped. */
function boxBlur(src: Float32Array, w: number, h: number, radius: number, passes: number): Float32Array {
  const a = Float32Array.from(src);
  const b = new Float32Array(src.length);
  for (let p = 0; p < passes; p++) {
    blurLine(a, b, w, h, radius, true);
    blurLine(b, a, w, h, radius, false);
  }
  return a;
}

function blurLine(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, horizontal: boolean): void {
  const lines = horizontal ? h : w;
  const len = horizontal ? w : h;
  const step = horizontal ? 1 : w;
  const norm = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * w : line;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[base + clampIdx(k, len) * step];
    for (let i = 0; i < len; i++) {
      dst[base + i * step] = sum * norm;
      sum += src[base + clampIdx(i + r + 1, len) * step] - src[base + clampIdx(i - r, len) * step];
    }
  }
}

function clampIdx(i: number, len: number): number {
  return i < 0 ? 0 : i >= len ? len - 1 : i;
}

/** Bilinear sample of a low-res grid at body-photo coordinates. */
export function sampleGrid(map: ShadingMap, grid: Float32Array, x: number, y: number): number {
  const gx = Math.min(map.lw - 1, Math.max(0, (x / map.width) * map.lw - 0.5));
  const gy = Math.min(map.lh - 1, Math.max(0, (y / map.height) * map.lh - 0.5));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(map.lw - 1, x0 + 1);
  const y1 = Math.min(map.lh - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const top = grid[y0 * map.lw + x0] * (1 - fx) + grid[y0 * map.lw + x1] * fx;
  const bottom = grid[y1 * map.lw + x0] * (1 - fx) + grid[y1 * map.lw + x1] * fx;
  return top * (1 - fy) + bottom * fy;
}

// ---------------------------------------------------------------------------
// Planning overlay: where the body itself is recessed or bulging. Dark parts
// of a design belong in the recesses, open skin on the bulges — this makes
// that visible on the actual photo.

let overlayCache: { map: ShadingMap; maskKey: unknown; canvas: HTMLCanvasElement } | null = null;

const BAND_COLORS: [number, number, number, number][] = [
  [40, 90, 255, 150], // deep recess
  [70, 150, 255, 80], // recess
  [0, 0, 0, 0], // neutral
  [255, 200, 60, 80], // bulge
  [255, 225, 90, 150] // strong bulge
];

/**
 * Low-res canvas with the recess/bulge bands; the caller scales it onto the
 * body. `skinMask` (optional) limits it to skin so background clutter does
 * not show up as "form".
 */
export function getFormOverlay(skinMask: HTMLCanvasElement | null): HTMLCanvasElement | null {
  const map = getShadingMap();
  if (!map) return null;
  if (overlayCache && overlayCache.map === map && overlayCache.maskKey === skinMask) return overlayCache.canvas;

  const { lw, lh, light, broad } = map;
  const n = lw * lh;
  const rel = new Float32Array(n);
  for (let i = 0; i < n; i++) rel[i] = broad[i] > 0.01 ? light[i] / broad[i] - 1 : 0;

  const maskData = skinMask ? readMaskAt(skinMask, lw, lh) : null;
  // Thresholds from the spread of the measured form, so a softly lit photo
  // and a harsh one both get meaningful bands.
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (maskData && maskData[i] < 128) continue;
    sum += rel[i];
    sumSq += rel[i] * rel[i];
    count++;
  }
  const mean = count ? sum / count : 0;
  const sigma = count ? Math.sqrt(Math.max(1e-6, sumSq / count - mean * mean)) : 0.05;

  const canvas = overlayCache?.canvas ?? document.createElement('canvas');
  canvas.width = lw;
  canvas.height = lh;
  const ctx = canvas.getContext('2d')!;
  const out = ctx.createImageData(lw, lh);
  for (let i = 0; i < n; i++) {
    if (maskData && maskData[i] < 128) continue;
    const z = (rel[i] - mean) / sigma;
    const band = z < -1.25 ? 0 : z < -0.5 ? 1 : z <= 0.5 ? 2 : z <= 1.25 ? 3 : 4;
    const c = BAND_COLORS[band];
    const o = i * 4;
    out.data[o] = c[0];
    out.data[o + 1] = c[1];
    out.data[o + 2] = c[2];
    out.data[o + 3] = c[3];
  }
  ctx.putImageData(out, 0, 0);
  overlayCache = { map, maskKey: skinMask, canvas };
  return canvas;
}

function readMaskAt(mask: HTMLCanvasElement, w: number, h: number): Uint8Array {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(mask, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4 + 3];
  return out;
}
