import { BODY_IMAGE_KEY, imageStore } from '@/core/imageStore';
import { tattooExtent, type BodyImageMeta, type FeatureFlags, type Tattoo } from '@/types/project';
import { applyPattern } from '@/features/pattern/patternRender';
import { cutoutStageImage, usesInkBlend } from '@/features/cutout/cutoutRuntime';
import { applyPaletteFilter } from '@/features/palette/paletteRuntime';
import { applyColorAdjust } from '@/features/adjust/colorAdjust';
import { drawWarpedTattoo } from '@/features/surface-warp/meshRenderer';
import { LimbWarpModel } from '@/features/surface-warp/LimbWarpModel';
import { buildLimbProfile, type LimbProfile } from '@/features/surface-warp/limbProfile';
import { getSkinMask, getSkinMaskStatus } from '@/features/skin-detection/skinMaskRuntime';
import { getFormOverlay, getShadingMap } from '@/features/skin-shading/shadingMap';
import { applySkinShading } from '@/features/skin-shading/applySkinShading';
import { getHighlightedRegion, getRegionOverlay, getVisibleSkinMask } from '@/features/body-regions/bodyRegionsRuntime';
import type { EditorFrameParams, EditorFrameResult, Renderer } from './Renderer';

const GOLD = '#C6982E';
const INK_0 = '#151318';

export class Canvas2DRenderer implements Renderer {
  renderEditorFrame(params: EditorFrameParams): EditorFrameResult {
    const { ctx, dpr, viewportW, viewportH, bodyImage, tattoos, selectedId, featureFlags, zoomFactor, pan } = params;
    const canvas = ctx.canvas;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const fitScale = Math.min(viewportW / bodyImage.width, viewportH / bodyImage.height) * 0.94;
    const editorScale = fitScale * zoomFactor;
    const offsetX = (viewportW - bodyImage.width * editorScale) / 2 + pan.x;
    const offsetY = (viewportH - bodyImage.height * editorScale) / 2 + pan.y;

    const bodyEntry = imageStore.get(BODY_IMAGE_KEY);
    if (!bodyEntry) return { editorScale, offsetX, offsetY };

    ctx.setTransform(editorScale * dpr, 0, 0, editorScale * dpr, offsetX * dpr, offsetY * dpr);
    ctx.drawImage(bodyEntry.img, 0, 0, bodyImage.width, bodyImage.height);

    if (featureFlags.formMap) drawFormOverlay(ctx, bodyImage);

    for (const t of tattoos) drawTattoo(ctx, t, featureFlags, editorScale * dpr);

    drawRegionHighlight(ctx, bodyImage);

    const selected = tattoos.find((t) => t.id === selectedId);
    if (selected && selected.visible) drawSelectionOverlay(ctx, selected, editorScale);

    return { editorScale, offsetX, offsetY };
  }

  renderExportFrame(
    ctx: CanvasRenderingContext2D,
    bodyImage: BodyImageMeta,
    tattoos: Tattoo[],
    featureFlags: FeatureFlags
  ): void {
    const bodyEntry = imageStore.get(BODY_IMAGE_KEY);
    if (!bodyEntry) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, bodyImage.width, bodyImage.height);
    ctx.drawImage(bodyEntry.img, 0, 0, bodyImage.width, bodyImage.height);
    for (const t of tattoos) drawTattoo(ctx, t, featureFlags);
  }
}

/** Upper bound for the scratch canvas side, so zooming in on a large tattoo stays cheap enough to drag. */
const MAX_SCRATCH_PX = 1600;

/**
 * `pixelsPerBodyPixel` is how many output pixels one body-photo pixel covers
 * (editor: zoom × devicePixelRatio; export: 1). The skin-clip/shading scratch
 * canvas is rendered at that density, so a small tattoo stays sharp when
 * zoomed in instead of being blown up from a handful of photo pixels.
 */
