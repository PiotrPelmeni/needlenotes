import type { MarkStroke } from '@/types/project';
import { keepComponentsTouchingSeeds } from './components';
import { closeMask, closing, fillDarkHoles, openMask } from './morphology';
import { medianStrokeRadius, rasterizeStrokes } from './workingImage';

/** How far beyond the painted strokes the analysis looks, as a share of the working image's short side. */
const ROI_MARGIN_FRACTION = 0.12;
/** Structuring element vs. brush: must exceed the widest stroke but stay far below the limb's width. */
const SE_FROM_BRUSH = 1.8;
const SE_MIN = 4;
const SE_MAX = 24;
/** Alpha above which a pixel joins the binary support used for cleanup and connectivity. */
export const SUPPORT_LEVEL = 0.15;

function smoothstep(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/**
 * Otsu's threshold over a 1D sample — the split that maximises between-class
 * variance. The ink-depth distribution inside the support is cleanly bimodal
 * (skin around 45, ink around 150 on the test photo), so this finds the
 * boundary per photo instead of it being guessed or tied to a percentile,
 * which cannot separate the two modes.
 */
function otsu(sample: number[], maxValue: number): number {
  const bins = 128;
  const hist = new Float64Array(bins);
  const scale = bins / Math.max(1, maxValue);
  for (const v of sample) {
    let b = Math.floor(v * scale);
    if (b < 0) b = 0;
    if (b >= bins) b = bins - 1;
    hist[b]++;
  }
  const total = sample.length;
  if (!total) return maxValue / 2;
  let sumAll = 0;
  for (let b = 0; b < bins; b++) sumAll += b * hist[b];
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let bestBin = 0;
  for (let b = 0; b < bins; b++) {
    wB += hist[b];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += b * hist[b];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      bestBin = b;
    }
  }
  return (bestBin + 0.5) / scale;
}

function medianOf(values: Float32Array, stride: number): number {
  const sample: number[] = [];
  for (let i = 0; i < values.length; i += stride) sample.push(values[i]);
  if (!sample.length) return 0;
  sample.sort((a, b) => a - b);
  return sample[Math.floor(sample.length / 2)];
}

export interface InkMaskInput {
  rgba: Uint8ClampedArray;
  ww: number;
  wh: number;
  ratio: number;
  strokes: MarkStroke[];
  /** 0..100; 50 is neutral */
  sensitivity: number;
}

export interface InkMaskResult {
  /** Binary support after cleanup, hole filling and stroke-seeded connectivity. */
  support: Uint8Array;
  /**
   * Final opacity 0..1, from **ink density** — how much darker the pixel is
   * than the surrounding skin — and zero outside the support.
   *
   * Deliberately not derived from the black-hat response: that measures
   * contrast against a stroke-sized neighbourhood, so it stays high on skin
   * that merely sits *between* strokes. Giving those pixels opacity laid a
   * veil of the source photo's skin over the target body, which is exactly
   * what made results look pale and contrastless.
   */
  alpha: Float32Array;
  /** Structuring element radius of the detection closing (working px). */
  se: number;
  /** Radius of the skin-estimate closing — spans the whole motif, so it sees past the ink. */
  skinRadius: number;
  luma: Float32Array;
}

/**
 * The shared core of the skin-photo cutout: decides which pixels are ink,
 * using a **black-hat** operator (`closing(L) − L`) rather than colour
 * distance.
 *
 * The closing estimates what each spot would look like without thin dark
 * structures on it, so the difference responds specifically to narrow dark
 * strokes and is *blind to broad brightness steps*. That is what finally
 * excludes a limb's shaded silhouette edge — the edge is a wide step, not a
 * line — while skin tone and the lighting gradient drop out in the same
 * operation, with no reference tone to guess.
 *
 * The strokes only *select* (which connected blobs survive); they are never
 * used to learn a colour. That is what made the earlier colour-model version
 * fragile: a stroke inevitably catches some skin, which poisoned the model.
 *
 * Returns `null` when there is nothing to grow from.
 */
