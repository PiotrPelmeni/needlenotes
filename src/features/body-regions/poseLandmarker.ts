/**
 * MediaPipe pose landmarker, lazily loaded once (same WASM runtime as the
 * skin segmenter). Its 33 body keypoints are what lets the single "skin"
 * silhouette be split into arm, torso, leg … regions.
 */
import { getVisionFileset, modelUrl } from '@/features/mediapipeRuntime';

const MODEL_URL = modelUrl('pose_landmarker_full.task');

let landmarkerPromise: Promise<import('@mediapipe/tasks-vision').PoseLandmarker> | null = null;

export async function getPoseLandmarker() {
  if (!landmarkerPromise) {
    landmarkerPromise = (async () => {
      const { PoseLandmarker } = await import('@mediapipe/tasks-vision');
      const vision = await getVisionFileset();
      return PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'IMAGE',
        numPoses: 1,
        minPoseDetectionConfidence: 0.3,
        minPosePresenceConfidence: 0.3
      });
    })().catch((err) => {
      landmarkerPromise = null; // allow a retry instead of caching the failure
      throw err;
    });
  }
  return landmarkerPromise;
}

/** Landmark indices of the BlazePose topology (subject's own left/right). */
export const LM = {
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftPinky: 17,
  rightPinky: 18,
  leftIndex: 19,
  rightIndex: 20,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftFootIndex: 31,
  rightFootIndex: 32
} as const;
