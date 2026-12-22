import { BODY_IMAGE_KEY, imageStore } from '@/core/imageStore';
import { tattooExtent, type BodyRegionId, type RegionStroke, type Tattoo } from '@/types/project';
import {
  detectSkinForBodyImage,
  getSkinMask,
  getSkinMaskError,
  getSkinMaskStatus,
  type SkinMask
} from '@/features/skin-detection/skinMaskRuntime';
import { getPoseLandmarker, LM } from './poseLandmarker';

/**
 * Splits the detected skin into body regions (arm, torso, leg …), so a
 * tattoo that spills from one onto another can be switched off on either.
 *
 * The skin segmenter only knows "skin", so the pose landmarker's skeleton
 * decides which part each skin pixel belongs to: every bone is a capsule
 * (segment + radius scaled to the shoulder width) and a pixel goes to the
 * capsule it sits inside. Limbs win over the torso where they overlap — in a
 * photo an arm lying against the body is in front of it. Painted
 * corrections (RegionStroke) are applied on top.
 *
 * Everything runs on a small working copy; the per-tattoo clip masks are
 * scaled back up and intersected with the full-resolution skin mask.
 */

export type BodyRegionsStatus = 'idle' | 'computing' | 'ready' | 'failed';

export const REGION_ORDER: BodyRegionId[] = [
  'torso',
  'head',
  'upperArmL',
  'forearmL',
  'handL',
  'upperArmR',
  'forearmR',
  'handR',
  'thighL',
  'shinL',
  'thighR',
  'shinR',
  'other'
];

export const REGION_INFO: Record<BodyRegionId, { label: string; color: [number, number, number] }> = {
  torso: { label: 'Torso', color: [198, 152, 46] },
  head: { label: 'Head & neck', color: [170, 120, 220] },
  upperArmL: { label: 'Upper arm left', color: [90, 170, 255] },
  forearmL: { label: 'Forearm left', color: [60, 210, 200] },
  handL: { label: 'Hand left', color: [120, 220, 120] },
  upperArmR: { label: 'Upper arm right', color: [240, 110, 100] },
  forearmR: { label: 'Forearm right', color: [250, 160, 70] },
  handR: { label: 'Hand right', color: [240, 220, 90] },
  thighL: { label: 'Thigh left', color: [110, 130, 255] },
  shinL: { label: 'Lower leg left', color: [80, 200, 255] },
  thighR: { label: 'Thigh right', color: [255, 110, 170] },
  shinR: { label: 'Lower leg right', color: [255, 150, 120] },
  other: { label: 'Other skin', color: [160, 160, 160] }
};

const WORKING_SIZE = 640;
const MIN_VISIBILITY = 0.45;
/** Regions with fewer working pixels than this are noise, not a body part. */
const MIN_REGION_PX = 40;

interface Labels {
  /** 0 = no skin, otherwise REGION_ORDER index + 1. Working resolution. */
  data: Uint8Array;
  width: number;
  height: number;
}

let status: BodyRegionsStatus = 'idle';
let errorMessage: string | null = null;
let inFlight: Promise<void> | null = null;
let version = 0;
let poseFound = false;
/** Labels straight from the skeleton, before the user's corrections. */
let baseLabels: Labels | null = null;
/** baseLabels + strokes — what everything renders from. */
let labels: Labels | null = null;
let strokes: RegionStroke[] = [];
let highlighted: BodyRegionId | null = null;

const visibleMaskCache = new Map<string, SkinMask>();
const overlayCache = new Map<string, HTMLCanvasElement>();

