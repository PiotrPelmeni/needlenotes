import { create } from 'zustand';
import type { BodyImageMeta, BodyRegionId, FeatureFlags, RegionStroke, Tattoo, TattooRegion, TextSpec } from '@/types/project';
import { defaultAdjust, defaultCutout, defaultFeatureFlags, defaultPalette, defaultPattern, defaultShading, defaultWarp } from '@/types/project';
import { clearAllPatternCache } from '@/features/pattern/patternRender';
import { BODY_IMAGE_KEY, imageStore } from '@/core/imageStore';
import { loadImageFromFile } from '@/image/loader';
import { cropImage } from '@/image/crop';
import { clearAllCutoutCache, clearCutoutCache, detectForTattoo } from '@/features/cutout/cutoutRuntime';
import { clearAllAdjustCache } from '@/features/adjust/colorAdjust';
import { clearAllPaletteCache } from '@/features/palette/paletteRuntime';
import { clearSkinMaskCache, detectSkinForBodyImage } from '@/features/skin-detection/skinMaskRuntime';
import { clearShadingMapCache } from '@/features/skin-shading/shadingMap';
import {
  clearBodyRegionsCache,
  detectBodyRegions,
  setRegionStrokes as applyRegionStrokes
} from '@/features/body-regions/bodyRegionsRuntime';
import { isRenderedFrom, renderText } from '@/features/text/renderText';
import { loadProject } from '@/project/projectFile';

const MAX_HISTORY = 60;

let nextTattooId = 1;
function newTattooId(): string {
  return 't' + nextTattooId++;
}

interface Snapshot {
  selectedId: string | null;
  tattoos: Tattoo[];
}

function cloneTattoo(t: Tattoo): Tattoo {
  return {
    ...t,
    transform: { ...t.transform },
    warp: { ...t.warp },
    cutout: { ...t.cutout },
    adjust: { ...t.adjust },
    palette: { ...t.palette },
    shading: { ...t.shading },
    pattern: { ...t.pattern },
    text: t.text ? { ...t.text } : null,
    hiddenRegions: [...t.hiddenRegions]
  };
}

