import type { BodyImageMeta, FeatureFlags, Tattoo } from '@/types/project';
import { Canvas2DRenderer } from '@/rendering/Canvas2DRenderer';

const renderer = new Canvas2DRenderer();

/**
 * Export Renderer (Section 4.2 / 13): renders the full project at its
 * original resolution, independent of the on-screen editor zoom, with no UI
 * chrome — then encodes it as a JPEG (background is always opaque since JPG
 * has no alpha channel, Section 13.2).
 */
export async function exportJpeg(
  bodyImage: BodyImageMeta,
  tattoos: Tattoo[],
  featureFlags: FeatureFlags,
  quality = 0.92
): Promise<Blob> {
  const off = document.createElement('canvas');
  off.width = bodyImage.width;
  off.height = bodyImage.height;
  const ctx = off.getContext('2d');
  if (!ctx) throw new Error('Export failed.');

  renderer.renderExportFrame(ctx, bodyImage, tattoos, featureFlags);

  const blob = await new Promise<Blob | null>((resolve) => off.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('Export failed.');
  return blob;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
