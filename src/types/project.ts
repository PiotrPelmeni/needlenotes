export interface Transform {
  x: number;
  y: number;
  scale: number;
  /** Radians */
  rotation: number;
  /** Mirrored left↔right (in the tattoo's own frame, before rotation) */
  flipX: boolean;
  /** Mirrored top↔bottom (in the tattoo's own frame, before rotation) */
  flipY: boolean;
}

/** 'auto' detects the limb's direction (any angle) from the skin silhouette; the other two force it. */
export type WarpAxis = 'auto' | 'vertical' | 'horizontal';

export interface WarpState {
  enabled: boolean;
  axis: WarpAxis;
  /** 0..100 — how far to go towards the full cylinder projection (LimbWarpModel) */
  strength: number;
}

export type StrokeKind = 'ink' | 'skin';

export interface StrokePoint {
  x: number;
  y: number;
}

/**
 * One brush stroke the user painted onto the tattoo photo to say "this is
 * the tattoo" (`ink`) or "this is not" (`skin`), in the tattoo's own natural
 * (post-crop) pixel coordinates. A single click is a stroke with one point.
 */
export interface MarkStroke {
  kind: StrokeKind;
  /** Brush radius in natural pixels */
  radius: number;
  points: StrokePoint[];
}

/** A user-marked crop, in the tattoo's own natural (unscaled) pixel coordinates. */
export interface TattooRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Which of the three source-image cases this tattoo is. Each maps to exactly
 * one algorithm — no fallback chain, so the result is always attributable.
 */
export type CutoutMode = 'skin-photo' | 'flat-background' | 'alpha';

/**
 * How the cut-out motif is turned into ink.
 *  - `black`: only black pigment — every tone becomes black ink at some
 *    density and is laid onto the skin by multiplying, so paper white can
 *    never end up on the body (shaded / pencil / greywash designs).
 *  - `color`: keep the source colours (coloured designs).
 *  - `auto`: `black` for a greyscale design on a flat background, else `color`.
 */
export type InkMode = 'auto' | 'black' | 'color';

export interface CutoutState {
  /**
   * The user's intent only. `'auto'` means "use whatever was detected"; the
   * detection result itself deliberately lives outside the undo history (in
   * `cutoutRuntime`), because undo must not revert a detection.
   */
  mode: CutoutMode | 'auto';
  /** 0..100 — meaning depends on the mode (ink contrast vs. background threshold) */
  sensitivity: number;
  /** 0..12 — edge softening radius */
  edge: number;
  /**
   * User-painted hints ("das ist das Tattoo" / "das ist Haut") in the
   * tattoo's natural pixel coords. In `skin-photo` mode these select which
   * blobs survive; without any `ink` stroke that mode leaves the image alone.
   */
  strokes: MarkStroke[];
  /** Divide the source skin/paper colour back out of semi-transparent pixels. */
  unmix: boolean;
  ink: InkMode;
  /** 0..100 — with black ink: how much of the lightest shading turns into bare skin. */
  whitePoint: number;
}

/**
 * Per-tattoo colour/tone correction, applied after the cutout (so it only
 * touches the ink that survives) and before warp/compositing. All values are
 * neutral at their defaults — see `defaultAdjust()`.
 */
export interface ColorAdjust {
  /** -100..100 */
  brightness: number;
  /** -100..100 */
  contrast: number;
  /** 0..255 — input level mapped to pure black (levels) */
  blackPoint: number;
  /** 0..255 — input level mapped to pure white */
  whitePoint: number;
  /** 0..100 — lifts the output black towards grey, like healed/aged ink */
  fade: number;
  /** -100..100 — -100 = greyscale */
  saturation: number;
  /** -180..180 degrees */
  hue: number;
  /** -100..100 — negative = cooler (blue), positive = warmer (yellow/red) */
  temperature: number;
}

/**
 * Takes the body photo's own light and skin texture into the tattoo: ink in a
 * groove (e.g. between abs) darkens with the skin around it, ink on a bulge
 * catches the skin's sheen. Applied after warping, in body-photo space.
 */
