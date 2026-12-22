import type { LoadedImage } from '@/core/imageStore';
import type { TextSpec } from '@/types/project';
import { fontShorthand } from './textFonts';

/** Glyph size the bitmap is rendered at — large enough to stay crisp when scaled up on the body photo. */
const FONT_SIZE = 220;
const MAX_CANVAS = 4096;

/**
 * Which spec a rendered bitmap came from, keyed by the bitmap itself. Undo
 * only restores `Tattoo.text`, so this is how `store` finds out whether the
 * pixels in `imageStore` still match — and duplicates, which share the
 * bitmap, get the right answer for free.
 */
const renderedSpecs = new WeakMap<object, string>();

export function specKey(spec: TextSpec): string {
  return JSON.stringify([spec.text, spec.font, spec.color, spec.align, spec.lineHeight, spec.letterSpacing]);
}

export function isRenderedFrom(image: LoadedImage | undefined, spec: TextSpec): boolean {
  return !!image && renderedSpecs.get(image.img) === specKey(spec);
}

/** Resolves once the spec's web font is usable, so the canvas does not silently fall back to a system font. */
export async function ensureFontLoaded(spec: TextSpec): Promise<void> {
  if (!document.fonts?.load) return;
  try {
    await document.fonts.load(fontShorthand(spec.font, FONT_SIZE), spec.text || 'Aa');
  } catch {
    // Offline or blocked: render with whatever fallback the browser picks.
  }
}

export function hasVisibleText(spec: TextSpec): boolean {
  return spec.text.trim().length > 0;
}

/**
 * Renders the (multi-line) text onto a transparent canvas cropped tightly to
 * the ink, so it behaves exactly like an uploaded PNG with alpha.
 */
export function renderTextSync(spec: TextSpec, fontSize = FONT_SIZE): LoadedImage {
  const lines = spec.text.replace(/\r\n?/g, '\n').split('\n');
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d')!;
  applyFont(mctx, spec, fontSize);

  const lineStep = fontSize * spec.lineHeight;
  const metrics = lines.map((line) => mctx.measureText(line || ' '));
  const widths = metrics.map((m) => m.width);
  const maxWidth = Math.max(1, ...widths);

  // Script and blackletter faces swing well past their advance width and
  // em box, so bounds come from the actual glyph extents of every line.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  lines.forEach((line, i) => {
    const m = metrics[i];
    const originX = lineOriginX(spec.align, widths[i], maxWidth);
    const baseline = i * lineStep;
    if (!line.trim()) return;
    minX = Math.min(minX, originX - m.actualBoundingBoxLeft);
    maxX = Math.max(maxX, originX + m.actualBoundingBoxRight);
    minY = Math.min(minY, baseline - m.actualBoundingBoxAscent);
    maxY = Math.max(maxY, baseline + m.actualBoundingBoxDescent);
  });
  if (!isFinite(minX)) {
    minX = 0;
    maxX = 1;
    minY = 0;
    maxY = 1;
  }

  const pad = Math.ceil(fontSize * 0.08);
  let w = Math.ceil(maxX - minX) + pad * 2;
  let h = Math.ceil(maxY - minY) + pad * 2;
  if (w > MAX_CANVAS || h > MAX_CANVAS) {
    const shrink = Math.min(MAX_CANVAS / w, MAX_CANVAS / h);
    return renderTextSync(spec, Math.floor(fontSize * shrink));
  }
  w = Math.max(1, w);
  h = Math.max(1, h);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  applyFont(ctx, spec, fontSize);
  ctx.fillStyle = spec.color;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  lines.forEach((line, i) => {
    if (!line) return;
    const x = lineOriginX(spec.align, widths[i], maxWidth) - minX + pad;
    const y = i * lineStep - minY + pad;
    ctx.fillText(line, x, y);
  });

  renderedSpecs.set(canvas, specKey(spec));
  return { img: canvas, width: w, height: h };
}

export async function renderText(spec: TextSpec): Promise<LoadedImage> {
  await ensureFontLoaded(spec);
  return renderTextSync(spec);
}

function applyFont(ctx: CanvasRenderingContext2D, spec: TextSpec, fontSize: number): void {
  ctx.font = fontShorthand(spec.font, fontSize);
  // letterSpacing is not in every browser's canvas yet; without it the text simply renders unspaced.
  const withSpacing = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ('letterSpacing' in withSpacing) withSpacing.letterSpacing = `${(spec.letterSpacing / 100) * fontSize}px`;
}

function lineOriginX(align: TextSpec['align'], lineWidth: number, maxWidth: number): number {
  if (align === 'center') return (maxWidth - lineWidth) / 2;
  if (align === 'right') return maxWidth - lineWidth;
  return 0;
}
