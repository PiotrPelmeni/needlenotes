import type { BodyImageMeta, FeatureFlags, RegionStroke, Tattoo } from '@/types/project';
import {
  defaultAdjust,
  defaultCutout,
  defaultFeatureFlags,
  defaultPalette,
  defaultShading,
  defaultPattern,
  defaultTextSpec,
  defaultWarp
} from '@/types/project';
import { BODY_IMAGE_KEY, imageStore, type LoadedImage } from '@/core/imageStore';
import { loadImageFromFile } from '@/image/loader';
import { cropImage } from '@/image/crop';
import { renderText } from '@/features/text/renderText';
import { readZip, writeZip, type ZipEntry } from './zip';

/**
 * Project file (Section 16): a ZIP holding `project.json` plus every image the
 * project uses, as the bytes originally uploaded. Re-loading those through the
 * normal loader and re-applying each tattoo's crop yields exactly the pixels
 * the editor had, so everything derived from them (cutout, palette, shading)
 * is simply recomputed. Text tattoos carry no image — they re-render from
 * their `TextSpec`.
 */

export const PROJECT_EXTENSION = '.tattoo';
const FORMAT_ID = 'needlenotes-project';
/** Format ID written before the rename to NeedleNotes; still accepted when opening. */
const LEGACY_FORMAT_ID = 'tattoo-planner-project';
const FORMAT_VERSION = 1;
const MANIFEST = 'project.json';

interface ProjectManifest {
  format: typeof FORMAT_ID | typeof LEGACY_FORMAT_ID;
  version: number;
  savedAt: string;
  body: { file: string } & BodyImageMeta;
  /** Tattoo id → image path inside the archive (absent for text tattoos). */
  tattooImages: Record<string, string>;
  tattoos: Tattoo[];
  selectedId: string | null;
  featureFlags: FeatureFlags;
  /** Added later — absent in older files. */
  regionStrokes?: RegionStroke[];
  view: { zoomFactor: number; pan: { x: number; y: number } };
}

export interface ProjectSnapshot {
  bodyImage: BodyImageMeta;
  tattoos: Tattoo[];
  selectedId: string | null;
  featureFlags: FeatureFlags;
  regionStrokes: RegionStroke[];
  zoomFactor: number;
  pan: { x: number; y: number };
}

export interface LoadedProject extends ProjectSnapshot {
  body: LoadedImage;
  bodySource: Blob;
  images: Map<string, { original: LoadedImage; current: LoadedImage; source: Blob | null }>;
}

export class ProjectFileError extends Error {}

const EXT_BY_TYPE: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const TYPE_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

async function encodePng(image: LoadedImage): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  c.getContext('2d')!.drawImage(image.img, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/png'));
  if (!blob) throw new ProjectFileError('Image could not be saved.');
  return blob;
}

