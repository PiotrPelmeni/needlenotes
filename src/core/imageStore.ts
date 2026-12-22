/**
 * Holds the actual decoded pixel sources (ImageBitmap/HTMLImageElement) outside
 * of the serializable app state. Undo/redo snapshots only ever store plain
 * data (ids, transforms, flags) — the pixels themselves are looked up here by
 * id, mirroring the `imgStore` map from the original single-file prototype.
 */

export type ImageSource = ImageBitmap | HTMLImageElement | HTMLCanvasElement;

export interface LoadedImage {
  img: ImageSource;
  width: number;
  height: number;
}

export const BODY_IMAGE_KEY = '__body__';

class ImageStore {
  private map = new Map<string, LoadedImage>();
  /** The as-uploaded image for each tattoo id, kept aside so a crop can be redrawn/expanded later without re-uploading. */
  private originals = new Map<string, LoadedImage>();
  /**
   * The uploaded file each image was decoded from, kept so a saved project can
   * embed the exact bytes instead of a lossy re-encode. Duplicated tattoos share
   * the same Blob, which lets the project writer store it only once.
   */
  private sources = new Map<string, Blob>();

  set(id: string, entry: LoadedImage): void {
    this.map.set(id, entry);
  }

  get(id: string): LoadedImage | undefined {
    return this.map.get(id);
  }

  setOriginal(id: string, entry: LoadedImage): void {
    this.originals.set(id, entry);
  }

  getOriginal(id: string): LoadedImage | undefined {
    return this.originals.get(id);
  }

  setSource(id: string, blob: Blob): void {
    this.sources.set(id, blob);
  }

  getSource(id: string): Blob | undefined {
    return this.sources.get(id);
  }

  delete(id: string): void {
    this.map.delete(id);
    this.originals.delete(id);
    this.sources.delete(id);
  }

  clear(): void {
    this.map.clear();
    this.originals.clear();
    this.sources.clear();
  }
}

export const imageStore = new ImageStore();
