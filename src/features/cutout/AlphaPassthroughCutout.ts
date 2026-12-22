import type { ImageSource } from '@/core/imageStore';
import type { CutoutAlgorithm, CutoutResult } from './CutoutService';

/**
 * A template that already carries its own transparency needs nothing done to
 * it. Returning `null` means "use the original untouched", which also keeps a
 * clean PNG safe from being mangled by one of the other two algorithms.
 */
export class AlphaPassthroughCutout implements CutoutAlgorithm {
  async run(_image: ImageSource, _naturalWidth: number, _naturalHeight: number): Promise<CutoutResult> {
    return { canvas: null };
  }
}
