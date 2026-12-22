import type { ImageSource, LoadedImage } from '@/core/imageStore';
import type { TattooRegion } from '@/types/project';
import { SUPPORTS_BITMAP } from '@/image/loader';

/**
 * Renders `region` (in `original`'s own natural pixel coordinates) out to a
 * new, standalone image. `region === null` returns `original` unchanged, so
 * "no crop" never allocates a redundant copy.
 */
export async function cropImage(original: LoadedImage, region: TattooRegion | null): Promise<LoadedImage> {
  if (!region) return original;

  const width = Math.max(1, Math.round(region.width));
  const height = Math.max(1, Math.round(region.height));
  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  off.getContext('2d')!.drawImage(original.img, region.x, region.y, width, height, 0, 0, width, height);

  const img: ImageSource = SUPPORTS_BITMAP ? await createImageBitmap(off) : off;
  return { img, width, height };
}
