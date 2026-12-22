import type { ImageSource } from '@/core/imageStore';
import { featherAlpha } from '@/image/feather';
import { maskedLocalMean } from './components';
import { composeColorToAlpha, composeCutout, composeInk } from './cutout';
import { buildWorkingImage } from './workingImage';
import type { CutoutAlgorithm, CutoutOptions, CutoutResult } from './CutoutService';

const RING_DEPTH = 2;
/** Colour distance from the ring median that still counts as a background sample. */
const SAMPLE_TOLERANCE = 30;

function median(values: number[]): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

function smoothstep(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/**
 * Removes a flat (usually white) backdrop from a design.
 *
 * Deliberately **without any connectivity analysis** — that is the whole
 * point of this mode. A border flood fill structurally cannot remove
 * background that is *enclosed by the motif* (the white inside a ring, the
 * gaps inside lettering), because it never reaches it. A global colour rule
 * does, so those areas become transparent too and the skin shows through.
 *
 * The background colour is estimated *locally* rather than as one constant,
 * so paper shadow and lens vignetting don't turn the whole motif
 * translucent. With `unmix` (default) the alpha comes from a full-resolution
 * colour-to-alpha against that local backdrop, so grey shading turns into
 * partially transparent ink rather than opaque grey.
 */
export class FlatBackgroundCutout implements CutoutAlgorithm {
  async run(
    image: ImageSource,
    naturalWidth: number,
    naturalHeight: number,
    options: CutoutOptions
  ): Promise<CutoutResult> {
    const { sensitivity, edge, unmix, inkBlack, whitePoint } = options;
    const { rgba, ww, wh, ratio } = buildWorkingImage(image, naturalWidth, naturalHeight);
    const n = ww * wh;

    const rCh = new Float32Array(n);
    const gCh = new Float32Array(n);
    const bCh = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      rCh[i] = rgba[i * 4];
      gCh[i] = rgba[i * 4 + 1];
      bCh[i] = rgba[i * 4 + 2];
    }

    // --- background colour from the border ring ---
    const ringIdx: number[] = [];
    for (let y = 0; y < wh; y++) {
      for (let x = 0; x < ww; x++) {
        if (x < RING_DEPTH || y < RING_DEPTH || x >= ww - RING_DEPTH || y >= wh - RING_DEPTH) ringIdx.push(y * ww + x);
      }
    }
    const ringBg = [
      median(ringIdx.map((i) => rCh[i])),
      median(ringIdx.map((i) => gCh[i])),
      median(ringIdx.map((i) => bCh[i]))
    ];
    const ringDist = ringIdx.map((i) => {
      const dr = rCh[i] - ringBg[0];
      const dg = gCh[i] - ringBg[1];
      const db = bCh[i] - ringBg[2];
      return Math.sqrt(dr * dr + dg * dg + db * db);
    });
    const ringDistMedian = median(ringDist.slice());
    const sigma = 1.4826 * median(ringDist.map((d) => Math.abs(d - ringDistMedian)));

    // --- local background estimate over everything that looks like backdrop ---
    const bgSample = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const dr = rCh[i] - ringBg[0];
      const dg = gCh[i] - ringBg[1];
      const db = bCh[i] - ringBg[2];
      if (Math.sqrt(dr * dr + dg * dg + db * db) <= SAMPLE_TOLERANCE) bgSample[i] = 1;
    }
    const radius = Math.max(8, Math.round(ww / 8));
    const baseR = maskedLocalMean(rCh, bgSample, ww, wh, radius);
    const baseG = maskedLocalMean(gCh, bgSample, ww, wh, radius);
    const baseB = maskedLocalMean(bCh, bgSample, ww, wh, radius);

    // Grey shading (pencil, washes, dotwork) is ink at partial density, not
    // an opaque grey: unmix it properly at full resolution.
    if (unmix || inkBlack) {
      // sensitivity 50 = neutral; higher removes more of the faintest strokes.
      const noiseFloor = Math.max(6, 2.5 * sigma + 0.3 * sensitivity);
      const noiseSpan = Math.max(10, noiseFloor);
      let marked = 0;
      for (let i = 0; i < n; i++) {
        const dr = rCh[i] - baseR[i];
        const dg = gCh[i] - baseG[i];
        const db = bCh[i] - baseB[i];
        if (Math.sqrt(dr * dr + dg * dg + db * db) > noiseFloor) marked++;
      }
      if (marked === 0) return { canvas: null };
      const backdrop = { r: baseR, g: baseG, b: baseB };
      const feather = edge > 0 ? Math.max(1, Math.round(edge / ratio)) : 0;
      return {
        canvas: inkBlack
          ? composeInk(image, naturalWidth, naturalHeight, backdrop, ww, wh, { noiseFloor, noiseSpan, whitePoint, feather })
          : composeColorToAlpha(image, naturalWidth, naturalHeight, backdrop, ww, wh, { noiseFloor, noiseSpan, feather })
      };
    }

    // sensitivity 50 = neutral
    const d0 = Math.max(10, 2.5 * sigma + 0.4 * sensitivity);
    const span = Math.max(18, 0.35 * d0 + 24);

    const alphaRaw = new Uint8ClampedArray(n);
    let marked = 0;
    for (let i = 0; i < n; i++) {
      const dr = rCh[i] - baseR[i];
      const dg = gCh[i] - baseG[i];
      const db = bCh[i] - baseB[i];
      const d = Math.sqrt(dr * dr + dg * dg + db * db);
      // Smoothstep, not linear: a linear ramp bands visibly on antialiased line art.
      alphaRaw[i] = Math.round(smoothstep((d - d0) / span) * 255);
      if (alphaRaw[i] > 0) marked++;
    }
    if (marked === 0) return { canvas: null };

    const alpha = featherAlpha(alphaRaw, ww, wh, edge);
    return { canvas: composeCutout(image, naturalWidth, naturalHeight, alpha, ww, wh) };
  }
}