type Listener = () => void;
const listeners = new Set<Listener>();
export function onBodyRegionsUpdate(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify(): void {
  for (const fn of listeners) fn();
}

export function getBodyRegionsStatus(): BodyRegionsStatus {
  return status;
}
export function getBodyRegionsError(): string | null {
  return errorMessage;
}
export function getBodyRegionsVersion(): number {
  return version;
}
/** False when no person/skeleton was found — then all skin is one region ("Other skin"). */
export function wasPoseFound(): boolean {
  return poseFound;
}

export function clearBodyRegionsCache(): void {
  status = 'idle';
  errorMessage = null;
  inFlight = null;
  poseFound = false;
  baseLabels = null;
  labels = null;
  strokes = [];
  highlighted = null;
  visibleMaskCache.clear();
  overlayCache.clear();
  version++;
  notify();
}

/** Editor hover aid: tints one region on the canvas. */
export function setHighlightedRegion(region: BodyRegionId | null): void {
  if (highlighted === region) return;
  highlighted = region;
  notify();
}
export function getHighlightedRegion(): BodyRegionId | null {
  return highlighted;
}

/** The painted corrections (project state) — re-applied whenever they change. */
export function setRegionStrokes(next: RegionStroke[]): void {
  strokes = next;
  if (!baseLabels) return;
  rebuildLabels();
  notify();
}

function rebuildLabels(): void {
  if (!baseLabels) return;
  const entry = imageStore.get(BODY_IMAGE_KEY);
  const ratio = entry ? baseLabels.width / entry.width : 1;
  labels = applyStrokes(baseLabels, strokes, ratio);
  visibleMaskCache.clear();
  overlayCache.clear();
  version++;
}

export async function detectBodyRegions(): Promise<void> {
  if (inFlight) return inFlight;
  if (status === 'ready') return;
  const entry = imageStore.get(BODY_IMAGE_KEY);
  if (!entry) return;

  status = 'computing';
  errorMessage = null;
  notify();

  inFlight = (async () => {
    try {
      if (getSkinMaskStatus() !== 'ready') await detectSkinForBodyImage();
      const skin = getSkinMask();
      if (!skin) throw new Error(getSkinMaskError() || 'Skin detection failed.');

      const ratio = Math.min(1, WORKING_SIZE / Math.max(entry.width, entry.height));
      const ww = Math.max(1, Math.round(entry.width * ratio));
      const wh = Math.max(1, Math.round(entry.height * ratio));
      const skinSmall = downscaleSkin(skin, ww, wh);

      let landmarks: Landmark[] | null = null;
      try {
        landmarks = await detectPose(entry.img, entry.width, entry.height);
      } catch (err) {
        throw new Error(
          'Pose model could not be loaded. ' + (err instanceof Error ? err.message : '')
        );
      }

      poseFound = !!landmarks;
      baseLabels = landmarks ? labelFromSkeleton(skinSmall, ww, wh, landmarks) : allOther(skinSmall, ww, wh);
      rebuildLabels();
      status = 'ready';
    } catch (err) {
      baseLabels = null;
      labels = null;
      status = 'failed';
      errorMessage = err instanceof Error ? err.message : 'Body regions could not be detected.';
    } finally {
      inFlight = null;
      notify();
    }
  })();
  return inFlight;
}

// ---------------------------------------------------------------------------
// Queries used by the renderer and the inspector

/** Regions that actually occur in the photo, in display order. */
export function getPresentRegions(): BodyRegionId[] {
  const counts = countLabels(labels);
  return REGION_ORDER.filter((_, i) => counts[i + 1] >= MIN_REGION_PX);
}

/** Regions under the tattoo's (rotated) bounding box. */
export function regionsTouchedBy(t: Tattoo): BodyRegionId[] {
  if (!labels) return [];
  const entry = imageStore.get(BODY_IMAGE_KEY);
  if (!entry) return [];
  const ratio = labels.width / entry.width;
  const ext = tattooExtent(t);
  const hw = (ext.w / 2) * t.transform.scale;
  const hh = (ext.h / 2) * t.transform.scale;
  const reach = Math.hypot(hw, hh);
  const cos = Math.cos(-t.transform.rotation);
  const sin = Math.sin(-t.transform.rotation);
  const x0 = Math.max(0, Math.floor((t.transform.x - reach) * ratio));
  const x1 = Math.min(labels.width - 1, Math.ceil((t.transform.x + reach) * ratio));
  const y0 = Math.max(0, Math.floor((t.transform.y - reach) * ratio));
  const y1 = Math.min(labels.height - 1, Math.ceil((t.transform.y + reach) * ratio));
  const counts = new Uint32Array(REGION_ORDER.length + 1);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const l = labels.data[y * labels.width + x];
      if (!l) continue;
      const dx = (x + 0.5) / ratio - t.transform.x;
      const dy = (y + 0.5) / ratio - t.transform.y;
      const u = dx * cos - dy * sin;
      const v = dx * sin + dy * cos;
      if (Math.abs(u) <= hw && Math.abs(v) <= hh) counts[l]++;
    }
  }
  return REGION_ORDER.filter((_, i) => counts[i + 1] >= 4);
}

