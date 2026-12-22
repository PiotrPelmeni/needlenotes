import type { ImageSource, LoadedImage } from '@/core/imageStore';

export const MAX_DIMENSION = 4096;
export const MAX_FILE_BYTES = 60 * 1024 * 1024;
export const SUPPORTS_BITMAP = typeof createImageBitmap === 'function';

const ACCEPTED_TYPE = /^image\/(png|jpe?g|webp)$/i;

export class ImageLoadError extends Error {}

export async function loadImageFromFile(file: File): Promise<LoadedImage> {
  if (!file.type || !ACCEPTED_TYPE.test(file.type)) {
    throw new ImageLoadError('Unsupported format. Please use JPG, PNG or WebP.');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new ImageLoadError('File is too large (max. 60 MB).');
  }

  let bitmap: ImageSource;
  try {
    bitmap = SUPPORTS_BITMAP
      ? await createImageBitmap(file, { imageOrientation: 'from-image' })
      : await loadViaImageElement(file);
  } catch {
    try {
      bitmap = await loadViaImageElement(file);
    } catch {
      throw new ImageLoadError('Image could not be read. The file may be damaged.');
    }
  }

  let w = bitmap.width;
  let h = bitmap.height;
  if (w === 0 || h === 0) {
    throw new ImageLoadError('Invalid image.');
  }

  if (w > MAX_DIMENSION || h > MAX_DIMENSION) {
    const ratio = Math.min(MAX_DIMENSION / w, MAX_DIMENSION / h);
    const nw = Math.round(w * ratio);
    const nh = Math.round(h * ratio);
    bitmap = await downscale(bitmap, nw, nh);
    w = nw;
    h = nh;
  }

  return { img: bitmap, width: w, height: h };
}

function loadViaImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new ImageLoadError('Image could not be loaded.'));
    im.src = url;
  });
}

async function downscale(source: ImageSource, w: number, h: number): Promise<ImageSource> {
  const off = document.createElement('canvas');
  off.width = w;
  off.height = h;
  off.getContext('2d')!.drawImage(source, 0, 0, w, h);
  if (SUPPORTS_BITMAP) {
    return await createImageBitmap(off);
  }
  return off;
}
