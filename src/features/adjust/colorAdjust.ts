import type { ImageSource } from '@/core/imageStore';
import { isNeutralAdjust, type ColorAdjust } from '@/types/project';

interface CacheEntry {
  /** Compared by reference — a finished cutout swaps in a new canvas. */
  source: ImageSource;
  key: string;
  canvas: HTMLCanvasElement;
}

const cache = new Map<string, CacheEntry>();

export function clearAllAdjustCache(): void {
  cache.clear();
}

function keyOf(a: ColorAdjust, w: number, h: number): string {
  return [a.brightness, a.contrast, a.blackPoint, a.whitePoint, a.fade, a.saturation, a.hue, a.temperature, w, h].join('|');
}

/**
 * Returns `source` with the tattoo's colour correction baked in, or `source`
 * itself when every setting is neutral. Runs synchronously from the render
 * loop, so the result is cached per tattoo and only recomputed when either the
 * settings or the upstream (cutout) image change.
 */
export function applyColorAdjust(id: string, source: ImageSource, w: number, h: number, adjust: ColorAdjust): ImageSource {
  if (isNeutralAdjust(adjust)) return source;

  const key = keyOf(adjust, w, h);
  const cached = cache.get(id);
  if (cached && cached.source === source && cached.key === key) return cached.canvas;

  const canvas = cached?.canvas ?? document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return source;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);

  const img = ctx.getImageData(0, 0, w, h);
  adjustPixels(img.data, adjust);
  ctx.putImageData(img, 0, 0);

  cache.set(id, { source, key, canvas });
  return canvas;
}

/**
 * Order: levels → brightness → contrast → temperature (all per channel, so
 * folded into one lookup table each) → saturation/hue (3×3 matrix, same
 * luminance weights as CSS `saturate()`/`hue-rotate()`) → fade.
 */
function adjustPixels(data: Uint8ClampedArray, a: ColorAdjust): void {
  const black = Math.min(a.blackPoint, a.whitePoint - 1) / 255;
  const white = Math.max(a.whitePoint, a.blackPoint + 1) / 255;
  const brightness = (a.brightness / 100) * 0.5;
  const contrast = Math.pow(3, a.contrast / 100);
  const t = a.temperature / 100;
  const channelGain = [1 + 0.2 * t, 1 + 0.03 * t, 1 - 0.2 * t];

  const pre = [new Float32Array(256), new Float32Array(256), new Float32Array(256)];
  for (let v = 0; v < 256; v++) {
    let x = (v / 255 - black) / (white - black);
    x = Math.min(1, Math.max(0, x));
    x += brightness;
    x = (x - 0.5) * contrast + 0.5;
    for (let c = 0; c < 3; c++) pre[c][v] = x * channelGain[c] * 255;
  }

  const fade = (a.fade / 100) * 0.45;
  const post = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) post[v] = Math.round(255 * fade + v * (1 - fade));

  const m = colorMatrix(1 + a.saturation / 100, (a.hue * Math.PI) / 180);
  const identity = a.saturation === 0 && a.hue === 0;
  const [pr, pg, pb] = pre;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = pr[data[i]];
    const g = pg[data[i + 1]];
    const b = pb[data[i + 2]];
    if (identity) {
      data[i] = post[clampByte(r)];
      data[i + 1] = post[clampByte(g)];
      data[i + 2] = post[clampByte(b)];
    } else {
      data[i] = post[clampByte(m[0] * r + m[1] * g + m[2] * b)];
      data[i + 1] = post[clampByte(m[3] * r + m[4] * g + m[5] * b)];
      data[i + 2] = post[clampByte(m[6] * r + m[7] * g + m[8] * b)];
    }
  }
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}

/** saturate(s) · hue-rotate(θ), row-major — matrices from the CSS Filter Effects spec. */
function colorMatrix(s: number, theta: number): number[] {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const hue = [
    0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
    0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.14, 0.072 - cos * 0.072 - sin * 0.283,
    0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072
  ];
  const sat = [
    0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s
  ];
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = sat[r * 3] * hue[c] + sat[r * 3 + 1] * hue[3 + c] + sat[r * 3 + 2] * hue[6 + c];
    }
  }
  return out;
}
