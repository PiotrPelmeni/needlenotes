import type { ImageSource } from '@/core/imageStore';
import type { PaletteFilter, RGB } from '@/types/project';

export interface PaletteCluster {
  color: RGB;
  /** 0..1 — share of the visible (alpha ≥ 50%) pixels */
  share: number;
}

/** Longest side of the downscaled copy the clustering runs on. */
const SAMPLE_SIZE = 200;
const KMEANS_ITERATIONS = 12;
/**
 * Soft hand-off between a hidden and a visible cluster: with t = dHidden /
 * (dHidden + dVisible), pixels below T_HIDE vanish fully, above T_KEEP stay
 * fully, in between they fade — so anti-aliased pixels between a hidden
 * highlight and the black ink don't leave a hard, jagged edge.
 */
const T_HIDE = 0.4;
const T_KEEP = 0.5;
/** Colour lookup is quantised to 5 bits per channel (32³ entries). */
const Q_BITS = 5;
const Q = 1 << Q_BITS;

interface PaletteCacheEntry {
  source: ImageSource;
  count: number;
  clusters: PaletteCluster[];
}

interface FilterCacheEntry {
  source: ImageSource;
  key: string;
  canvas: HTMLCanvasElement;
}

const paletteCache = new Map<string, PaletteCacheEntry>();
const filterCache = new Map<string, FilterCacheEntry>();

export function clearAllPaletteCache(): void {
  paletteCache.clear();
  filterCache.clear();
}

/** The colour clusters of `source`, dark to light. Cached per tattoo until the source or `count` changes. */
export function getPalette(id: string, source: ImageSource, w: number, h: number, count: number): PaletteCluster[] {
  const cached = paletteCache.get(id);
  if (cached && cached.source === source && cached.count === count) return cached.clusters;
  const clusters = computePalette(source, w, h, count);
  paletteCache.set(id, { source, count, clusters });
  return clusters;
}

/** Index of the cluster a stored hidden colour currently refers to (its nearest cluster). */
export function nearestCluster(clusters: PaletteCluster[], color: RGB): number {
  let best = -1;
  let bestD = Infinity;
  clusters.forEach((c, i) => {
    const d = dist2(c.color, color);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export function hiddenClusterSet(clusters: PaletteCluster[], hidden: RGB[]): Set<number> {
  return new Set(hidden.map((c) => nearestCluster(clusters, c)).filter((i) => i >= 0));
}

/**
 * Returns `source` with every pixel belonging to a hidden cluster made
 * transparent, or `source` itself when nothing is hidden.
 */
export function applyPaletteFilter(id: string, source: ImageSource, w: number, h: number, palette: PaletteFilter): ImageSource {
  if (!palette.hidden.length) return source;

  const clusters = getPalette(id, source, w, h, palette.count);
  const hiddenIdx = hiddenClusterSet(clusters, palette.hidden);
  if (!hiddenIdx.size) return source;
  const hiddenColors = clusters.filter((_, i) => hiddenIdx.has(i)).map((c) => c.color);
  const visibleColors = clusters.filter((_, i) => !hiddenIdx.has(i)).map((c) => c.color);

  const key = [w, h, palette.count, ...hiddenColors.flat()].join('|');
  const cached = filterCache.get(id);
  if (cached && cached.source === source && cached.key === key) return cached.canvas;

  const keep = buildKeepLut(hiddenColors, visibleColors);

  const canvas = cached?.canvas ?? document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const shift = 8 - Q_BITS;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const k = keep[((d[i] >> shift) << (2 * Q_BITS)) | ((d[i + 1] >> shift) << Q_BITS) | (d[i + 2] >> shift)];
    if (k !== 255) d[i + 3] = (d[i + 3] * k + 127) / 255;
  }
  ctx.putImageData(img, 0, 0);

  filterCache.set(id, { source, key, canvas });
  return canvas;
}

/** For every quantised colour: how much of a pixel's alpha survives (0..255). */
function buildKeepLut(hidden: RGB[], visible: RGB[]): Uint8Array {
  const lut = new Uint8Array(Q * Q * Q);
  const step = 256 / Q;
  const half = step / 2;
  for (let r = 0; r < Q; r++) {
    for (let g = 0; g < Q; g++) {
      for (let b = 0; b < Q; b++) {
        const c: RGB = [r * step + half, g * step + half, b * step + half];
        const dh = Math.sqrt(minDist2(c, hidden));
        const dv = visible.length ? Math.sqrt(minDist2(c, visible)) : Infinity;
        const t = dv === Infinity ? 0 : dh / (dh + dv || 1);
        const x = Math.min(1, Math.max(0, (t - T_HIDE) / (T_KEEP - T_HIDE)));
        lut[(r << (2 * Q_BITS)) | (g << Q_BITS) | b] = Math.round(255 * x * x * (3 - 2 * x));
      }
    }
  }
  return lut;
}

/** k-means (k-means++ seeding with a fixed seed, so the same image always yields the same tiles). */
function computePalette(source: ImageSource, w: number, h: number, count: number): PaletteCluster[] {
  const ratio = Math.min(1, SAMPLE_SIZE / Math.max(w, h));
  const sw = Math.max(1, Math.round(w * ratio));
  const sh = Math.max(1, Math.round(h * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(source, 0, 0, sw, sh);
  const data = ctx.getImageData(0, 0, sw, sh).data;

  const samples: RGB[] = [];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] >= 128) samples.push([data[i], data[i + 1], data[i + 2]]);
  }
  if (!samples.length) return [];
  const k = Math.min(count, samples.length);

  let seed = 12345;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  const centers: RGB[] = [samples[Math.floor(rand() * samples.length)]];
  const nearest = samples.map((s) => dist2(s, centers[0]));
  while (centers.length < k) {
    const total = nearest.reduce((a, b) => a + b, 0);
    if (total === 0) break; // fewer distinct colours than requested
    let target = rand() * total;
    let pick = 0;
    for (; pick < samples.length - 1; pick++) {
      target -= nearest[pick];
      if (target <= 0) break;
    }
    const c = samples[pick];
    centers.push([...c] as RGB);
    for (let i = 0; i < samples.length; i++) nearest[i] = Math.min(nearest[i], dist2(samples[i], c));
  }

  const assign = new Int32Array(samples.length);
  for (let iter = 0; iter < KMEANS_ITERATIONS; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      let best = 0;
      let bestD = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = dist2(s, centers[c]);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assign[i] = best;
      const acc = sums[best];
      acc[0] += s[0];
      acc[1] += s[1];
      acc[2] += s[2];
      acc[3]++;
    }
    for (let c = 0; c < centers.length; c++) {
      const acc = sums[c];
      if (acc[3]) centers[c] = [acc[0] / acc[3], acc[1] / acc[3], acc[2] / acc[3]];
    }
  }

  const counts = new Array<number>(centers.length).fill(0);
  for (let i = 0; i < samples.length; i++) counts[assign[i]]++;

  return centers
    .map((c, i) => ({ color: c.map(Math.round) as RGB, share: counts[i] / samples.length }))
    .filter((c) => c.share > 0)
    .sort((a, b) => luma(a.color) - luma(b.color));
}

function dist2(a: RGB, b: RGB): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

function minDist2(c: RGB, list: RGB[]): number {
  let m = Infinity;
  for (const x of list) m = Math.min(m, dist2(c, x));
  return m;
}

function luma(c: RGB): number {
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
