function boxBlur1DFloat(src: Float32Array, w: number, h: number, radius: number, horizontal: boolean): Float32Array {
  const clampIdx = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
  const out = new Float32Array(w * h);
  const win = radius * 2 + 1;
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let x = -radius; x <= radius; x++) acc += src[y * w + clampIdx(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        out[y * w + x] = acc / win;
        acc += src[y * w + clampIdx(x + radius + 1, 0, w - 1)] - src[y * w + clampIdx(x - radius, 0, w - 1)];
      }
    }
  } else {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -radius; y <= radius; y++) acc += src[clampIdx(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        out[y * w + x] = acc / win;
        acc += src[clampIdx(y + radius + 1, 0, h - 1) * w + x] - src[clampIdx(y - radius, 0, h - 1) * w + x];
      }
    }
  }
  return out;
}

/**
 * Local ("what's around this pixel, ignoring pixels outside the mask")
 * average of `values` — a masked box blur. Gives a self-calibrated reference
 * tone taken from the photo itself rather than a hardcoded table, which only
 * ever fits one skin tone and one lighting situation. Called once per RGB
 * channel to get a local reference *color*, not just a brightness.
 */
export function maskedLocalMean(values: Float32Array, mask: Uint8Array, w: number, h: number, radius: number): Float32Array {
  const n = w * h;
  const maskF = new Float32Array(n);
  const valF = new Float32Array(n);
  let globalSum = 0;
  let globalCount = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i]) {
      maskF[i] = 1;
      valF[i] = values[i];
      globalSum += values[i];
      globalCount++;
    }
  }
  const globalMean = globalCount > 0 ? globalSum / globalCount : 128;

  const blurredVal = boxBlur1DFloat(boxBlur1DFloat(valF, w, h, radius, true), w, h, radius, false);
  const blurredMask = boxBlur1DFloat(boxBlur1DFloat(maskF, w, h, radius, true), w, h, radius, false);

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = blurredMask[i] > 0.05 ? blurredVal[i] / blurredMask[i] : globalMean;
  }
  return out;
}

/**
 * Keeps only those 8-connected blobs of `mask` that contain at least one
 * `seeds` pixel — region growing outward from what the user actually
 * clicked/painted on. Needs no guess about which blob is the real one:
 * anything the user never pointed at (a shading rim along a limb, corduroy
 * texture, a second tattoo elsewhere in the frame) is dropped no matter how
 * strongly it responds.
 */
export function keepComponentsTouchingSeeds(mask: Uint8Array, seeds: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const out = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;

  for (let i = 0; i < n; i++) {
    if (seeds[i] && mask[i] && !out[i]) {
      out[i] = 1;
      stack[sp++] = i;
    }
  }

  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % w;
    const y = (idx / w) | 0;
    const hasLeft = x > 0;
    const hasRight = x < w - 1;
    const hasUp = y > 0;
    const hasDown = y < h - 1;
    const visit = (nb: number) => {
      if (mask[nb] && !out[nb]) {
        out[nb] = 1;
        stack[sp++] = nb;
      }
    };
    if (hasLeft) visit(idx - 1);
    if (hasRight) visit(idx + 1);
    if (hasUp) visit(idx - w);
    if (hasDown) visit(idx + w);
    if (hasLeft && hasUp) visit(idx - w - 1);
    if (hasRight && hasUp) visit(idx - w + 1);
    if (hasLeft && hasDown) visit(idx + w - 1);
    if (hasRight && hasDown) visit(idx + w + 1);
  }

  return out;
}
