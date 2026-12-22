import type { BodyImageMeta, FeatureFlags, Tattoo } from '@/types/project';

export interface EditorFrameParams {
  ctx: CanvasRenderingContext2D;
  dpr: number;
  viewportW: number;
  viewportH: number;
  bodyImage: BodyImageMeta;
  tattoos: Tattoo[];
  selectedId: string | null;
  featureFlags: FeatureFlags;
  zoomFactor: number;
  pan: { x: number; y: number };
}

export interface EditorFrameResult {
  editorScale: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Architecture-plan Section 4.2: separate Editor and Export rendering modes
 * behind one Renderer abstraction, so screen resolution never limits export
 * quality and a future WebGL/WebGPU renderer can be swapped in for Phase 6.
 */
export interface Renderer {
  renderEditorFrame(params: EditorFrameParams): EditorFrameResult;
  renderExportFrame(
    ctx: CanvasRenderingContext2D,
    bodyImage: BodyImageMeta,
    tattoos: Tattoo[],
    featureFlags: FeatureFlags
  ): void;
}
