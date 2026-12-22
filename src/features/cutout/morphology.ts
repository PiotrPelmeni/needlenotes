/**
 * Grayscale/binary morphology on a flat Float32 plane, plus the hole filling
 * the black-hat operator needs.
 *
 * All structuring elements are separable line segments (horizontal then
 * vertical), which yields a square SE. An exact disc would be O(n·r²) — at
 * r≈10 on a 512² image that is ~78M comparisons per pass, far too slow for a
 * live preview. The sliding-window extremum below is O(n) regardless of
 * radius, and a square SE is a perfectly adequate approximation here.
 */

/** Sliding-window max (or min) along one axis, window = 2·radius+1, edge-clamped. */
function slidingExtreme(src: Float32Array, w: number, h: number, radius: number, horizontal: boolean, wantMax: boolean): Float32Array {
  const out = new Float32Array(w * h);
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 1 : w;
  const deque = new Int32Array(len);

  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * w : line;
    let head = 0;
    let tail = 0;
    let next = 0;
    for (let i = 0; i < len; i++) {
      const hi = Math.min(len - 1, i + radius);
      while (next <= hi) {
        const v = src[base + next * step];
        while (tail > head) {
          const prev = src[base + deque[tail - 1] * step];
          if (wantMax ? prev <= v : prev >= v) tail--;
          else break;
        }
        deque[tail++] = next;
        next++;
      }
      const lo = i - radius;
      while (deque[head] < lo) head++;
      out[base + i * step] = src[base + deque[head] * step];
    }
  }
  return out;
}

export function dilate(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  if (radius <= 0) return src;
  return slidingExtreme(slidingExtreme(src, w, h, radius, true, true), w, h, radius, false, true);
}

export function erode(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  if (radius <= 0) return src;
  return slidingExtreme(slidingExtreme(src, w, h, radius, true, false), w, h, radius, false, false);
}

/** Closing = dilate then erode. Estimates "what this area would look like without thin dark structures". */
export function closing(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  return erode(dilate(src, w, h, radius), w, h, radius);
}

/** Opening = erode then dilate. Removes thin bright specks. */
export function opening(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  return dilate(erode(src, w, h, radius), w, h, radius);
}

function toFloat(mask: Uint8Array): Float32Array {
  const out = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i];
  return out;
}

function toMask(values: Float32Array): Uint8Array {
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = values[i] >= 0.5 ? 1 : 0;
  return out;
}

/** Binary opening — drops isolated speckle. */
export function openMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  return toMask(opening(toFloat(mask), w, h, radius));
}

/** Binary closing — bridges hairline breaks in a stroke. */
export function closeMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  return toMask(closing(toFloat(mask), w, h, radius));
}

export interface HoleFillResult {
  /** `mask` with qualifying holes filled in. */
  mask: Uint8Array;
  /** 1 exactly where a hole was filled — those pixels are interior, not edge, so they get full opacity. */
  filled: Uint8Array;
}

/**
 * Fills enclosed holes in `mask`, but only the ones that are actually dark —
 * i.e. genuinely inside a solid stroke.
 *
 * Black-hat only responds near the *edges* of a filled area wider than its
 * structuring element, so the middle of a thick stroke comes back as a hole
 * and would otherwise stay transparent. But not every enclosed hole is ink:
 * the gaps inside the snake's coils are enclosed by ink and yet are skin, and
 * filling those would paste a skin blob into the cutout. The brightness test
 * separates the two cases: a stroke interior is dark, an enclosed gap is not.
 */
export function fillDarkHoles(
  mask: Uint8Array,
  luminance: Float32Array,
  w: number,
  h: number,
  brightnessCeiling: number
): HoleFillResult {
  const n = w * h;
  const visited = new Uint8Array(n);
  const out = mask.slice();
  const filled = new Uint8Array(n);
  const stack = new Int32Array(n);
  const component = new Int32Array(n);

  for (let start = 0; start < n; start++) {
    if (mask[start] || visited[start]) continue;

    let sp = 0;
    let count = 0;
    let touchesBorder = false;
    let sum = 0;
    stack[sp++] = start;
    visited[start] = 1;

    while (sp > 0) {
      const idx = stack[--sp];
      component[count++] = idx;
      const x = idx % w;
      const y = (idx / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesBorder = true;
      sum += luminance[idx];

      // 4-connectivity for the background so a diagonal chain of ink still encloses a hole
      if (x > 0 && !mask[idx - 1] && !visited[idx - 1]) {
        visited[idx - 1] = 1;
        stack[sp++] = idx - 1;
      }
      if (x < w - 1 && !mask[idx + 1] && !visited[idx + 1]) {
        visited[idx + 1] = 1;
        stack[sp++] = idx + 1;
      }
      if (y > 0 && !mask[idx - w] && !visited[idx - w]) {
        visited[idx - w] = 1;
        stack[sp++] = idx - w;
      }
      if (y < h - 1 && !mask[idx + w] && !visited[idx + w]) {
        visited[idx + w] = 1;
        stack[sp++] = idx + w;
      }
    }

    if (touchesBorder) continue; // outside, not a hole
    if (sum / count > brightnessCeiling) continue; // an enclosed gap of skin/paper, not ink

    for (let k = 0; k < count; k++) {
      out[component[k]] = 1;
      filled[component[k]] = 1;
    }
  }

  return { mask: out, filled };
}
