/**
 * Self-hosted MediaPipe assets: nothing is fetched from a CDN, so photos and
 * IP addresses never reach a third party.
 *
 * - The WASM runtime comes straight from the installed `@mediapipe/tasks-vision`
 *   package (Vite emits these files as assets), so it always matches the JS API.
 * - The models live in `public/models/` (see the README there for source and license).
 */
import simdLoaderUrl from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import simdBinaryUrl from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import noSimdLoaderUrl from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url';
import noSimdBinaryUrl from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.wasm?url';

/** URL of a model file in `public/models/`, respecting Vite's `base` path. */
export function modelUrl(fileName: string): string {
  return `${import.meta.env.BASE_URL}models/${fileName}`;
}

/** What `FilesetResolver.forVisionTasks` returns (the package does not export this type). */
type WasmFileset = Awaited<ReturnType<typeof import('@mediapipe/tasks-vision').FilesetResolver.forVisionTasks>>;

let filesetPromise: Promise<WasmFileset> | null = null;

/** Local replacement for `FilesetResolver.forVisionTasks(cdnUrl)`, shared by all tasks. */
export function getVisionFileset(): Promise<WasmFileset> {
  if (!filesetPromise) {
    filesetPromise = (async () => {
      const { FilesetResolver } = await import('@mediapipe/tasks-vision');
      const simd = await FilesetResolver.isSimdSupported();
      return simd
        ? { wasmLoaderPath: simdLoaderUrl, wasmBinaryPath: simdBinaryUrl }
        : { wasmLoaderPath: noSimdLoaderUrl, wasmBinaryPath: noSimdBinaryUrl };
    })();
  }
  return filesetPromise;
}
