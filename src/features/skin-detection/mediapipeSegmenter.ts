/**
 * Shared MediaPipe "selfie multiclass" segmenter — lazily loaded once and
 * reused by every feature that needs a person/skin mask (skin detection,
 * background removal), instead of each pulling in its own multi-MB WASM
 * runtime + model copy.
 */
import { getVisionFileset, modelUrl } from '@/features/mediapipeRuntime';

const MODEL_URL = modelUrl('selfie_multiclass_256x256.tflite');

export const CATEGORY_BACKGROUND = 0;
export const CATEGORY_HAIR = 1;
export const CATEGORY_BODY_SKIN = 2;
export const CATEGORY_FACE_SKIN = 3;
export const CATEGORY_CLOTHES = 4;
export const CATEGORY_OTHERS = 5;

let segmenterPromise: Promise<import('@mediapipe/tasks-vision').ImageSegmenter> | null = null;

export async function getSegmenter() {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const { ImageSegmenter } = await import('@mediapipe/tasks-vision');
      const vision = await getVisionFileset();
      return ImageSegmenter.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
        outputConfidenceMasks: false
      });
    })().catch((err) => {
      segmenterPromise = null; // allow retrying on a later call instead of caching the failure forever
      throw err;
    });
  }
  return segmenterPromise;
}
