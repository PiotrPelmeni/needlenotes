import type { Transform, WarpAxis } from '@/types/project';
import type { SkinMask } from '@/features/skin-detection/skinMaskRuntime';

/**
 * The limb around the tattoo, in a frame rotated to the limb itself: `s` runs
 * along the limb axis (unit vector `dir`), `t` across it (unit vector
 * perpendicular to `dir`), both measured in body-photo pixels from the
 * tattoo's pinned centre.
 */
export interface LimbProfile {
  /** Limb axis direction (unit vector, world space). */
  dirX: number;
  dirY: number;
  originX: number;
  originY: number;
  /** `s` value that entry 0 describes. Entries are 1 px apart. */
  start: number;
  /** Cross-section centre (`t`) per station along the limb. */
  center: Float32Array;
  /** Cross-section half-width per station — the cylinder radius. Always > 0. */
  radius: Float32Array;
}

const SMOOTH_RADIUS = 6;
const MIN_RADIUS_PX = 4;
const MIN_VALID_FRACTION = 0.3;
/** A station whose width jumps past this multiple of the median is a merge with another body part, not the limb. */
const OUTLIER_FACTOR = 1.6;
const ANGLE_STEPS = 90; // 2° resolution over 180°
/** Steepest outward slope (px per px along the limb) a real limb outline has; faster means a merge with another body part. */
const MAX_EDGE_SLOPE = 0.6;
/** Allowance for the jagged, upscaled mask edge. */
const EDGE_NOISE_PX = 2;
/** How many stations back the edge slope is measured over. */
const EDGE_WINDOW = 4;

/**
 * Reads the limb's cross-section straight off the skin silhouette: for every
 * line *perpendicular to the limb*, the mask's run width is the diameter and
 * its middle is the axis. Seen orthographically, a cylinder of radius R has a
 * silhouette exactly 2R wide — so the photo's own outline *is* the
 * measurement, at full image resolution and without a depth sensor.
 *
 * The limb direction is detected, not assumed: a forearm with the hand on the
 * hip runs diagonally, and a horizontal or vertical cut through it is both too
 * wide (R/cos α) and points the wrap the wrong way. `axis` only overrides the
 * detection when the user picks a fixed direction.
 */
export function buildLimbProfile(
  mask: SkinMask,
  transform: Transform,
  naturalWidth: number,
  naturalHeight: number,
  axis: WarpAxis
): LimbProfile | null {
  // Bounding circle of the tattoo: covers its extent whatever the rotation.
  const reach = (Math.hypot(naturalWidth, naturalHeight) / 2) * transform.scale + 2;
  const ox = transform.x;
  const oy = transform.y;
  if (!isSkin(mask, ox, oy) && !nearestSkin(mask, ox, oy, reach)) return null;

  // A small tattoo on a thick limb can't see the limb's direction within its
  // own footprint, so the direction search looks further out than the profile.
  const searchRadius = Math.max(reach * 2, Math.max(mask.width, mask.height) * 0.15);
  const dir =
    axis === 'vertical'
      ? { x: 0, y: 1 }
      : axis === 'horizontal'
        ? { x: 1, y: 0 }
        : detectLimbDirection(mask, ox, oy, reach * 0.3, searchRadius);
  const nx = -dir.y;
  const ny = dir.x;

  const start = -Math.ceil(reach);
  const n = 2 * Math.ceil(reach) + 1;
  const center = new Float32Array(n);
  const radius = new Float32Array(n);
  const seedIndex = -start;

  const run = (i: number, preferredT: number) =>
    findRun(mask, ox + dir.x * (start + i), oy + dir.y * (start + i), nx, ny, preferredT, reach);

  const seed = run(seedIndex, 0);
  if (!seed || (seed.hi - seed.lo) / 2 < MIN_RADIUS_PX) return null; // tattoo isn't sitting on a limb
  center[seedIndex] = (seed.lo + seed.hi) / 2;
  radius[seedIndex] = (seed.hi - seed.lo) / 2;

  const edgeLo = new Float32Array(n);
  const edgeHi = new Float32Array(n);
  edgeLo[seedIndex] = seed.lo;
  edgeHi[seedIndex] = seed.hi;

  for (const step of [1, -1]) {
    for (let i = seedIndex + step; i >= 0 && i < n; i += step) {
      const prevI = i - step;
      const r = run(i, (edgeLo[prevI] + edgeHi[prevI]) / 2);
      if (!r) break;
      // A limb's outline tapers gently. An edge moving outward faster than
      // that has run into a touching body part (hand on the hip, arm against
      // the torso) — keep following the other edge at the previous width
      // instead. Compared a few stations back, so a merge at a shallow angle
      // (edge creeping out ~2 px per px) is caught as well as a sudden jump.
      const backI = Math.abs(i - seedIndex) >= EDGE_WINDOW ? i - step * EDGE_WINDOW : seedIndex;
      const dist = Math.abs(i - backI);
      const allowed = EDGE_NOISE_PX + MAX_EDGE_SLOPE * dist;
      const loJumped = edgeLo[backI] - r.lo > allowed;
      const hiJumped = r.hi - edgeHi[backI] > allowed;
      if (loJumped && hiJumped) break;
      const width = edgeHi[prevI] - edgeLo[prevI];
      const lo = loJumped ? r.hi - width : r.lo;
      const hi = hiJumped ? r.lo + width : r.hi;
      edgeLo[i] = lo;
      edgeHi[i] = hi;
      center[i] = (lo + hi) / 2;
      radius[i] = (hi - lo) / 2;
    }
  }

  rejectMerges(radius);

  let valid = 0;
  for (let i = 0; i < n; i++) if (radius[i] > 0) valid++;
  if (valid < n * MIN_VALID_FRACTION || radius[seedIndex] <= 0) return null;

  fillGaps(center, radius);
  return {
    dirX: dir.x,
    dirY: dir.y,
    originX: ox,
    originY: oy,
    start,
    center: smooth(center, SMOOTH_RADIUS),
    radius: smooth(radius, SMOOTH_RADIUS)
  };
}

