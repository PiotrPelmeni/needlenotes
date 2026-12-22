import type { ImageSource } from '@/core/imageStore';
import { featherAlpha } from '@/image/feather';

/** Below this alpha the division below amplifies noise instead of recovering a colour. */
const MIN_UNMIX_ALPHA = 0.15;

export interface Backdrop {
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

/**
 * Applies a working-resolution alpha plane to the full-resolution image,
 * producing the cutout canvas every cutout algorithm returns.
 */
export function composeCutout(
  image: ImageSource,
  naturalWidth: number,
  naturalHeight: number,
  alpha: Uint8ClampedArray,
  ww: number,
  wh: number
): HTMLCanvasElement {
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = ww;
  maskCanvas.height = wh;
  const mctx = maskCanvas.getContext('2d')!;
  const maskData = mctx.createImageData(ww, wh);
  for (let i = 0; i < ww * wh; i++) {
    const o = i * 4;
    maskData.data[o] = 255;
    maskData.data[o + 1] = 255;
    maskData.data[o + 2] = 255;
    maskData.data[o + 3] = alpha[i];
  }
  mctx.putImageData(maskData, 0, 0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = naturalWidth;
  outCanvas.height = naturalHeight;
  const octx = outCanvas.getContext('2d')!;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(image, 0, 0, naturalWidth, naturalHeight);
  octx.globalCompositeOperation = 'destination-in';
  octx.drawImage(maskCanvas, 0, 0, ww, wh, 0, 0, naturalWidth, naturalHeight);
  octx.globalCompositeOperation = 'source-over';

  return outCanvas;
}

export interface ColorToAlphaOptions {
  /** Colour distance (RGB, 0..441) to the backdrop below which a pixel is treated as paper noise. */
  noiseFloor: number;
  /** Width of the soft ramp above `noiseFloor` before a pixel keeps its full density. */
  noiseSpan: number;
  /** Optional box-blur radius for the alpha, in natural px. */
  feather: number;
}

/**
 * "Colour to alpha" against a locally varying backdrop, evaluated at FULL
 * resolution.
 *
 * For every pixel the smallest alpha `a` is found such that the pixel can be
 * explained as `C = B + a · (F − B)` with a foreground colour `F` inside the
 * RGB cube. Per channel that is `(B − C) / B` when the pixel is darker than
 * the paper and `(C − B) / (255 − B)` when it is lighter; the maximum over the
 * channels wins. The foreground is then `F = B + (C − B) / a`.
 *
 * Consequences that matter for tattoo templates:
 *  - Pencil / grey shading becomes *black ink at partial density* instead of
 *    an opaque grey (or milky white) patch, so the skin shows through exactly
 *    like a shaded tattoo — light areas lighter, dark areas darker.
 *  - Saturated colours need a high alpha to be reached from white, so coloured
 *    fills stay (almost) opaque and keep their hue.
 *  - Because it runs on the original pixels, fine hatching and pencil grain
 *    survive instead of being averaged away by a working-resolution mask.
 */
export function composeColorToAlpha(
  image: ImageSource,
  naturalWidth: number,
  naturalHeight: number,
  backdrop: Backdrop,
  ww: number,
  wh: number,
  options: ColorToAlphaOptions
): HTMLCanvasElement {
  const small = document.createElement('canvas');
  small.width = ww;
  small.height = wh;
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(ww, wh);
  for (let i = 0; i < ww * wh; i++) {
    const o = i * 4;
    img.data[o] = backdrop.r[i];
    img.data[o + 1] = backdrop.g[i];
    img.data[o + 2] = backdrop.b[i];
    img.data[o + 3] = 255;
  }
  sctx.putImageData(img, 0, 0);
  const big = document.createElement('canvas');
  big.width = naturalWidth;
  big.height = naturalHeight;
  const bctx = big.getContext('2d', { willReadFrequently: true })!;
  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(small, 0, 0, ww, wh, 0, 0, naturalWidth, naturalHeight);
  const bg = bctx.getImageData(0, 0, naturalWidth, naturalHeight).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = naturalWidth;
  outCanvas.height = naturalHeight;
  const octx = outCanvas.getContext('2d', { willReadFrequently: true })!;
  octx.drawImage(image, 0, 0, naturalWidth, naturalHeight);
  const out = octx.getImageData(0, 0, naturalWidth, naturalHeight);
  const px = out.data;
  const n = naturalWidth * naturalHeight;

  const { noiseFloor, noiseSpan, feather } = options;
  const alpha = new Uint8ClampedArray(n);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const srcA = px[o + 3] / 255;
    let a = 0;
    let d2 = 0;
    for (let ch = 0; ch < 3; ch++) {
      const c = px[o + ch];
      const b = bg[o + ch];
      const diff = c - b;
      d2 += diff * diff;
      const ac = diff < 0 ? (b > 0 ? -diff / b : 1) : diff > 0 ? (b < 255 ? diff / (255 - b) : 1) : 0;
      if (ac > a) a = ac;
    }
    if (a > 1) a = 1;
    // Paper grain / JPEG noise right next to the backdrop colour fades out
    // smoothly instead of leaving a faint grey veil over the whole sheet.
    const t = (Math.sqrt(d2) - noiseFloor) / noiseSpan;
    const gate = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    const aFinal = a * gate;

    if (a > 0) {
      for (let ch = 0; ch < 3; ch++) {
        const b = bg[o + ch];
        const f = b + (px[o + ch] - b) / a;
        px[o + ch] = f < 0 ? 0 : f > 255 ? 255 : f;
      }
    }
    alpha[i] = Math.round(aFinal * srcA * 255);
  }

  const finalAlpha = feather > 0 ? featherAlpha(alpha, naturalWidth, naturalHeight, feather) : alpha;
  for (let i = 0; i < n; i++) px[i * 4 + 3] = finalAlpha[i];
  octx.putImageData(out, 0, 0);
  return outCanvas;
}

/** Upscales a working-resolution plane to natural size with smooth interpolation and reads it back. */
function upscalePlane(
  ww: number,
  wh: number,
  naturalWidth: number,
  naturalHeight: number,
  fill: (data: ImageData['data'], i: number) => void
): Uint8ClampedArray {
  const small = document.createElement('canvas');
  small.width = ww;
  small.height = wh;
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(ww, wh);
  for (let i = 0; i < ww * wh; i++) fill(img.data, i);
  sctx.putImageData(img, 0, 0);
  const big = document.createElement('canvas');
  big.width = naturalWidth;
  big.height = naturalHeight;
  const bctx = big.getContext('2d', { willReadFrequently: true })!;
  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(small, 0, 0, ww, wh, 0, 0, naturalWidth, naturalHeight);
  return bctx.getImageData(0, 0, naturalWidth, naturalHeight).data;
}

export interface InkOptions {
  /** Colour distance to the backdrop below which a pixel is paper/skin noise. */
  noiseFloor: number;
  noiseSpan: number;
  /** 0..100 — share of the lightest shading that becomes bare skin. */
  whitePoint: number;
  /** Optional box-blur radius for the alpha, in natural px. */
  feather: number;
  /**
   * Optional working-resolution 0..255 plane limiting WHERE ink may be
   * (the skin-photo mode's motif mask). Without it the whole image counts.
   */
  support?: Uint8ClampedArray;
}

/**
 * Turns the motif into **black ink only**, at full resolution.
 *
 * A tattoo artist never puts white on the skin to shade — only black
 * pigment, more or less dense. So each pixel's density is simply how much
 * darker it is than the local backdrop: `a = 1 − L / L_backdrop`. Colour is
 * always pure black. Composited with `multiply` (see the renderer) that gives
 * `skin · (1 − a)`: the skin itself shows wherever the paper was white, light
 * shading darkens it a little, deep shading a lot — and nothing on the body
 * can ever become lighter than the skin around it.
 */
export function composeInk(
  image: ImageSource,
  naturalWidth: number,
  naturalHeight: number,
  backdrop: Backdrop,
  ww: number,
  wh: number,
  options: InkOptions
): HTMLCanvasElement {
  const bg = upscalePlane(ww, wh, naturalWidth, naturalHeight, (data, i) => {
    const o = i * 4;
    data[o] = backdrop.r[i];
    data[o + 1] = backdrop.g[i];
    data[o + 2] = backdrop.b[i];
    data[o + 3] = 255;
  });
  const { support } = options;
  const sup = support
    ? upscalePlane(ww, wh, naturalWidth, naturalHeight, (data, i) => {
        const o = i * 4;
        data[o] = data[o + 1] = data[o + 2] = 255;
        data[o + 3] = support[i];
      })
    : null;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = naturalWidth;
  outCanvas.height = naturalHeight;
  const octx = outCanvas.getContext('2d', { willReadFrequently: true })!;
  octx.drawImage(image, 0, 0, naturalWidth, naturalHeight);
  const out = octx.getImageData(0, 0, naturalWidth, naturalHeight);
  const px = out.data;
  const n = naturalWidth * naturalHeight;

  const { noiseFloor, noiseSpan, feather } = options;
  // Up to half the tonal range can be handed back to the skin.
  const wp = Math.min(0.95, Math.max(0, options.whitePoint / 100) * 0.5);
  const alpha = new Uint8ClampedArray(n);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const r = px[o];
    const g = px[o + 1];
    const b = px[o + 2];
    const br = bg[o];
    const bgG = bg[o + 1];
    const bb = bg[o + 2];
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const lb = Math.max(1, 0.2126 * br + 0.7152 * bgG + 0.0722 * bb);
    let density = 1 - l / lb;
    if (density < 0) density = 0;
    density = density <= wp ? 0 : (density - wp) / (1 - wp);

    const dr = r - br;
    const dg = g - bgG;
    const db = b - bb;
    const t = (Math.sqrt(dr * dr + dg * dg + db * db) - noiseFloor) / noiseSpan;
    const gate = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

    let a = density * gate * (px[o + 3] / 255);
    if (sup) a *= sup[o + 3] / 255;
    alpha[i] = Math.round(a * 255);
    px[o] = px[o + 1] = px[o + 2] = 0;
  }

