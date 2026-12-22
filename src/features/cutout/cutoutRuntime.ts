import { imageStore } from '@/core/imageStore';
import type { CutoutMode, FeatureFlags, MarkStroke, Tattoo } from '@/types/project';
import { AlphaPassthroughCutout } from './AlphaPassthroughCutout';
import { detectCutoutMode, isGreyscaleDesign, type CutoutDetection } from './detectCutoutMode';
import { FlatBackgroundCutout } from './FlatBackgroundCutout';
import { SkinPhotoCutout } from './SkinPhotoCutout';
import type { CutoutAlgorithm } from './CutoutService';

const algorithms: Record<CutoutMode, CutoutAlgorithm> = {
  'skin-photo': new SkinPhotoCutout(),
  'flat-background': new FlatBackgroundCutout(),
  alpha: new AlphaPassthroughCutout()
};

/**
 * Detection results live here rather than in the undo-snapshotted app state:
 * they describe the image, not a user decision, so undo must not revert them.
 */
const detections = new Map<string, CutoutDetection>();

interface CacheEntry {
  mode: CutoutMode;
  sensitivity: number;
  edge: number;
  /** Compared by reference — stroke arrays are always replaced wholesale, never mutated in place. */
  strokes: MarkStroke[];
  unmix: boolean;
  inkBlack: boolean;
  whitePoint: number;
  naturalWidth: number;
  naturalHeight: number;
  /** `null` = this mode had nothing to do; use the original image. */
  canvas: HTMLCanvasElement | null;
}

const cache = new Map<string, CacheEntry>();
const computing = new Set<string>();
const failed = new Set<string>();

type Listener = (tattooId: string) => void;
const listeners = new Set<Listener>();

export function onCutoutUpdate(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(id: string): void {
  for (const fn of listeners) fn(id);
}

export function getDetection(id: string): CutoutDetection | undefined {
  return detections.get(id);
}

/** Runs detection for a tattoo's current pixels. Called on upload and after a crop. */
export function detectForTattoo(tattoo: Tattoo): void {
  const entry = imageStore.get(tattoo.id);
  if (!entry) return;
  detections.set(tattoo.id, detectCutoutMode(entry.img, tattoo.naturalWidth, tattoo.naturalHeight));
  notify(tattoo.id);
}

/** The mode actually used: the user's override, or what was detected. */
export function effectiveMode(tattoo: Tattoo): CutoutMode {
  if (tattoo.cutout.mode !== 'auto') return tattoo.cutout.mode;
  return detections.get(tattoo.id)?.mode ?? 'skin-photo';
}

/**
 * Whether the motif is rendered as black ink only. Never for an image that
 * already brings its own transparency — that one bypasses the cutout.
 */
export function effectiveInkBlack(tattoo: Tattoo): boolean {
  const mode = effectiveMode(tattoo);
  if (mode === 'alpha') return false;
  const ink = tattoo.cutout.ink ?? 'auto';
  if (ink !== 'auto') return ink === 'black';
  const d = detections.get(tattoo.id);
  return mode === 'flat-background' && !!d && isGreyscaleDesign(d);
}

/** Black ink is laid onto the skin by multiplying (pigment only ever takes light away). */
export function usesInkBlend(tattoo: Tattoo, featureFlags: FeatureFlags): boolean {
  return featureFlags.cutout && effectiveInkBlack(tattoo);
}

function matchesCache(cached: CacheEntry | undefined, t: Tattoo): cached is CacheEntry {
  return (
    !!cached &&
    cached.mode === effectiveMode(t) &&
    cached.sensitivity === t.cutout.sensitivity &&
    cached.edge === t.cutout.edge &&
    cached.strokes === t.cutout.strokes &&
    cached.unmix === t.cutout.unmix &&
    cached.inkBlack === effectiveInkBlack(t) &&
    cached.whitePoint === t.cutout.whitePoint &&
    cached.naturalWidth === t.naturalWidth &&
    cached.naturalHeight === t.naturalHeight
  );
}

export function isComputing(id: string): boolean {
  return computing.has(id);
}

export function didFail(id: string): boolean {
  return failed.has(id);
}

export function hasCachedResult(tattoo: Tattoo): boolean {
  return matchesCache(cache.get(tattoo.id), tattoo);
}

export function clearCutoutCache(id: string): void {
  cache.delete(id);
  detections.delete(id);
}

export function clearAllCutoutCache(): void {
  cache.clear();
  detections.clear();
  computing.clear();
  failed.clear();
}

/**
 * Returns the best currently-available image for `tattoo` — the finished
 * cutout if ready, otherwise the original while a (re)computation runs.
 * Call from the render loop; subscribe via `onCutoutUpdate` to know when to
 * re-render.
 */
export function ensureProcessedImage(tattoo: Tattoo) {
  const entry = imageStore.get(tattoo.id);
  if (!entry) return null;

  const cached = cache.get(tattoo.id);
  if (matchesCache(cached, tattoo)) return cached.canvas ?? entry.img;
  if (!computing.has(tattoo.id)) void computeCutout(tattoo);
  return entry.img;
}

/**
 * The tattoo's pixels as they leave the cutout stage — what every later
 * stage (colour filter, adjustment) and its UI works on.
 */
export function cutoutStageImage(tattoo: Tattoo, featureFlags: FeatureFlags) {
  const entry = imageStore.get(tattoo.id);
  if (!entry) return null;
  // 'alpha' means the template already carries its transparency — skip the pipeline entirely.
  const useCutout = featureFlags.cutout && effectiveMode(tattoo) !== 'alpha';
  return useCutout ? ensureProcessedImage(tattoo) ?? entry.img : entry.img;
}

export async function computeCutout(tattoo: Tattoo): Promise<void> {
  const entry = imageStore.get(tattoo.id);
  if (!entry || computing.has(tattoo.id)) return;

  if (!detections.has(tattoo.id)) detectForTattoo(tattoo);

  computing.add(tattoo.id);
  failed.delete(tattoo.id);
  notify(tattoo.id);
  try {
    await new Promise((r) => setTimeout(r, 0)); // let the UI paint the "busy" status first
    const mode = effectiveMode(tattoo);
    const { sensitivity, edge, strokes, unmix, whitePoint } = tattoo.cutout;
    const inkBlack = effectiveInkBlack(tattoo);
    const result = await algorithms[mode].run(entry.img, tattoo.naturalWidth, tattoo.naturalHeight, {
      sensitivity,
      edge,
      strokes,
      unmix,
      inkBlack,
      whitePoint
    });
    cache.set(tattoo.id, {
      mode,
      sensitivity,
      edge,
      strokes,
      unmix,
      inkBlack,
      whitePoint,
      naturalWidth: tattoo.naturalWidth,
      naturalHeight: tattoo.naturalHeight,
      canvas: result.canvas
    });
  } catch (err) {
    failed.add(tattoo.id);
    console.error('Cutout failed:', err);
  } finally {
    computing.delete(tattoo.id);
    notify(tattoo.id);
  }
}