/**
 * Full-resolution skin mask without the given regions — what a tattoo with
 * these `hiddenRegions` is clipped to (and its limb warp fitted to). Null
 * until the regions are known.
 */
export function getVisibleSkinMask(hidden: BodyRegionId[]): SkinMask | null {
  const skin = getSkinMask();
  if (!labels || !skin || status !== 'ready') return null;
  const key = version + ':' + [...hidden].sort().join(',');
  const cached = visibleMaskCache.get(key);
  if (cached) return cached;

  const hiddenIdx = new Uint8Array(REGION_ORDER.length + 1);
  for (const r of hidden) hiddenIdx[REGION_ORDER.indexOf(r) + 1] = 1;

  // Visible regions at working resolution, upscaled with smoothing so region
  // borders come out as smooth curves instead of working-pixel stair steps.
  const { width: lw, height: lh, data: ld } = labels;
  const small = document.createElement('canvas');
  small.width = lw;
  small.height = lh;
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(lw, lh);
  for (let i = 0; i < ld.length; i++) {
    const l = ld[i];
    // Non-skin counts as visible here — the full-res skin mask cuts it away
    // anyway, and this keeps the visible region from shrinking at the skin edge.
    const on = l === 0 || !hiddenIdx[l];
    const o = i * 4;
    img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
    img.data[o + 3] = on ? 255 : 0;
  }
  sctx.putImageData(img, 0, 0);

  const canvas = document.createElement('canvas');
  canvas.width = skin.width;
  canvas.height = skin.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, skin.width, skin.height);
  const full = ctx.getImageData(0, 0, skin.width, skin.height);
  const px = full.data;
  const data = new Uint8Array(skin.width * skin.height);
  for (let i = 0; i < data.length; i++) {
    const on = skin.data[i] === 1 && px[i * 4 + 3] > 127;
    data[i] = on ? 1 : 0;
    px[i * 4 + 3] = on ? 255 : 0;
  }
  ctx.putImageData(full, 0, 0);

  const mask: SkinMask = { data, width: skin.width, height: skin.height, canvas };
  if (visibleMaskCache.size >= 6) visibleMaskCache.delete(visibleMaskCache.keys().next().value!);
  visibleMaskCache.set(key, mask);
  return mask;
}

/** Working-resolution tint of one region (for the hover highlight). */
export function getRegionOverlay(region: BodyRegionId): HTMLCanvasElement | null {
  if (!labels) return null;
  const key = version + ':' + region;
  const cached = overlayCache.get(key);
  if (cached) return cached;
  const canvas = renderLabels(labels, region);
  overlayCache.set(key, canvas);
  return canvas;
}

/** The current corrected labels, for the correction modal. */
export function getBaseLabels(): Labels | null {
  return baseLabels;
}

/**
 * Colours a label map: every region in its own colour, or — with `only` —
 * just that one region, so the editor can highlight it.
 */
