import { BODY_IMAGE_KEY, imageStore } from '@/core/imageStore';
import { CATEGORY_BODY_SKIN, CATEGORY_FACE_SKIN, getSegmenter } from './mediapipeSegmenter';

export interface SkinMask {
  /** 1 where skin was detected, 0 elsewhere. Body-photo resolution. */
  data: Uint8Array;
  width: number;
  height: number;
  /** Same mask as an alpha canvas, for clipping the rendered tattoo. */
  canvas: HTMLCanvasElement;
}

export type SkinMaskStatus = 'idle' | 'computing' | 'ready' | 'failed';

const WORKING_SIZE = 512;
const MIN_COVERAGE = 0.02;

let currentMask: SkinMask | null = null;
let status: SkinMaskStatus = 'idle';
let errorMessage: string | null = null;
let inFlight: Promise<void> | null = null;
/** Bumped on every successful detection so per-tattoo caches know their profile is stale. */

type Listener = () => void;
const listeners = new Set<Listener>();
export function onSkinMaskUpdate(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify(): void {
  for (const fn of listeners) fn();
}

export function getSkinMaskStatus(): SkinMaskStatus {
  return status;
}
export function getSkinMaskError(): string | null {
  return errorMessage;
}
export function getSkinMask(): SkinMask | null {
  return currentMask;
}

export function clearSkinMaskCache(): void {
  currentMask = null;
  status = 'idle';
  errorMessage = null;
  inFlight = null;
  notify();
}

/**
 * Segments the body photo into skin / not-skin once per photo. This is the
 * geometric input for the whole warp now: the silhouette of the limb gives
 * both its cross-section (see limbProfile.ts) and the boundary the tattoo
 * must not spill past.
 */
export async function detectSkinForBodyImage(): Promise<void> {
  if (inFlight) return inFlight;
  const entry = imageStore.get(BODY_IMAGE_KEY);
  if (!entry) return;

  status = 'computing';
  errorMessage = null;
  notify();

  inFlight = (async () => {
    try {
      currentMask = await segmentSkin(entry.img, entry.width, entry.height);
      status = 'ready';
    } catch (err) {
      currentMask = null;
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : 'Skin detection failed.';
    } finally {
      inFlight = null;
      notify();
    }
  })();
  return inFlight;
}

async function segmentSkin(image: Parameters<CanvasRenderingContext2D['drawImage']>[0], width: number, height: number): Promise<SkinMask> {
  let segmenter: Awaited<ReturnType<typeof getSegmenter>>;
  try {
    segmenter = await getSegmenter();
  } catch {
    throw new Error('Segmentation model could not be loaded.');
  }

  // The model runs at a fixed small resolution anyway, so segment a downscaled
  // copy and upscale the result — the silhouette only needs to be accurate to
  // a few pixels for the cross-section fit.
  const ratio = Math.min(1, WORKING_SIZE / Math.max(width, height));
  const ww = Math.max(1, Math.round(width * ratio));
  const wh = Math.max(1, Math.round(height * ratio));

  const work = document.createElement('canvas');
  work.width = ww;
  work.height = wh;
  work.getContext('2d', { willReadFrequently: true })!.drawImage(image, 0, 0, ww, wh);

  let categories: Uint8Array;
  try {
    const result = segmenter.segment(work);
    const mask = result.categoryMask;
    if (!mask) throw new Error('no mask returned');
    categories = mask.getAsUint8Array();
    mask.close();
    result.close?.();
  } catch (err) {
    throw new Error('Segmentation failed: ' + (err instanceof Error ? err.message : String(err)));
  }

  const smallCanvas = document.createElement('canvas');
  smallCanvas.width = ww;
  smallCanvas.height = wh;
  const sctx = smallCanvas.getContext('2d')!;
  const small = sctx.createImageData(ww, wh);
  let skinCount = 0;
  for (let i = 0; i < ww * wh; i++) {
    const isSkin = categories[i] === CATEGORY_BODY_SKIN || categories[i] === CATEGORY_FACE_SKIN;
    if (isSkin) skinCount++;
    const o = i * 4;
    small.data[o] = 255;
    small.data[o + 1] = 255;
    small.data[o + 2] = 255;
    small.data[o + 3] = isSkin ? 255 : 0;
  }
  if (skinCount / (ww * wh) < MIN_COVERAGE) {
    throw new Error('No skin detected in the photo.');
  }
  sctx.putImageData(small, 0, 0);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(smallCanvas, 0, 0, width, height);

  const pixels = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4 + 3] > 127 ? 1 : 0;

  return { data, width, height, canvas };
}