export function drawTattoo(ctx: CanvasRenderingContext2D, t: Tattoo, featureFlags: FeatureFlags, pixelsPerBodyPixel = 1): void {
  if (!t.visible) return;
  const warpActive = featureFlags.warp && t.warp.enabled && getSkinMaskStatus() === 'ready';
  // Switched-off body regions: the tattoo is clipped to the remaining skin,
  // with or without warp, and the warp is fitted to that remaining part only
  // (e.g. just the arm, not the torso it lies against).
  const regionMask = t.hiddenRegions.length ? getVisibleSkinMask(t.hiddenRegions) : null;
  const mask = warpActive ? (regionMask ?? getSkinMask()) : null;
  const ext = tattooExtent(t);
  const profile = mask ? buildLimbProfile(mask, t.transform, ext.w, ext.h, t.warp.axis) : null;
  const clipCanvas = regionMask?.canvas ?? mask?.canvas ?? null;
  // Black ink is multiplied onto the skin: pigment only takes light away, so
  // bare paper becomes bare skin and the body's own light, shadow and
  // texture already come through the photo. Adding the skin-shading pass on
  // top would count that light twice — and its sheen would lift the ink
  // towards white, the very haze this mode exists to avoid.
  const inkBlend = usesInkBlend(t, featureFlags);
  const shadingMap = t.shading.enabled && !inkBlend ? getShadingMap() : null;

  if (!clipCanvas && !shadingMap) {
    ctx.save();
    if (inkBlend) ctx.globalCompositeOperation = 'multiply';
    renderTattooPixels(ctx, t, featureFlags, profile, 0, 0);
    ctx.restore();
    return;
  }

  // Clipping to the skin and taking on the body's light both work in
  // body-photo pixels, so the tattoo is composited on a small scratch canvas
  // sized to its own footprint (not the full body photo) — cheap enough to
  // run during an active drag. Clipping keeps a tattoo fitted to the body
  // *on* the skin instead of spilling onto whatever is behind it.
  const halfSpan = (Math.hypot(ext.w, ext.h) / 2) * t.transform.scale + 4;
  const originX = Math.floor(t.transform.x - halfSpan);
  const originY = Math.floor(t.transform.y - halfSpan);
  const size = Math.max(1, Math.ceil(halfSpan * 2));

  // No point going finer than the tattoo's own source pixels, nor past the size cap.
  const res = Math.max(1, Math.min(pixelsPerBodyPixel, 1 / Math.max(t.transform.scale, 1e-3), MAX_SCRATCH_PX / size));
  const px = Math.max(1, Math.ceil(size * res));

  const scratch = getClipScratch(px, px);
  const sctx = scratch.getContext('2d', { willReadFrequently: true })!;
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.clearRect(0, 0, px, px);
  sctx.setTransform(res, 0, 0, res, 0, 0);
  renderTattooPixels(sctx, t, featureFlags, profile, originX, originY);

  if (shadingMap) applySkinShading(sctx, px, px, originX, originY, t.shading, shadingMap, res);

  if (clipCanvas) {
    sctx.globalCompositeOperation = 'destination-in';
    sctx.drawImage(clipCanvas, originX, originY, size, size, 0, 0, size, size);
    sctx.globalCompositeOperation = 'source-over';
  }
  sctx.setTransform(1, 0, 0, 1, 0, 0);

  ctx.save();
  if (inkBlend) ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(scratch, originX, originY, size, size);
  ctx.restore();
}

/** Editor-only: tints the body region hovered in the inspector's "Visible on" list. */
function drawRegionHighlight(ctx: CanvasRenderingContext2D, bodyImage: BodyImageMeta): void {
  const region = getHighlightedRegion();
  const overlay = region ? getRegionOverlay(region) : null;
  if (!overlay) return;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(overlay, 0, 0, bodyImage.width, bodyImage.height);
  ctx.restore();
}