export function renderLabels(l: Labels, only?: BodyRegionId | null, alpha = 120): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = l.width;
  canvas.height = l.height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(l.width, l.height);
  const onlyIdx = only ? REGION_ORDER.indexOf(only) + 1 : 0;
  for (let i = 0; i < l.data.length; i++) {
    const v = l.data[i];
    if (!v || (onlyIdx && v !== onlyIdx)) continue;
    const [r, g, b] = REGION_INFO[REGION_ORDER[v - 1]].color;
    const o = i * 4;
    img.data[o] = r;
    img.data[o + 1] = g;
    img.data[o + 2] = b;
    img.data[o + 3] = alpha;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// ---------------------------------------------------------------------------
// Correction strokes

/** Paints `strokes` (body-photo coords) onto a copy of `base`; only skin pixels change. */
export function applyStrokes(base: Labels, list: RegionStroke[], ratio: number): Labels {
  const data = base.data.slice();
  const { width: w, height: h } = base;
  for (const s of list) {
    const value = REGION_ORDER.indexOf(s.region) + 1;
    if (!value || !s.points.length) continue;
    const r = Math.max(0.5, s.radius * ratio);
    const pts = s.points.map((p) => ({ x: p.x * ratio, y: p.y * ratio }));
    const segs = pts.length === 1 ? [[pts[0], pts[0]]] : pts.slice(1).map((p, i) => [pts[i], p]);
    for (const [a, b] of segs) {
      const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - r));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(a.x, b.x) + r));
      const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - r));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(a.y, b.y) + r));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const i = y * w + x;
          if (!data[i]) continue;
          if (distToSegment(x + 0.5, y + 0.5, a.x, a.y, b.x, b.y) <= r) data[i] = value;
        }
      }
    }
  }
  return { data, width: w, height: h };
}

// ---------------------------------------------------------------------------
// Detection internals

interface Landmark {
  x: number;
  y: number;
  visibility: number;
}

type Pt = { x: number; y: number };

interface Bone {
  region: BodyRegionId;
  a: Pt;
  b: Pt;
  r: number;
  priority: number;
}

