import type { ImageSource } from '@/core/imageStore';
import type { MarkStroke } from '@/types/project';

export interface CutoutOptions {
  /** 0..100, meaning depends on the mode (ink contrast vs. background threshold) */
  sensitivity: number;
  /** 0..12 — edge softening radius in working px */
  edge: number;
  strokes: MarkStroke[];
  /** Divide the source background/skin colour back out of semi-transparent pixels */
  unmix: boolean;
  /** Turn every tone into black ink at partial density (no source colour survives). */
  inkBlack: boolean;
  /** 0..100 — with `inkBlack`: share of the lightest shading dropped to bare skin. */
  whitePoint: number;
}

export interface CutoutResult {
  /**
   * The cutout at full natural resolution, or `null` when this mode has
   * nothing to do (an already-transparent template, or a skin photo the user
   * has not marked yet). `null` means "use the original image untouched" —
   * deliberately not an error, so nothing silently falls back to guessing.
   */
  canvas: HTMLCanvasElement | null;
}

export interface CutoutAlgorithm {
  run(image: ImageSource, naturalWidth: number, naturalHeight: number, options: CutoutOptions): Promise<CutoutResult>;
}
