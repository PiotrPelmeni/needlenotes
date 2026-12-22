import type { ImageSource } from '@/core/imageStore';
import { featherAlpha } from '@/image/feather';
import { composeCutout, composeInk, composeMatte } from './cutout';
import { computeInkMask } from './inkMask';
import { closing } from './morphology';
import { buildWorkingImage } from './workingImage';
import type { CutoutAlgorithm, CutoutOptions, CutoutResult } from './CutoutService';

/**
 * Extracts tattoo ink from a photo of a tattoo on skin, guided by the strokes
 * the user painted on it. The decision itself lives in `computeInkMask`
 * (black-hat, not colour distance) — this turns that mask into the finished
 * cutout.
 *
 * With no `ink` stroke it deliberately does nothing and returns `null`
 * ("use the original"), rather than guessing automatically.
 */
export class SkinPhotoCutout implements CutoutAlgorithm {
  async run(
    image: ImageSource,
    naturalWidth: number,
    naturalHeight: number,
    options: CutoutOptions
  ): Promise<CutoutResult> {
    const { sensitivity, edge, strokes, unmix, inkBlack, whitePoint } = options;
    const { rgba, ww, wh, ratio } = buildWorkingImage(image, naturalWidth, naturalHeight);
    const mask = computeInkMask({ rgba, ww, wh, ratio, strokes, sensitivity });
    if (!mask) return { canvas: null };

    const n = ww * wh;
    const alphaRaw = new Uint8ClampedArray(n);
    let marked = 0;
    for (let i = 0; i < n; i++) {
      if (mask.alpha[i] <= 0) continue;
      marked++;
      alphaRaw[i] = Math.round(mask.alpha[i] * 255);
    }
    if (marked === 0) return { canvas: null };

    const alpha = featherAlpha(alphaRaw, ww, wh, edge);
    if (!unmix && !inkBlack) return { canvas: composeCutout(image, naturalWidth, naturalHeight, alpha, ww, wh) };

    // Unmix against the *skin-estimate* closing (wide enough to see past the
    // motif), not the stroke-sized detection one — inside a broad tonal area
    // the latter follows the ink itself and would barely correct anything.
    const rCh = new Float32Array(n);
    const gCh = new Float32Array(n);
    const bCh = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      rCh[i] = rgba[o];
      gCh[i] = rgba[o + 1];
      bCh[i] = rgba[o + 2];
    }
    const backdrop = {
      r: closing(rCh, ww, wh, mask.skinRadius),
      g: closing(gCh, ww, wh, mask.skinRadius),
      b: closing(bCh, ww, wh, mask.skinRadius)
    };
    if (inkBlack) {
      // The motif mask decides WHERE ink is; how dense it is comes from how
      // much darker than the surrounding skin each pixel is.
      return {
        canvas: composeInk(image, naturalWidth, naturalHeight, backdrop, ww, wh, {
          noiseFloor: 4,
          noiseSpan: 8,
          whitePoint,
          feather: 0,
          support: alpha
        })
      };
    }
    return { canvas: composeMatte(image, naturalWidth, naturalHeight, alpha, backdrop, ww, wh) };
  }
}