export interface SkinShading {
  enabled: boolean;
  /** 0..100 — how much of the body's light/shadow falls onto the ink */
  strength: number;
  /** 0..100 — how much fine skin texture (pores, wrinkles) shows through */
  texture: number;
}

export type RGB = [number, number, number];

/**
 * Colour-cluster filter on top of the cutout: the remaining ink is grouped
 * into `count` colours and any group can be hidden (made transparent) — e.g.
 * the white highlights a flat-background cutout keeps inside the motif.
 */
export interface PaletteFilter {
  /** 2..12 — number of colour clusters */
  count: number;
  /**
   * Colours of the hidden clusters. Stored as colours rather than cluster
   * indices so they survive a changed `count` or a recomputed cutout: each
   * one hides whichever current cluster is nearest to it.
   */
  hidden: RGB[];
}

export type TextAlign = 'left' | 'center' | 'right';

/**
 * Source of a generated text tattoo. The bitmap in `imageStore` is always
 * re-rendered from this, so it is the only thing undo needs to remember.
 */
export interface TextSpec {
  /** May contain line breaks */
  text: string;
  /** Font id, one of `TEXT_FONTS` */
  font: string;
  /** #rrggbb */
  color: string;
  align: TextAlign;
  /** Multiple of the font size, e.g. 1.15 */
  lineHeight: number;
  /** Extra space between letters, in % of the font size (-10..50) */
  letterSpacing: number;
}

/**
 * Repeats the (cut out, filtered, colour-corrected) motif as a grid inside
 * the same layer, so the whole pattern moves, scales, rotates and warps as
 * one. Gaps are in % of the motif's own width/height (negative = overlap),
 * so they stay proportional when the layer is scaled.
 */
export interface PatternState {
  enabled: boolean;
  /** 1..30 — copies side by side (X) */
  countX: number;
  /** 1..30 — copies stacked (Y) */
  countY: number;
  /** -90..300 — gap between columns, % of the motif width */
  gapX: number;
  /** -90..300 — gap between rows, % of the motif height */
  gapY: number;
  /** Every second column gap uses `gapXAlt` instead of `gapX` (A, B, A, B …) */
  alternateX: boolean;
  gapXAlt: number;
  /** Every second row gap uses `gapYAlt` instead of `gapY` */
  alternateY: boolean;
  gapYAlt: number;
}

export interface Tattoo {
  id: string;
  name: string;
  /** Size of the currently-active image (post-crop, if any) — what everything else (transform, warp, export) treats as "the tattoo". */
  naturalWidth: number;
  naturalHeight: number;
  visible: boolean;
  /** 0..1 */
  opacity: number;
  transform: Transform;
  warp: WarpState;
  cutout: CutoutState;
  adjust: ColorAdjust;
  palette: PaletteFilter;
  shading: SkinShading;
  pattern: PatternState;
  /**
   * A user-chosen crop, in the *originally uploaded* photo's natural pixel
   * coordinates — lets any photo format/aspect ratio be restricted down to
   * just the tattoo. `null` means the full uploaded photo is used
   * (`naturalWidth`/`naturalHeight` then match the original upload).
   */
  crop: TattooRegion | null;
  /** Set for tattoos made with the text generator; `null` for uploaded images. */
  text: TextSpec | null;
  /**
   * Body regions (see `features/body-regions`) this tattoo is hidden on — e.g.
   * a flower that spills from the arm onto the torso shows only on the arm
   * once `torso` is listed here. Empty = visible wherever it lies.
   */
  hiddenRegions: BodyRegionId[];
}

/** Body regions the pose-based segmentation can tell apart. Left/right are as seen in the photo. */
export type BodyRegionId =
  | 'head'
  | 'torso'
  | 'upperArmL'
  | 'forearmL'
  | 'handL'
  | 'upperArmR'
  | 'forearmR'
  | 'handR'
  | 'thighL'
  | 'shinL'
  | 'thighR'
  | 'shinR'
  | 'other';