async function detectPose(
  image: Parameters<CanvasRenderingContext2D['drawImage']>[0],
  width: number,
  height: number
): Promise<Landmark[] | null> {
  const landmarker = await getPoseLandmarker();
  const ratio = Math.min(1, 1024 / Math.max(width, height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(width * ratio));
  c.height = Math.max(1, Math.round(height * ratio));
  c.getContext('2d')!.drawImage(image, 0, 0, c.width, c.height);
  const result = landmarker.detect(c);
  const pose = result.landmarks?.[0];
  if (!pose || pose.length < 33) return null;
  return pose.map((p) => ({ x: p.x, y: p.y, visibility: p.visibility ?? 0 }));
}

function downscaleSkin(skin: SkinMask, ww: number, wh: number): Uint8Array {
  const c = document.createElement('canvas');
  c.width = ww;
  c.height = wh;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(skin.canvas, 0, 0, ww, wh);
  const px = ctx.getImageData(0, 0, ww, wh).data;
  const out = new Uint8Array(ww * wh);
  for (let i = 0; i < out.length; i++) out[i] = px[i * 4 + 3] > 127 ? 1 : 0;
  return out;
}

function allOther(skin: Uint8Array, w: number, h: number): Labels {
  const value = REGION_ORDER.indexOf('other') + 1;
  const data = new Uint8Array(w * h);
  for (let i = 0; i < data.length; i++) if (skin[i]) data[i] = value;
  return { data, width: w, height: h };
}

function labelFromSkeleton(skin: Uint8Array, w: number, h: number, lm: Landmark[]): Labels {
  const P = (i: number): Pt => ({ x: lm[i].x * w, y: lm[i].y * h });
  const vis = (...idx: number[]) => idx.every((i) => lm[i] && lm[i].visibility >= MIN_VISIBILITY);
  const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

  // Body scale: shoulder width, else hip width, else a guess from the photo.
  let sw = Math.max(w, h) * 0.25;
  if (vis(LM.leftShoulder, LM.rightShoulder)) sw = dist(P(LM.leftShoulder), P(LM.rightShoulder));
  else if (vis(LM.leftHip, LM.rightHip)) sw = dist(P(LM.leftHip), P(LM.rightHip)) * 1.2;
  sw = Math.max(sw, 12);

  // Names go by the photo, not the person: a mirror selfie swaps the person's sides.
  let subjectLeftIsImageLeft = false;
  if (vis(LM.leftShoulder, LM.rightShoulder)) subjectLeftIsImageLeft = lm[LM.leftShoulder].x < lm[LM.rightShoulder].x;
  else if (vis(LM.leftHip, LM.rightHip)) subjectLeftIsImageLeft = lm[LM.leftHip].x < lm[LM.rightHip].x;

  const bones: Bone[] = [];
  const sides = [
    { s: 'left' as const, img: subjectLeftIsImageLeft ? 'L' : 'R' },
    { s: 'right' as const, img: subjectLeftIsImageLeft ? 'R' : 'L' }
  ];
  for (const { s, img } of sides) {
    const sh = s === 'left' ? LM.leftShoulder : LM.rightShoulder;
    const el = s === 'left' ? LM.leftElbow : LM.rightElbow;
    const wr = s === 'left' ? LM.leftWrist : LM.rightWrist;
    const ix = s === 'left' ? LM.leftIndex : LM.rightIndex;
    const pk = s === 'left' ? LM.leftPinky : LM.rightPinky;
    const hp = s === 'left' ? LM.leftHip : LM.rightHip;
    const kn = s === 'left' ? LM.leftKnee : LM.rightKnee;
    const an = s === 'left' ? LM.leftAnkle : LM.rightAnkle;
    const ft = s === 'left' ? LM.leftFootIndex : LM.rightFootIndex;
    const R = (name: string) => (name + img) as BodyRegionId;

    if (vis(sh, el)) bones.push({ region: R('upperArm'), a: P(sh), b: P(el), r: 0.17 * sw, priority: 2 });
    if (vis(el, wr)) bones.push({ region: R('forearm'), a: P(el), b: P(wr), r: 0.13 * sw, priority: 3 });
    if (vis(wr)) {
      const tip = vis(ix, pk)
        ? lerp(P(wr), mid(P(ix), P(pk)), 1.5)
        : vis(el)
          ? lerp(P(wr), P(el), -0.4)
          : null;
      if (tip) bones.push({ region: R('hand'), a: P(wr), b: tip, r: 0.14 * sw, priority: 4 });
    }
    // The thigh starts a little below the hip joint, so it doesn't eat the lower belly.
    if (vis(hp, kn)) bones.push({ region: R('thigh'), a: lerp(P(hp), P(kn), 0.12), b: P(kn), r: 0.25 * sw, priority: 2 });
    if (vis(kn, an)) bones.push({ region: R('shin'), a: P(kn), b: P(an), r: 0.16 * sw, priority: 3 });
    if (vis(an, ft)) bones.push({ region: R('shin'), a: P(an), b: P(ft), r: 0.12 * sw, priority: 3 });
  }

  // Torso: the shoulder–hip quad. Missing hips are extrapolated downwards from the shoulders.
  let torso: Pt[] | null = null;
  if (vis(LM.leftShoulder, LM.rightShoulder)) {
    const ls = P(LM.leftShoulder);
    const rs = P(LM.rightShoulder);
    let lh: Pt;
    let rh: Pt;
    if (vis(LM.leftHip, LM.rightHip)) {
      lh = P(LM.leftHip);
      rh = P(LM.rightHip);
    } else {
      // Perpendicular to the shoulder line, pointing away from the head (or down the photo).
      let nx = -(rs.y - ls.y);
      let ny = rs.x - ls.x;
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
      const head = vis(LM.nose) ? P(LM.nose) : { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 - 1 };
      const sm = mid(ls, rs);
      if ((head.x - sm.x) * nx + (head.y - sm.y) * ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      const down = 1.6 * sw;
      lh = { x: ls.x + nx * down, y: ls.y + ny * down };
      rh = { x: rs.x + nx * down, y: rs.y + ny * down };
    }
    torso = [ls, rs, rh, lh];
  } else if (vis(LM.leftHip, LM.rightHip)) {
    const lh = P(LM.leftHip);
    const rh = P(LM.rightHip);
    torso = [
      { x: lh.x, y: lh.y - 1.6 * sw },
      { x: rh.x, y: rh.y - 1.6 * sw },
      rh,
      lh
    ];
  }

  if (vis(LM.nose) && vis(LM.leftShoulder, LM.rightShoulder)) {
    const nose = P(LM.nose);
    const sm = mid(P(LM.leftShoulder), P(LM.rightShoulder));
    bones.push({ region: 'head', a: lerp(sm, nose, 0.25), b: lerp(sm, nose, 1.6), r: 0.3 * sw, priority: 2 });
  }

  for (const b of bones) b.r = refineRadius(skin, w, h, b);

  const torsoR = 0.22 * sw;
  const torsoIdx = REGION_ORDER.indexOf('torso') + 1;
  const otherIdx = REGION_ORDER.indexOf('other') + 1;
  const boneIdx = bones.map((b) => REGION_ORDER.indexOf(b.region) + 1);

  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!skin[i]) continue;
      const px = x + 0.5;
      const py = y + 0.5;

      // Best capsule the pixel sits inside: front-most (priority) first, then closest.
      let inside = 0;
      let insidePrio = -1;
      let insideCost = Infinity;
      let nearest = 0;
      let nearestCost = Infinity;
      for (let k = 0; k < bones.length; k++) {
        const b = bones[k];
        const cost = distToSegment(px, py, b.a.x, b.a.y, b.b.x, b.b.y) / b.r;
        if (cost <= 1 && (b.priority > insidePrio || (b.priority === insidePrio && cost < insideCost))) {
          inside = boneIdx[k];
          insidePrio = b.priority;
          insideCost = cost;
        }
        if (cost < nearestCost) {
          nearestCost = cost;
          nearest = boneIdx[k];
        }
      }
      if (torso) {
        const cost = pointInPolygon(px, py, torso) ? 0 : distToPolygon(px, py, torso) / torsoR;
        if (cost <= 1 && insidePrio < 1) {
          inside = torsoIdx;
          insidePrio = 1;
        }
        if (cost < nearestCost) {
          nearestCost = cost;
          nearest = torsoIdx;
        }
      }
      data[i] = inside || (nearestCost <= 2.5 ? nearest : otherIdx);
    }
  }
  return { data, width: w, height: h };
}