function snapshotOf(state: Pick<ProjectState, 'tattoos' | 'selectedId'>): Snapshot {
  return { selectedId: state.selectedId, tattoos: state.tattoos.map(cloneTattoo) };
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 8;

export function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

export interface ProjectState {
  bodyImage: BodyImageMeta | null;
  tattoos: Tattoo[];
  selectedId: string | null;
  zoomFactor: number;
  /** Screen-pixel offset of the body photo from its centered position. */
  pan: { x: number; y: number };
  /** Status-bar tools: mouse wheel zooms at the cursor / left-drag moves the view. */
  wheelZoomEnabled: boolean;
  panModeEnabled: boolean;
  featureFlags: FeatureFlags;
  /** Painted corrections to the detected body regions (body-photo coords). Not part of undo history. */
  regionStrokes: RegionStroke[];

  history: Snapshot[];
  historyIndex: number;

  loadError: string | null;

  setBodyImage: (file: File) => Promise<void>;
  /** Replaces the whole project with the one stored in a project file (see `project/projectFile`). */
  openProject: (file: File) => Promise<void>;
  addTattooFiles: (files: File[]) => Promise<void>;
  addTextTattoo: (spec: TextSpec) => Promise<void>;
  updateTextTattoo: (id: string, spec: TextSpec) => Promise<void>;
  selectTattoo: (id: string | null) => void;
  deleteTattoo: (id: string) => void;
  duplicateTattoo: (id: string) => void;
  toggleVisibility: (id: string) => void;
  renameTattoo: (id: string, name: string) => void;
  moveLayer: (id: string, direction: 1 | -1) => void;

  updateTransform: (id: string, patch: Partial<Tattoo['transform']>) => void;
  updateOpacity: (id: string, opacity: number) => void;
  updateWarp: (id: string, patch: Partial<Tattoo['warp']>) => void;
  updateCutout: (id: string, patch: Partial<Tattoo['cutout']>) => void;
  updateAdjust: (id: string, patch: Partial<Tattoo['adjust']>) => void;
  updatePalette: (id: string, patch: Partial<Tattoo['palette']>) => void;
  updateShading: (id: string, patch: Partial<Tattoo['shading']>) => void;
  updatePattern: (id: string, patch: Partial<Tattoo['pattern']>) => void;
  setTattooCrop: (id: string, region: TattooRegion | null) => Promise<void>;
  setHiddenRegions: (id: string, regions: BodyRegionId[]) => void;
  setRegionStrokes: (strokes: RegionStroke[]) => void;

  setFeatureFlag: (key: keyof FeatureFlags, value: boolean) => void;
  setZoom: (z: number) => void;
  setView: (zoom: number, pan: { x: number; y: number }) => void;
  resetView: () => void;
  setWheelZoomEnabled: (on: boolean) => void;
  setPanModeEnabled: (on: boolean) => void;
  dismissError: () => void;

  pushHistory: () => void;
  undo: () => void;
  redo: () => void;
}

export const useProjectStore = create<ProjectState>((set, get) => {
  /**
   * Undo/redo only snapshots serializable Tattoo state, not the pixels in
   * `imageStore` — a crop mutates those pixels in place, so restoring an
   * older/newer `crop` here can leave `imageStore` holding a differently-sized
   * bitmap than the just-restored `naturalWidth`/`naturalHeight` expect.
   * Re-derive any mismatched entries from the kept original, then nudge state
   * once more so the canvas (which redraws on `tattoos` changing) picks it up.
   */
  function resyncCroppedImages(tattoos: Tattoo[]): void {
    // Text tattoos can change pixels without changing size (e.g. just the
    // colour), so those are compared against the spec their bitmap came from
    // and re-rendered from `Tattoo.text` instead.
    const staleText = tattoos.filter((t) => t.text && !isRenderedFrom(imageStore.getOriginal(t.id), t.text));
    const stale = tattoos.filter((t) => {
      if (staleText.includes(t)) return false;
      const current = imageStore.get(t.id);
      return current && (current.width !== t.naturalWidth || current.height !== t.naturalHeight);
    });
    if (!stale.length && !staleText.length) return;
    void Promise.all([
      ...staleText.map(async (t) => {
        const rendered = await renderText(t.text!);
        imageStore.setOriginal(t.id, rendered);
        imageStore.set(t.id, await cropImage(rendered, t.crop));
        clearCutoutCache(t.id);
      }),
      ...stale.map(async (t) => {
        const original = imageStore.getOriginal(t.id);
        if (!original) return;
        imageStore.set(t.id, await cropImage(original, t.crop));
      })
    ]).then(() => set((s) => ({ tattoos: s.tattoos.slice() })));
  }

  function clearDerivedCaches(): void {
    clearAllCutoutCache();
    clearAllAdjustCache();
    clearAllPaletteCache();
    clearSkinMaskCache();
    clearBodyRegionsCache();
    clearShadingMapCache();
    clearAllPatternCache();
  }

  return {
    bodyImage: null,
    tattoos: [],
    selectedId: null,
    zoomFactor: 1,
    pan: { x: 0, y: 0 },
    wheelZoomEnabled: true,
    panModeEnabled: false,
    featureFlags: defaultFeatureFlags(),
    regionStrokes: [],
    history: [],
    historyIndex: -1,
    loadError: null,

    async setBodyImage(file) {
      try {
        const loaded = await loadImageFromFile(file);
        imageStore.clear();
        clearDerivedCaches();
        imageStore.set(BODY_IMAGE_KEY, loaded);
        imageStore.setSource(BODY_IMAGE_KEY, file);
        set({
          bodyImage: { width: loaded.width, height: loaded.height },
          tattoos: [],
          regionStrokes: [],
          selectedId: null,
          zoomFactor: 1,
          pan: { x: 0, y: 0 },
          history: [],
          historyIndex: -1,
          loadError: null
        });
        get().pushHistory();
      } catch (err) {
        set({ loadError: err instanceof Error ? err.message : 'Body photo could not be loaded.' });
      }
    },

    async openProject(file) {
      try {
        const project = await loadProject(file);
        imageStore.clear();
        clearDerivedCaches();
        imageStore.set(BODY_IMAGE_KEY, project.body);
        imageStore.setSource(BODY_IMAGE_KEY, project.bodySource);
        for (const [id, img] of project.images) {
          imageStore.set(id, img.current);
          imageStore.setOriginal(id, img.original);
          if (img.source) imageStore.setSource(id, img.source);
        }
        // Keep new ids from colliding with the restored ones.
        for (const t of project.tattoos) {
          const n = Number(t.id.replace(/^t/, ''));
          if (Number.isFinite(n) && n >= nextTattooId) nextTattooId = n + 1;
        }
        set({
          bodyImage: project.bodyImage,
          tattoos: project.tattoos,
          selectedId: project.selectedId,
          featureFlags: project.featureFlags,
          regionStrokes: project.regionStrokes,
          zoomFactor: clampZoom(project.zoomFactor),
          pan: project.pan,
          history: [],
          historyIndex: -1,
          loadError: null
        });
        for (const t of project.tattoos) detectForTattoo(t);
        // The skin mask is derived, not saved — but "Fit tattoo to the skin surface" and
        // the form map only take effect once it exists, so start it right away
        // instead of waiting for the checkbox click that normally triggers it.
        if (project.featureFlags.formMap || project.tattoos.some((t) => t.warp.enabled)) void detectSkinForBodyImage();
        applyRegionStrokes(project.regionStrokes);
        if (project.tattoos.some((t) => t.hiddenRegions.length)) void detectBodyRegions();
        get().pushHistory();
      } catch (err) {
        set({ loadError: err instanceof Error ? err.message : 'Project could not be opened.' });
      }
    },

    async addTattooFiles(files) {
      const bodyImage = get().bodyImage;
      if (!bodyImage) {
        set({ loadError: 'Please load a body photo first.' });
        return;
      }
      let lastId: string | null = null;
      const newTattoos: Tattoo[] = [];
      for (const file of files) {
        try {
          const loaded = await loadImageFromFile(file);
          const id = newTattooId();
          const name = file.name ? file.name.replace(/\.[a-z0-9]+$/i, '') : 'Tattoo';
          imageStore.set(id, loaded);
          imageStore.setOriginal(id, loaded);
          imageStore.setSource(id, file);

          const bw = bodyImage.width;
          const bh = bodyImage.height;
          const targetMax = Math.min(bw, bh) * 0.28;
          const longest = Math.max(loaded.width, loaded.height);
          const initScale = longest > 0 ? Math.min(2, targetMax / longest) : 1;

          const tattoo: Tattoo = {
            id,
            name,
            naturalWidth: loaded.width,
            naturalHeight: loaded.height,
            visible: true,
            opacity: 1,
            transform: { x: bw / 2, y: bh / 2, scale: initScale > 0 ? initScale : 1, rotation: 0, flipX: false, flipY: false },
            warp: defaultWarp(),
            cutout: defaultCutout(),
            adjust: defaultAdjust(),
            palette: defaultPalette(),
            shading: defaultShading(),
            pattern: defaultPattern(),
            crop: null,
            text: null,
            hiddenRegions: []
          };
          newTattoos.push(tattoo);
          detectForTattoo(tattoo);
          lastId = id;
        } catch (err) {
          set({ loadError: err instanceof Error ? err.message : 'Tattoo could not be loaded.' });
        }
      }
      if (newTattoos.length) {
        set((s) => ({ tattoos: [...s.tattoos, ...newTattoos], selectedId: lastId ?? s.selectedId }));
        get().pushHistory();
      }
    },

    async addTextTattoo(spec) {
      const bodyImage = get().bodyImage;
      if (!bodyImage) {
        set({ loadError: 'Please load a body photo first.' });
        return;
      }
      const rendered = await renderText(spec);
      const id = newTattooId();
      imageStore.set(id, rendered);
      imageStore.setOriginal(id, rendered);

      const bw = bodyImage.width;
      const bh = bodyImage.height;
      const targetMax = Math.min(bw, bh) * 0.4;
      const initScale = Math.min(2, targetMax / Math.max(1, rendered.width, rendered.height));
      const firstLine = spec.text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? 'Text';

      const tattoo: Tattoo = {
        id,
        name: 'Text: ' + (firstLine.length > 24 ? firstLine.slice(0, 23) + '…' : firstLine),
        naturalWidth: rendered.width,
        naturalHeight: rendered.height,
        visible: true,
        opacity: 1,
        transform: { x: bw / 2, y: bh / 2, scale: initScale > 0 ? initScale : 1, rotation: 0, flipX: false, flipY: false },
        warp: defaultWarp(),
        cutout: defaultCutout(),
        adjust: defaultAdjust(),
        palette: defaultPalette(),
        shading: defaultShading(),
        pattern: defaultPattern(),
        crop: null,
        text: { ...spec },
        hiddenRegions: []
      };
      detectForTattoo(tattoo);
      set((s) => ({ tattoos: [...s.tattoos, tattoo], selectedId: id }));
      get().pushHistory();
    },

    async updateTextTattoo(id, spec) {
      const before = get().tattoos.find((t) => t.id === id);
      if (!before) return;
      const rendered = await renderText(spec);
      imageStore.set(id, rendered);
      imageStore.setOriginal(id, rendered);
      clearCutoutCache(id);
      // Keep the rendered glyphs the same size on the body: a longer text grows
      // the bitmap, it should not shrink the lettering.
      set((s) => ({
        tattoos: s.tattoos.map((t) =>
          t.id === id
            ? {
                ...t,
                text: { ...spec },
                naturalWidth: rendered.width,
                naturalHeight: rendered.height,
                crop: null,
                cutout: { ...t.cutout, strokes: [] }
              }
            : t
        )
      }));
      const updated = get().tattoos.find((t) => t.id === id);
      if (updated) detectForTattoo(updated);
      get().pushHistory();
    },

    selectTattoo(id) {
      set({ selectedId: id });
    },

    deleteTattoo(id) {
      // Deliberately NOT removing `id` from imageStore/cutoutRuntime here:
      // a past history snapshot can still reference this tattoo, and undo needs its
      // bitmap to still be there to restore it. imageStore is only ever cleared
      // wholesale in setBodyImage, together with the history — same as the original
      // single-file prototype, which never pruned `imgStore` on a per-tattoo delete.
      set((s) => {
        const idx = s.tattoos.findIndex((t) => t.id === id);
        if (idx === -1) return s;
        const tattoos = s.tattoos.filter((t) => t.id !== id);
        const selectedId = s.selectedId === id ? (tattoos.length ? tattoos[tattoos.length - 1].id : null) : s.selectedId;
        return { tattoos, selectedId };
      });
      get().pushHistory();
    },

    duplicateTattoo(id) {
      const src = get().tattoos.find((t) => t.id === id);
      if (!src) return;
      const entry = imageStore.get(id);
      if (!entry) return;
      const newId = newTattooId();
      imageStore.set(newId, entry);
      const original = imageStore.getOriginal(id);
      if (original) imageStore.setOriginal(newId, original);
      const source = imageStore.getSource(id);
      if (source) imageStore.setSource(newId, source);
      const copy = cloneTattoo({
        ...src,
        id: newId,
        name: src.name + ' copy',
        transform: { ...src.transform, x: src.transform.x + 24, y: src.transform.y + 24 }
      });
      set((s) => ({ tattoos: [...s.tattoos, copy], selectedId: newId }));
      get().pushHistory();
    },

    toggleVisibility(id) {
      set((s) => ({ tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t)) }));
      get().pushHistory();
    },

    renameTattoo(id, name) {
      const trimmed = name.trim();
      if (!trimmed) return;
      set((s) => ({ tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, name: trimmed } : t)) }));
      get().pushHistory();
    },

    moveLayer(id, direction) {
      set((s) => {
        const idx = s.tattoos.findIndex((t) => t.id === id);
        const swapWith = idx + direction;
        if (idx === -1 || swapWith < 0 || swapWith >= s.tattoos.length) return s;
        const tattoos = s.tattoos.slice();
        [tattoos[idx], tattoos[swapWith]] = [tattoos[swapWith], tattoos[idx]];
        return { tattoos };
      });
      get().pushHistory();
    },

    updateTransform(id, patch) {
      set((s) => ({
        tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, transform: { ...t.transform, ...patch } } : t))
      }));
    },

    updateOpacity(id, opacity) {
      set((s) => ({ tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, opacity } : t)) }));
    },

    updateWarp(id, patch) {
      set((s) => ({ tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, warp: { ...t.warp, ...patch } } : t)) }));
    },

    updateCutout(id, patch) {
      set((s) => ({
        tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, cutout: { ...t.cutout, ...patch } } : t))
      }));
    },

    updateAdjust(id, patch) {
      set((s) => ({
        tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, adjust: { ...t.adjust, ...patch } } : t))
      }));
    },

    updatePalette(id, patch) {
      set((s) => ({
        tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, palette: { ...t.palette, ...patch } } : t))
      }));
    },

    updateShading(id, patch) {
      set((s) => ({
        tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, shading: { ...t.shading, ...patch } } : t))
      }));
    },

    updatePattern(id, patch) {
      set((s) => ({
        tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, pattern: { ...t.pattern, ...patch } } : t))
      }));
    },

    async setTattooCrop(id, region) {
      const original = imageStore.getOriginal(id);
      if (!original) return;
      const cropped = await cropImage(original, region);
      imageStore.set(id, cropped);
      // Pixel content changed, so any existing background-removal result and its
      // coordinate-dependent inputs (search region, painted strokes) are stale.
      clearCutoutCache(id);
      set((s) => ({
        tattoos: s.tattoos.map((t) =>
          t.id === id
            ? {
                ...t,
                crop: region,
                naturalWidth: cropped.width,
                naturalHeight: cropped.height,
                cutout: { ...t.cutout, strokes: [] }
              }
            : t
        )
      }));
      const cropped2 = get().tattoos.find((t) => t.id === id);
      if (cropped2) detectForTattoo(cropped2);
      get().pushHistory();
    },

    setHiddenRegions(id, regions) {
      set((s) => ({ tattoos: s.tattoos.map((t) => (t.id === id ? { ...t, hiddenRegions: [...regions] } : t)) }));
      get().pushHistory();
    },

    setRegionStrokes(strokes) {
      applyRegionStrokes(strokes);
      set({ regionStrokes: strokes });
    },

    setFeatureFlag(key, value) {
      set((s) => ({ featureFlags: { ...s.featureFlags, [key]: value } }));
    },

    setZoom(z) {
      // Zooms around the viewport centre, so an existing pan scales along.
      set((s) => {
        const zoomFactor = clampZoom(z);
        const k = zoomFactor / s.zoomFactor;
        return { zoomFactor, pan: { x: s.pan.x * k, y: s.pan.y * k } };
      });
    },

    setView(zoom, pan) {
      set({ zoomFactor: clampZoom(zoom), pan });
    },

    resetView() {
      set({ zoomFactor: 1, pan: { x: 0, y: 0 } });
    },

    setWheelZoomEnabled(on) {
      set({ wheelZoomEnabled: on });
    },

    setPanModeEnabled(on) {
      set({ panModeEnabled: on });
    },

    dismissError() {
      set({ loadError: null });
    },

    pushHistory() {
      set((s) => {
        const trimmed = s.history.slice(0, s.historyIndex + 1);
        trimmed.push(snapshotOf(s));
        while (trimmed.length > MAX_HISTORY) trimmed.shift();
        return { history: trimmed, historyIndex: trimmed.length - 1 };
      });
    },

    undo() {
      const s = get();
      if (s.historyIndex <= 0) return;
      const idx = s.historyIndex - 1;
      const snap = s.history[idx];
      const tattoos = snap.tattoos.filter((t) => imageStore.get(t.id)).map(cloneTattoo);
      set({ tattoos, selectedId: snap.selectedId, historyIndex: idx });
      resyncCroppedImages(tattoos);
    },

    redo() {
      const s = get();
      if (s.historyIndex >= s.history.length - 1) return;
      const idx = s.historyIndex + 1;
      const snap = s.history[idx];
      const tattoos = snap.tattoos.filter((t) => imageStore.get(t.id)).map(cloneTattoo);
      set({ tattoos, selectedId: snap.selectedId, historyIndex: idx });
      resyncCroppedImages(tattoos);
    }
  };
});

export function canUndo(state: ProjectState): boolean {
  return state.historyIndex > 0;
}

export function canRedo(state: ProjectState): boolean {
  return state.historyIndex < state.history.length - 1;
}