export async function saveProject(project: ProjectSnapshot): Promise<Blob> {
  const entries: ZipEntry[] = [];
  const pathByBlob = new Map<Blob, string>();

  async function addImage(id: string, fallback: LoadedImage | undefined, baseName: string): Promise<string> {
    const blob = imageStore.getSource(id) ?? (fallback ? await encodePng(fallback) : undefined);
    if (!blob) throw new ProjectFileError('Image data is missing – the project cannot be saved.');
    const known = pathByBlob.get(blob);
    if (known) return known;
    const path = `images/${baseName}.${EXT_BY_TYPE[blob.type] ?? 'png'}`;
    entries.push({ name: path, data: new Uint8Array(await blob.arrayBuffer()) });
    pathByBlob.set(blob, path);
    return path;
  }

  const bodyPath = await addImage(BODY_IMAGE_KEY, imageStore.get(BODY_IMAGE_KEY), 'body');
  const tattooImages: Record<string, string> = {};
  for (const t of project.tattoos) {
    if (t.text) continue;
    tattooImages[t.id] = await addImage(t.id, imageStore.getOriginal(t.id), 'tattoo-' + t.id);
  }

  const manifest: ProjectManifest = {
    format: FORMAT_ID,
    version: FORMAT_VERSION,
    savedAt: new Date().toISOString(),
    body: { file: bodyPath, ...project.bodyImage },
    tattooImages,
    tattoos: project.tattoos,
    selectedId: project.selectedId,
    featureFlags: project.featureFlags,
    regionStrokes: project.regionStrokes,
    view: { zoomFactor: project.zoomFactor, pan: project.pan }
  };
  entries.unshift({ name: MANIFEST, data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
  return writeZip(entries);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Fills in any field a (possibly older) project file lacks, so the rest of the app can rely on the full shape. */
function normalizeTattoo(raw: unknown): Tattoo {
  if (!isObject(raw) || typeof raw.id !== 'string') throw new ProjectFileError('The project file contains an invalid tattoo.');
  const r = raw as Partial<Tattoo>;
  return {
    id: r.id!,
    name: typeof r.name === 'string' ? r.name : 'Tattoo',
    naturalWidth: Number(r.naturalWidth) || 0,
    naturalHeight: Number(r.naturalHeight) || 0,
    visible: r.visible !== false,
    opacity: typeof r.opacity === 'number' ? r.opacity : 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, flipX: false, flipY: false, ...r.transform },
    warp: { ...defaultWarp(), ...r.warp },
    cutout: { ...defaultCutout(), ...r.cutout, strokes: Array.isArray(r.cutout?.strokes) ? r.cutout!.strokes : [] },
    adjust: { ...defaultAdjust(), ...r.adjust },
    palette: { ...defaultPalette(), ...r.palette, hidden: Array.isArray(r.palette?.hidden) ? r.palette!.hidden : [] },
    shading: { ...defaultShading(), ...r.shading },
    pattern: { ...defaultPattern(), ...r.pattern },
    crop: isObject(r.crop) ? (r.crop as Tattoo['crop']) : null,
    text: isObject(r.text) ? { ...defaultTextSpec(), ...r.text } : null,
    hiddenRegions: Array.isArray(r.hiddenRegions) ? r.hiddenRegions.filter((x) => typeof x === 'string') : []
  };
}

function fileFromEntry(files: Map<string, Uint8Array<ArrayBuffer>>, path: string): File {
  const data = files.get(path);
  if (!data) throw new ProjectFileError(`Image “${path}” is missing from the project file.`);
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return new File([data], path.split('/').pop() ?? path, { type: TYPE_BY_EXT[ext] ?? 'image/png' });
}

export async function loadProject(file: Blob): Promise<LoadedProject> {
  const files = await readZip(file);
  const manifestBytes = files.get(MANIFEST);
  if (!manifestBytes) throw new ProjectFileError('Not a NeedleNotes project file (project.json is missing).');

  let manifest: ProjectManifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch {
    throw new ProjectFileError('The project file is damaged (project.json is unreadable).');
  }
  if (!isObject(manifest) || (manifest.format !== FORMAT_ID && manifest.format !== LEGACY_FORMAT_ID)) {
    throw new ProjectFileError('Not a NeedleNotes project file.');
  }
  if (typeof manifest.version !== 'number' || manifest.version > FORMAT_VERSION) {
    throw new ProjectFileError('The project file comes from a newer version of NeedleNotes.');
  }
  if (!isObject(manifest.body) || typeof manifest.body.file !== 'string' || !Array.isArray(manifest.tattoos)) {
    throw new ProjectFileError('The project file is incomplete.');
  }

  const bodySource = fileFromEntry(files, manifest.body.file);
  const body = await loadImageFromFile(bodySource);

  const tattoos = manifest.tattoos.map(normalizeTattoo);
  const images: LoadedProject['images'] = new Map();
  const loadedByPath = new Map<string, { image: LoadedImage; source: Blob }>();
  for (const t of tattoos) {
    let original: LoadedImage;
    let source: Blob | null = null;
    if (t.text) {
      original = await renderText(t.text);
    } else {
      const path = manifest.tattooImages?.[t.id];
      if (typeof path !== 'string') throw new ProjectFileError(`Image for “${t.name}” is missing from the project file.`);
      let loaded = loadedByPath.get(path);
      if (!loaded) {
        const f = fileFromEntry(files, path);
        loaded = { image: await loadImageFromFile(f), source: f };
        loadedByPath.set(path, loaded);
      }
      original = loaded.image;
      source = loaded.source;
    }
    const current = await cropImage(original, t.crop);
    t.naturalWidth = current.width;
    t.naturalHeight = current.height;
    images.set(t.id, { original, current, source });
  }

  const ids = new Set(tattoos.map((t) => t.id));
  const view = isObject(manifest.view) ? manifest.view : undefined;
  return {
    body,
    bodySource,
    bodyImage: { width: body.width, height: body.height },
    tattoos,
    images,
    selectedId: manifest.selectedId && ids.has(manifest.selectedId) ? manifest.selectedId : null,
    featureFlags: { ...defaultFeatureFlags(), ...(isObject(manifest.featureFlags) ? manifest.featureFlags : {}) },
    regionStrokes: Array.isArray(manifest.regionStrokes)
      ? manifest.regionStrokes.filter((st) => isObject(st) && typeof st.region === 'string' && Array.isArray(st.points))
      : [],
    zoomFactor: typeof view?.zoomFactor === 'number' ? view.zoomFactor : 1,
    pan: isObject(view?.pan) ? { x: Number(view.pan.x) || 0, y: Number(view.pan.y) || 0 } : { x: 0, y: 0 }
  };
}

export function isProjectFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith(PROJECT_EXTENSION) || name.endsWith('.zip') || file.type === 'application/zip';
}
