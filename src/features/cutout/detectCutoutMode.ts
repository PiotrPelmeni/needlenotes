import type { ImageSource } from '@/core/imageStore';
import { buildWorkingImage } from './workingImage';

export type CutoutMode = 'skin-photo' | 'flat-background' | 'alpha';

/** Share of transparent pixels above which the image clearly already carries its own alpha. */
const ALPHA_FRACTION = 0.02;
/** Colour distance that still counts as "the same flat background". */
const BG_TOLERANCE = 12;
const RING_DEPTH = 2;
const MIN_RING_FLATNESS = 0.85;
const MIN_BG_FRACTION = 0.25;
/** A photographed limb runs out of frame and so occupies much of the border; a design on paper does not. */
const MAX_BORDER_FOREGROUND = 0.05;

export interface CutoutDetection {
  mode: CutoutMode;
  transparentFraction: number;
  ringFlatness: number;
  backgroundFraction: number;
  borderForegroundFraction: number;
  /** Share of motif pixels (clearly off the backdrop) that carry real colour; low = a greyscale design. */
  chromaticFraction: number;
}

/** Chroma (max − min channel) above which a pixel counts as coloured rather than grey. */
const CHROMA_LIMIT = 36;
/** At most this share of coloured motif pixels still counts as a greyscale design. */
const MAX_CHROMATIC_FRACTION = 0.04;

export function isGreyscaleDesign(d: CutoutDetection): boolean {
  return d.chromaticFraction <= MAX_CHROMATIC_FRACTION;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

/**
 * Classifies a tattoo source image into the three cases the cutout handles.
 *
 * The load-bearing signal is `borderForegroundFraction`. Flatness of the
 * border alone would call an arm photographed against a plain white wall a
 * "design on a flat background" — and that misclassification silently ships a
 * skin blob. But a design on paper lies wholly inside the frame, while a
 * photographed limb runs out of it and therefore covers much of the border
 * ring. Every ambiguous case is resolved towards `skin-photo`, which is
 * user-guided and recoverable.
 */
export function detectCutoutMode(image: ImageSource, naturalWidth: number, naturalHeight: number): CutoutDetection {
  const { rgba, ww, wh } = buildWorkingImage(image, naturalWidth, naturalHeight);
  const n = ww * wh;

  let transparent = 0;
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] < 16) transparent++;
  const transparentFraction = transparent / n;
  if (transparentFraction >= ALPHA_FRACTION) {
    return { mode: 'alpha', transparentFraction, ringFlatness: 0, backgroundFraction: 0, borderForegroundFraction: 0, chromaticFraction: 1 };
  }

  const isRing = (x: number, y: number) => x < RING_DEPTH || y < RING_DEPTH || x >= ww - RING_DEPTH || y >= wh - RING_DEPTH;
  const ringR: number[] = [];
  const ringG: number[] = [];
  const ringB: number[] = [];
  const ringIdx: number[] = [];
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      if (!isRing(x, y)) continue;
      const i = y * ww + x;
      ringIdx.push(i);
      ringR.push(rgba[i * 4]);
      ringG.push(rgba[i * 4 + 1]);
      ringB.push(rgba[i * 4 + 2]);
    }
  }
  const bg = [median(ringR), median(ringG), median(ringB)];
  const dist = (i: number) => {
    const dr = rgba[i * 4] - bg[0];
    const dg = rgba[i * 4 + 1] - bg[1];
    const db = rgba[i * 4 + 2] - bg[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };

  let flat = 0;
  for (const i of ringIdx) if (dist(i) <= BG_TOLERANCE) flat++;
  const ringFlatness = ringIdx.length ? flat / ringIdx.length : 0;

  // Flood fill the background inwards from the border.
  const bgMask = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  const push = (i: number) => {
    if (bgMask[i] || dist(i) > BG_TOLERANCE) return;
    bgMask[i] = 1;
    stack[sp++] = i;
  };
  for (let x = 0; x < ww; x++) {
    push(x);
    push((wh - 1) * ww + x);
  }
  for (let y = 0; y < wh; y++) {
    push(y * ww);
    push(y * ww + ww - 1);
  }
  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % ww;
    const y = (idx / ww) | 0;
    if (x > 0) push(idx - 1);
    if (x < ww - 1) push(idx + 1);
    if (y > 0) push(idx - ww);
    if (y < wh - 1) push(idx + ww);
  }
  let backgroundCount = 0;
  for (let i = 0; i < n; i++) if (bgMask[i]) backgroundCount++;
  const backgroundFraction = backgroundCount / n;

  let borderPixels = 0;
  let borderForeground = 0;
  for (let x = 0; x < ww; x++) {
    for (const i of [x, (wh - 1) * ww + x]) {
      borderPixels++;
      if (!bgMask[i]) borderForeground++;
    }
  }
  for (let y = 1; y < wh - 1; y++) {
    for (const i of [y * ww, y * ww + ww - 1]) {
      borderPixels++;
      if (!bgMask[i]) borderForeground++;
    }
  }
  const borderForegroundFraction = borderPixels ? borderForeground / borderPixels : 1;

  const mode: CutoutMode =
    ringFlatness >= MIN_RING_FLATNESS &&
    backgroundFraction >= MIN_BG_FRACTION &&
    borderForegroundFraction <= MAX_BORDER_FOREGROUND
      ? 'flat-background'
      : 'skin-photo';

  // Greyscale check over the motif only — paper tint must not count as colour.
  let motif = 0;
  let chromatic = 0;
  for (let i = 0; i < n; i++) {
    if (dist(i) <= 3 * BG_TOLERANCE) continue;
    motif++;
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > CHROMA_LIMIT) chromatic++;
  }
  const chromaticFraction = motif ? chromatic / motif : 1;

  return { mode, transparentFraction, ringFlatness, backgroundFraction, borderForegroundFraction, chromaticFraction };
}
