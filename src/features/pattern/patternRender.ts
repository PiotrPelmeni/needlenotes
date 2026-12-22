import { patternOffsets, tattooExtent, type Tattoo } from '@/types/project';

type Drawable = HTMLCanvasElement | HTMLImageElement | ImageBitmap;

/** Upper bound for the tiled canvas side — browsers refuse (or crawl on) much larger canvases. */
const MAX_PATTERN_PX = 4096;

interface CacheEntry {
  source: Drawable;
  key: string;
  canvas: HTMLCanvasElement;
}

const cache = new Map<string, CacheEntry>();

/**
 * Returns the motif repeated as a grid (see `PatternState`), sized to
 * `tattooExtent(t)` in natural pixels (possibly stored downsampled — callers
 * draw it into the extent box). Returns `source` unchanged when no pattern is
 * active. Cached per tattoo, keyed by the source bitmap and the settings.
 */
export function applyPattern(t: Tattoo, source: Drawable): Drawable {
  const p = t.pattern;
  if (!p?.enabled || (p.countX <= 1 && p.countY <= 1)) return source;

  const { w, h } = tattooExtent(t);
  const key = [t.naturalWidth, t.naturalHeight, p.countX, p.countY, p.gapX, p.gapY, p.alternateX, p.gapXAlt, p.alternateY, p.gapYAlt].join('|');
  const cached = cache.get(t.id);
  if (cached && cached.source === source && cached.key === key) return cached.canvas;

  const k = Math.min(1, MAX_PATTERN_PX / Math.max(w, h));
  const canvas = cached?.canvas ?? document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.setTransform(k, 0, 0, k, 0, 0);

  const xs = patternOffsets(p.countX, t.naturalWidth, p.gapX, p.gapXAlt, p.alternateX);
  const ys = patternOffsets(p.countY, t.naturalHeight, p.gapY, p.gapYAlt, p.alternateY);
  for (const y of ys) for (const x of xs) ctx.drawImage(source, x, y, t.naturalWidth, t.naturalHeight);

  cache.set(t.id, { source, key, canvas });
  return canvas;
}

export function clearAllPatternCache(): void {
  cache.clear();
}