export function computeInkMask({ rgba, ww, wh, ratio, strokes, sensitivity }: InkMaskInput): InkMaskResult | null {
  if (!strokes.some((s) => s.kind === 'ink' && s.points.length > 0)) return null;

  const n = ww * wh;
  const inkSeed = rasterizeStrokes(strokes, 'ink', ratio, ww, wh);
  const skinSeed = rasterizeStrokes(strokes, 'skin', ratio, ww, wh);

  // --- ROI around the strokes: bounds the work and keeps far-away structures out entirely ---
  let x0 = ww;
  let y0 = wh;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      if (!inkSeed[y * ww + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const margin = Math.round(Math.min(ww, wh) * ROI_MARGIN_FRACTION);
  x0 = Math.max(0, x0 - margin);
  y0 = Math.max(0, y0 - margin);
  x1 = Math.min(ww - 1, x1 + margin);
  y1 = Math.min(wh - 1, y1 + margin);

  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    luma[i] = 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
  }

  // --- black-hat ---
  const brushWorking = medianStrokeRadius(strokes, 'ink') * ratio;
  const se = Math.min(SE_MAX, Math.max(SE_MIN, Math.round(brushWorking * SE_FROM_BRUSH)));
  const closedL = closing(luma, ww, wh, se);
  const response = new Float32Array(n);
  for (let i = 0; i < n; i++) response[i] = closedL[i] - luma[i];

  // --- threshold from the response's own noise level inside the ROI ---
  const inRoi = new Uint8Array(n);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) inRoi[y * ww + x] = 1;

  const noiseSample: number[] = [];
  for (let i = 0; i < n; i += 7) if (inRoi[i] && !inkSeed[i]) noiseSample.push(response[i]);
  noiseSample.sort((a, b) => a - b);
  const noise = noiseSample.length ? noiseSample[Math.floor(noiseSample.length * 0.5)] : 0;
  const spread = noiseSample.map((v) => Math.abs(v - noise)).sort((a, b) => a - b);
  const mad = spread.length ? spread[Math.floor(spread.length * 0.5)] : 0;

  const strictness = 1.6 - (sensitivity / 100) * 1.2;
  const t0 = Math.max(4, (noise + 3 * mad) * strictness);
  const span = Math.max(10, t0 * 0.8);

  const soft = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!inRoi[i]) continue;
    soft[i] = smoothstep((response[i] - t0) / span);
  }

  // --- clean up, then let the strokes decide which blobs survive ---
  let support: Uint8Array = new Uint8Array(n);
  for (let i = 0; i < n; i++) support[i] = soft[i] > SUPPORT_LEVEL ? 1 : 0;
  support = openMask(support, ww, wh, 1);
  support = closeMask(support, ww, wh, 2);
  for (let i = 0; i < n; i++) if (inkSeed[i]) support[i] = 1;
  support = keepComponentsTouchingSeeds(support, inkSeed, ww, wh);

  // Interiors of strokes thicker than the SE come back as holes — fill the dark ones.
  const skinReference = medianOf(closedL, 5);
  const holes = fillDarkHoles(support, luma, ww, wh, skinReference * 0.75);
  support = holes.mask;

  for (let i = 0; i < n; i++) if (skinSeed[i]) support[i] = 0;

  // --- opacity from ink density ---
  // A second closing, wide enough to span the whole motif, estimates the skin
  // as if the tattoo were not there. How far a pixel falls below that is how
  // much ink is on it: dark linework ends up opaque, grey wash partially so,
  // and skin between the strokes drops to zero even though it is inside the
  // support. The detection closing above cannot serve here — with a
  // stroke-sized element it follows any area wider than itself.
  let sx0 = ww;
  let sy0 = wh;
  let sx1 = -1;
  let sy1 = -1;
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      if (!support[y * ww + x]) continue;
      if (x < sx0) sx0 = x;
      if (x > sx1) sx1 = x;
      if (y < sy0) sy0 = y;
      if (y > sy1) sy1 = y;
    }
  }
  const alpha = new Float32Array(n);
  if (sx1 < 0) return { support, alpha, se, skinRadius: se, luma };

  const skinRadius = Math.min(120, Math.max(se * 2, Math.round(Math.max(sx1 - sx0, sy1 - sy0) * 0.5) + 4));
  const skinL = closing(luma, ww, wh, skinRadius);

  const depths: number[] = [];
  for (let i = 0; i < n; i++) if (support[i]) depths.push(skinL[i] - luma[i]);

  // Ramp anchored on the ink/skin split rather than on a percentile of the
  // mixed distribution: normalising by e.g. p90 puts *both* classes in the
  // middle — skin picks up a veil and ink never reaches full opacity, which
  // is what made the result look washed out.
  // The ramp must *end* around the split, not start there: the split sits
  // between the skin mode and the ink mode, so anchoring d1 above it leaves
  // the bulk of the ink half-transparent — measured on the test photo as
  // d1=157 against a median ink depth of 131, i.e. visibly washed out.
  const split = otsu(depths, 255);
  // `d0` must clear the skin mode's upper tail, or skin caught between the
  // strokes keeps a little opacity and composites as a warm veil over the
  // target body — that is the "pale and contrastless" symptom. `d1` must sit
  // just past the split, not well above it, or the bulk of the ink stays
  // half-transparent instead of reading as ink.
  const d0 = Math.max(8, split * 0.62);
  const d1 = Math.max(d0 + 12, split * 1.05);

  for (let i = 0; i < n; i++) {
    if (!support[i]) continue;
    alpha[i] = smoothstep((skinL[i] - luma[i] - d0) / (d1 - d0));
  }

  return { support, alpha, se, skinRadius, luma };
}