  const finalAlpha = feather > 0 ? featherAlpha(alpha, naturalWidth, naturalHeight, feather) : alpha;
  for (let i = 0; i < n; i++) px[i * 4 + 3] = finalAlpha[i];
  octx.putImageData(out, 0, 0);
  return outCanvas;
}

/**
 * Like `composeCutout`, but also divides the source backdrop back out of
 * semi-transparent pixels: `F = B + (C − B) / a`.
 *
 * Without this, a 40%-opaque pixel of grey shading still carries the *source
 * photo's* light skin colour, so it reads as a milky haze once placed on a
 * darker body — and black line art keeps a white fringe from the paper it was
 * scanned on. The alpha plane alone cannot express that; the colour has to be
 * corrected too.
 *
 * The backdrop and alpha planes are upscaled to full resolution and the
 * correction is applied against the original full-resolution pixels, so the
 * result keeps the source image's sharpness.
 */
export function composeMatte(
  image: ImageSource,
  naturalWidth: number,
  naturalHeight: number,
  alpha: Uint8ClampedArray,
  backdrop: Backdrop,
  ww: number,
  wh: number
): HTMLCanvasElement {
  // Backdrop colour and alpha are upscaled on SEPARATE canvases. Putting them
  // on one would make the browser interpolate the colour in premultiplied
  // space, so the backdrop would bleed towards black wherever alpha is low.
  const upscale = (fill: (data: ImageData['data'], i: number) => void) => {
    const small = document.createElement('canvas');
    small.width = ww;
    small.height = wh;
    const sctx = small.getContext('2d')!;
    const img = sctx.createImageData(ww, wh);
    for (let i = 0; i < ww * wh; i++) fill(img.data, i);
    sctx.putImageData(img, 0, 0);

    const big = document.createElement('canvas');
    big.width = naturalWidth;
    big.height = naturalHeight;
    const bctx = big.getContext('2d', { willReadFrequently: true })!;
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(small, 0, 0, ww, wh, 0, 0, naturalWidth, naturalHeight);
    return bctx.getImageData(0, 0, naturalWidth, naturalHeight).data;
  };

  const backdropFull = upscale((data, i) => {
    const o = i * 4;
    data[o] = backdrop.r[i];
    data[o + 1] = backdrop.g[i];
    data[o + 2] = backdrop.b[i];
    data[o + 3] = 255;
  });
  const alphaFull = upscale((data, i) => {
    const o = i * 4;
    data[o] = 255;
    data[o + 1] = 255;
    data[o + 2] = 255;
    data[o + 3] = alpha[i];
  });

  const outCanvas = document.createElement('canvas');
  outCanvas.width = naturalWidth;
  outCanvas.height = naturalHeight;
  const octx = outCanvas.getContext('2d', { willReadFrequently: true })!;
  octx.drawImage(image, 0, 0, naturalWidth, naturalHeight);
  const out = octx.getImageData(0, 0, naturalWidth, naturalHeight);

  for (let i = 0; i < naturalWidth * naturalHeight; i++) {
    const o = i * 4;
    const a255 = alphaFull[o + 3];
    out.data[o + 3] = a255;
    if (a255 === 0) continue;
    const a = a255 / 255;
    if (a < MIN_UNMIX_ALPHA || a >= 1) continue;
    for (let ch = 0; ch < 3; ch++) {
      const b = backdropFull[o + ch];
      const corrected = b + (out.data[o + ch] - b) / a;
      out.data[o + ch] = corrected < 0 ? 0 : corrected > 255 ? 255 : corrected;
    }
  }
  octx.putImageData(out, 0, 0);

  return outCanvas;
}