/** Editor-only planning aid: blue = the body is recessed here (shadow), yellow = it bulges (light). */
function drawFormOverlay(ctx: CanvasRenderingContext2D, bodyImage: BodyImageMeta): void {
  const mask = getSkinMaskStatus() === 'ready' ? getSkinMask() : null;
  const overlay = getFormOverlay(mask?.canvas ?? null);
  if (!overlay) return;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(overlay, 0, 0, bodyImage.width, bodyImage.height);
  ctx.restore();
}

/** Draws a tattoo at (originX, originY)-relative coordinates, so the same logic can target either the main canvas (origin 0,0) or the clip scratch canvas above. */
function renderTattooPixels(
  ctx: CanvasRenderingContext2D,
  t: Tattoo,
  featureFlags: FeatureFlags,
  profile: LimbProfile | null,
  originX: number,
  originY: number
): void {
  const cutoutSource = cutoutStageImage(t, featureFlags);
  if (!cutoutSource) return;
  const filtered = applyPaletteFilter(t.id, cutoutSource, t.naturalWidth, t.naturalHeight, t.palette);
  const adjusted = applyColorAdjust(t.id, filtered, t.naturalWidth, t.naturalHeight, t.adjust);
  const source = applyPattern(t, adjusted);
  const { w, h } = tattooExtent(t);

  ctx.save();
  ctx.globalAlpha = t.opacity;
  ctx.translate(t.transform.x - originX, t.transform.y - originY);
  ctx.rotate(t.transform.rotation);
  ctx.scale(t.transform.scale, t.transform.scale);
  ctx.scale(t.transform.flipX ? -1 : 1, t.transform.flipY ? -1 : 1);

  if (profile) {
    const model = new LimbWarpModel({ enabled: true, profile, transform: t.transform, strength: t.warp.strength });
    // Finer mesh for a long repeated band, so the wrap stays smooth across it.
    const cols = Math.min(96, Math.max(24, Math.round((24 * w) / Math.max(1, h))));
    const rows = Math.min(96, Math.max(24, Math.round((24 * h) / Math.max(1, w))));
    drawWarpedTattoo(ctx, source, model, w, h, cols, rows);
  } else {
    ctx.drawImage(source, -w / 2, -h / 2, w, h);
  }
  ctx.restore();
}

let clipScratch: HTMLCanvasElement | null = null;
function getClipScratch(w: number, h: number): HTMLCanvasElement {
  if (!clipScratch) clipScratch = document.createElement('canvas');
  if (clipScratch.width !== w || clipScratch.height !== h) {
    clipScratch.width = w;
    clipScratch.height = h;
  }
  return clipScratch;
}

export function drawSelectionOverlay(ctx: CanvasRenderingContext2D, t: Tattoo, editorScale: number): void {
  const ext = tattooExtent(t);
  const hw = (ext.w / 2) * t.transform.scale;
  const hh = (ext.h / 2) * t.transform.scale;
  const handleR = 6.5 / editorScale;
  const rotHandleDist = hh + 34 / editorScale;

  ctx.save();
  ctx.translate(t.transform.x, t.transform.y);
  ctx.rotate(t.transform.rotation);

  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 1.5 / editorScale;
  ctx.setLineDash([5 / editorScale, 4 / editorScale]);
  ctx.strokeRect(-hw, -hh, hw * 2, hh * 2);
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.moveTo(0, -hh);
  ctx.lineTo(0, -rotHandleDist);
  ctx.stroke();

  ctx.beginPath();
  ctx.fillStyle = INK_0;
  ctx.arc(0, -rotHandleDist, handleR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = GOLD;
  ctx.stroke();

  ctx.beginPath();
  ctx.fillStyle = GOLD;
  ctx.rect(hw - handleR * 0.9, hh - handleR * 0.9, handleR * 1.8, handleR * 1.8);
  ctx.fill();
  ctx.strokeStyle = INK_0;
  ctx.lineWidth = 1 / editorScale;
  ctx.stroke();

  ctx.restore();
}