/** A correction painted over the body photo: every skin pixel under it belongs to `region`. Body-photo pixel coords. */
export interface RegionStroke {
  region: BodyRegionId;
  radius: number;
  points: StrokePoint[];
}

export interface BodyImageMeta {
  width: number;
  height: number;
}

export interface FeatureFlags {
  /** Master toggle for the whole cutout section */
  cutout: boolean;
  /** Master toggle for the "Bend" section (LimbWarpModel, fitted to the detected skin silhouette) */
  warp: boolean;
  /** Editor-only overlay of the body's recesses/bulges — never exported */
  formMap: boolean;
}

export function defaultWarp(): WarpState {
  return { enabled: false, axis: 'auto', strength: 60 };
}

export function defaultCutout(): CutoutState {
  // edge 0 by default: the density ramp already yields soft edges, and an
  // extra box blur smears alpha from the ink onto the neighbouring skin —
  // on thin linework that halo is most of the stroke and reads as a pale haze.
  return { mode: 'auto', sensitivity: 50, edge: 0, strokes: [], unmix: true, ink: 'auto', whitePoint: 10 };
}

export function defaultShading(): SkinShading {
  return { enabled: true, strength: 70, texture: 40 };
}

export function defaultPattern(): PatternState {
  return { enabled: false, countX: 3, countY: 1, gapX: 10, gapY: 10, alternateX: false, gapXAlt: 40, alternateY: false, gapYAlt: 40 };
}

/** Cumulative offsets (in motif-sized units of `size`) of `count` copies with alternating gaps. */
export function patternOffsets(count: number, size: number, gap: number, gapAlt: number, alternate: boolean): number[] {
  const out: number[] = [];
  let pos = 0;
  for (let i = 0; i < count; i++) {
    out.push(pos);
    const g = alternate && i % 2 === 1 ? gapAlt : gap;
    pos += size + (size * g) / 100;
  }
  return out;
}

/**
 * Size of what the layer actually shows, in the tattoo's natural pixels: the
 * motif alone, or the bounding box of the whole repeated grid. Everything that
 * treats the layer as a box (selection, hit-testing, warp, clipping) uses this.
 */
export function tattooExtent(t: Pick<Tattoo, 'naturalWidth' | 'naturalHeight' | 'pattern'>): { w: number; h: number } {
  const p = t.pattern;
  if (!p?.enabled || (p.countX <= 1 && p.countY <= 1)) return { w: t.naturalWidth, h: t.naturalHeight };
  const span = (count: number, size: number, gap: number, gapAlt: number, alt: boolean) => {
    const offs = patternOffsets(count, size, gap, gapAlt, alt);
    let min = 0;
    let max = size;
    for (const o of offs) {
      min = Math.min(min, o);
      max = Math.max(max, o + size);
    }
    return { min, max };
  };
  const sx = span(p.countX, t.naturalWidth, p.gapX, p.gapXAlt, p.alternateX);
  const sy = span(p.countY, t.naturalHeight, p.gapY, p.gapYAlt, p.alternateY);
  return { w: Math.max(1, sx.max - sx.min), h: Math.max(1, sy.max - sy.min) };
}

export function defaultPalette(): PaletteFilter {
  return { count: 6, hidden: [] };
}

export function defaultAdjust(): ColorAdjust {
  return { brightness: 0, contrast: 0, blackPoint: 0, whitePoint: 255, fade: 0, saturation: 0, hue: 0, temperature: 0 };
}

export function isNeutralAdjust(a: ColorAdjust): boolean {
  const d = defaultAdjust();
  return (Object.keys(d) as (keyof ColorAdjust)[]).every((k) => a[k] === d[k]);
}

export function defaultTextSpec(): TextSpec {
  return { text: '', font: 'UnifrakturMaguntia', color: '#141414', align: 'center', lineHeight: 1.15, letterSpacing: 0 };
}

export function defaultFeatureFlags(): FeatureFlags {
  return { cutout: true, warp: true, formMap: false };
}
