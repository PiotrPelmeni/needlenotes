# MediaPipe models

Served by the app itself so that no CDN is contacted at runtime.

| File | Used for | Source |
|---|---|---|
| `selfie_multiclass_256x256.tflite` | Skin mask (skin vs. hair, clothes, background) | [Image segmentation models](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter#selfie-multiclass-model) |
| `pose_landmarker_full.task` | Body keypoints for the body regions | [Pose landmark models](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker#models) |

Downloaded on 2026-12-22 from:

- `https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite`
  (SHA-256 `c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0`)
- `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task`
  (SHA-256 `4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad`)

## License

The models are published by Google for MediaPipe under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0); see the
model cards linked on the pages above. They are not covered by this project's
AGPL license.
