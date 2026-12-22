function clampIdx(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function boxBlur1D(src: Uint8ClampedArray, w: number, h: number, radius: number, horizontal: boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  const win = radius * 2 + 1;
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -radius; x <= radius; x++) acc += src[y * w + clampIdx(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        out[y * w + x] = acc / win;
        const addX = clampIdx(x + radius + 1, 0, w - 1);
        const remX = clampIdx(x - radius, 0, w - 1);
        acc += src[y * w + addX] - src[y * w + remX];
      }
    }
  } else {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -radius; y <= radius; y++) acc += src[clampIdx(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / win;
        const addY = clampIdx(y + radius + 1, 0, h - 1);
        const remY = clampIdx(y - radius, 0, h - 1);
        acc += src[addY * w + x] - src[remY * w + x];
      }
    }
  }
  return out;
}

/** Two-pass box blur (horizontal then vertical) — cheap approximation of a Gaussian feather on an alpha channel. */
export function featherAlpha(alpha: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  if (radius <= 0) return alpha;
  return boxBlur1D(boxBlur1D(alpha, w, h, radius, true), w, h, radius, false);
}
