import type { SkinShading } from '@/types/project';
import { sampleGrid, type ShadingMap } from './shadingMap';

/**
 * Puts already-rendered tattoo pixels into the body photo's light, in place.
 *
 * `ctx` holds the tattoo (warped, with opacity) on a transparent scratch
 * canvas whose pixel (0,0) is body-photo pixel (originX, originY), with
 * `res` scratch pixels per body-photo pixel.
 *
 * The light is taken *relative to the average light under the tattoo*: the
 * tattoo keeps the tone the user dialled in, and only the variation across it
 * is added — darker in the grooves, lighter with a skin sheen on the bulges.
 */
export function applySkinShading(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  originX: number,
  originY: number,
  shading: SkinShading,
  map: ShadingMap,
  res = 1
): void {
  const k = shading.strength / 100;
  const tex = (shading.texture / 100) * 0.9;
  if (k <= 0 && tex <= 0) return;

  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const lights = new Float32Array(w * h);

  // Pass 1: light per covered pixel + alpha-weighted reference level.
  let sum = 0;
  let weight = 0;
  for (let y = 0; y < h; y++) {
    const by = originY + (y + 0.5) / res;
    if (by < 0 || by >= map.height) continue;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const a = d[i * 4 + 3];
      if (!a) continue;
      const bx = originX + (x + 0.5) / res;
      if (bx < 0 || bx >= map.width) continue;
      const l = sampleGrid(map, map.light, bx, by);
      lights[i] = l;
      sum += l * a;
      weight += a;
    }
  }
  if (!weight) return;
  const ref = Math.max(0.02, sum / weight);

  // Pass 2: modulate.
  for (let y = 0; y < h; y++) {
    const by = Math.floor(originY + (y + 0.5) / res);
    if (by < 0 || by >= map.height) continue;
    const rowBase = by * map.width;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      if (!d[o + 3]) continue;
      const bx = Math.floor(originX + (x + 0.5) / res);
      if (bx < 0 || bx >= map.width) continue;

      const s = clamp(lights[i] / ref, 0.2, 2.5);
      // Diffuse: the ink reflects less where the skin gets less light.
      const mult = clamp(1 + (s - 1) * k, 0.2, 1.8);
      // Specular: skin shine sits on top of the ink, lifting it towards white.
      // Scaled by coverage: on translucent shading the photo's skin underneath
      // already carries its own shine, so lifting the ink as well would paint
      // a pale veil over the body.
      const sheen = clamp((s - 1) * k * 0.45, 0, 0.45) * (d[o + 3] / 255);
      const bi = rowBase + bx;
      const detail = (map.lum[bi] - map.lumSmooth[bi]) * tex;

      for (let c = 0; c < 3; c++) {
        let v = d[o + c] * mult;
        v += (255 - v) * sheen;
        d[o + c] = v + detail;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