/** Linearly interpolated cross-section at `s` along the limb; clamps to the ends so no point falls off the profile. */
export function sampleLimb(profile: LimbProfile, s: number): { center: number; radius: number } {
  const last = profile.radius.length - 1;
  const pos = Math.min(last, Math.max(0, s - profile.start));
  const i0 = Math.floor(pos);
  const i1 = Math.min(last, i0 + 1);
  const f = pos - i0;
  return {
    center: profile.center[i0] * (1 - f) + profile.center[i1] * f,
    radius: profile.radius[i0] * (1 - f) + profile.radius[i1] * f
  };
}

/**
 * The limb axis is the direction in which the skin around the tattoo extends
 * furthest: for a cylinder, the shortest chord through an interior point is
 * the one across it, the longest runs along it. Chords are measured at the
 * centre and a few neighbouring points and combined as doubled-angle vectors
 * (so 10° and 190° agree), each weighted by how elongated the skin is there —
 * a point on a broad torso has no preferred direction and barely votes.
 */
function detectLimbDirection(mask: SkinMask, ox: number, oy: number, offset: number, reach: number): { x: number; y: number } {
  const probes: Array<[number, number]> = [
    [ox, oy],
    [ox + offset, oy],
    [ox - offset, oy],
    [ox, oy + offset],
    [ox, oy - offset]
  ];

  let sumX = 0;
  let sumY = 0;
  for (const [px, py] of probes) {
    if (!isSkin(mask, px, py)) continue;
    const chords = new Float32Array(ANGLE_STEPS);
    for (let k = 0; k < ANGLE_STEPS; k++) {
      const a = (k / ANGLE_STEPS) * Math.PI;
      const cx = Math.cos(a);
      const cy = Math.sin(a);
      chords[k] = march(mask, px, py, cx, cy, reach) + march(mask, px, py, -cx, -cy, reach);
    }
    const smoothed = smoothCircular(chords, 3);
    let kMin = 0;
    let kMax = 0;
    for (let k = 1; k < ANGLE_STEPS; k++) {
      if (smoothed[k] < smoothed[kMin]) kMin = k;
      if (smoothed[k] > smoothed[kMax]) kMax = k;
    }
    const longest = smoothed[kMax];
    if (longest <= 0) continue;
    const weight = (longest - smoothed[kMin]) / longest;
    // The limb runs perpendicular to its narrowest chord — more reliable than
    // the longest chord, which saturates at `reach` along any long limb.
    const axisAngle = (kMin / ANGLE_STEPS) * Math.PI + Math.PI / 2;
    sumX += Math.cos(2 * axisAngle) * weight;
    sumY += Math.sin(2 * axisAngle) * weight;
  }

  if (Math.hypot(sumX, sumY) < 0.05) return { x: 0, y: 1 }; // no clear limb (e.g. flat torso): keep the old vertical default
  const angle = Math.atan2(sumY, sumX) / 2;
  // Normalise to point "downwards" so the frame doesn't flip between frames.
  let x = Math.cos(angle);
  let y = Math.sin(angle);
  if (y < 0 || (y === 0 && x < 0)) {
    x = -x;
    y = -y;
  }
  return { x, y };
}