/**
 * The capsule radius from the shoulder width is only a guess; where the limb
 * stands free of the body its real half-width can be read off the silhouette
 * (walking out from the bone until the skin ends). Directions that run into
 * the torso (no edge within reach) are ignored.
 */
function refineRadius(skin: Uint8Array, w: number, h: number, b: Bone): number {
  const dx = b.b.x - b.a.x;
  const dy = b.b.y - b.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 4) return b.r;
  const nx = -dy / len;
  const ny = dx / len;
  const limit = b.r * 2.2;
  const found: number[] = [];
  for (const t of [0.3, 0.45, 0.6, 0.75]) {
    const cx = b.a.x + dx * t;
    const cy = b.a.y + dy * t;
    if (!skinAt(skin, w, h, cx, cy)) continue;
    for (const sgn of [1, -1]) {
      let d = 1;
      while (d < limit && skinAt(skin, w, h, cx + nx * d * sgn, cy + ny * d * sgn)) d++;
      if (d < limit) found.push(d);
    }
  }
  if (found.length < 2) return b.r;
  found.sort((a, c) => a - c);
  const median = found[Math.floor(found.length / 2)];
  return Math.max(b.r * 0.5, Math.min(b.r * 1.5, median * 1.15));
}

function skinAt(skin: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  if (ix < 0 || iy < 0 || ix >= w || iy >= h) return false;
  return skin[iy * w + ix] === 1;
}

function countLabels(l: Labels | null): Uint32Array {
  const counts = new Uint32Array(REGION_ORDER.length + 1);
  if (l) for (let i = 0; i < l.data.length; i++) counts[l.data[i]]++;
  return counts;
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function pointInPolygon(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distToPolygon(x: number, y: number, poly: Pt[]): number {
  let d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    d = Math.min(d, distToSegment(x, y, poly[j].x, poly[j].y, poly[i].x, poly[i].y));
  }
  return d;
}