/** Distance (px) from (px,py) in direction (dx,dy) until the mask ends, capped at `max`. */
function march(mask: SkinMask, px: number, py: number, dx: number, dy: number, max: number): number {
  let d = 0;
  while (d < max && isSkin(mask, px + dx * (d + 1), py + dy * (d + 1))) d++;
  return d;
}

/** Finds the skin run across the limb (along the normal n) nearest to `preferredT`, as its two edges in `t`. */
function findRun(
  mask: SkinMask,
  bx: number,
  by: number,
  nx: number,
  ny: number,
  preferredT: number,
  maxSearch: number
): { lo: number; hi: number } | null {
  const at = (t: number) => isSkin(mask, bx + nx * t, by + ny * t);

  let c = Math.round(preferredT);
  if (!at(c)) {
    let found: number | null = null;
    for (let d = 1; d <= maxSearch; d++) {
      if (at(c - d)) {
        found = c - d;
        break;
      }
      if (at(c + d)) {
        found = c + d;
        break;
      }
    }
    if (found == null) return null;
    c = found;
  }

  let lo = c;
  while (at(lo - 1)) lo--;
  let hi = c;
  while (at(hi + 1)) hi++;
  return { lo, hi };
}

function isSkin(mask: SkinMask, x: number, y: number): boolean {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= mask.width || yi >= mask.height) return false;
  return mask.data[yi * mask.width + xi] === 1;
}

function nearestSkin(mask: SkinMask, x: number, y: number, max: number): boolean {
  for (let d = 1; d <= max; d += 2) {
    if (isSkin(mask, x + d, y) || isSkin(mask, x - d, y) || isSkin(mask, x, y + d) || isSkin(mask, x, y - d)) return true;
  }
  return false;
}

/**
 * Where the arm touches the torso (or a hand rests on the hip) the run across
 * the limb suddenly continues into the other body part. Those stations are
 * dropped here and refilled from their neighbours, instead of blowing the
 * radius up and flattening the wrap at exactly that spot.
 */
function rejectMerges(radius: Float32Array): void {
  const valid = Array.from(radius).filter((r) => r > 0).sort((a, b) => a - b);
  if (!valid.length) return;
  const median = valid[Math.floor(valid.length / 2)];
  for (let i = 0; i < radius.length; i++) if (radius[i] > median * OUTLIER_FACTOR) radius[i] = 0;
}

/**
 * Stations without a measurement (past the end of the limb, or rejected
 * merges) take their nearest measured neighbour's values. Leaving them
 * unwarped, as before, tore the mesh apart between warped and flat vertices.
 */
function fillGaps(center: Float32Array, radius: Float32Array): void {
  const n = radius.length;
  let lastValid = -1;
  for (let i = 0; i < n; i++) {
    if (radius[i] > 0) {
      if (lastValid < i - 1) {
        for (let j = lastValid + 1; j < i; j++) {
          const from = lastValid >= 0 && j - lastValid <= i - j ? lastValid : i;
          center[j] = center[from];
          radius[j] = radius[from];
        }
      }
      lastValid = i;
    }
  }
  for (let j = lastValid + 1; j < n && lastValid >= 0; j++) {
    center[j] = center[lastValid];
    radius[j] = radius[lastValid];
  }
}

function smooth(values: Float32Array, r: number): Float32Array {
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    let sum = 0;
    let count = 0;
    for (let d = -r; d <= r; d++) {
      const j = i + d;
      if (j < 0 || j >= values.length) continue;
      sum += values[j];
      count++;
    }
    out[i] = sum / count;
  }
  return out;
}

function smoothCircular(values: Float32Array, r: number): Float32Array {
  const n = values.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let d = -r; d <= r; d++) sum += values[(i + d + n) % n];
    out[i] = sum / (2 * r + 1);
  }
  return out;
}
