# NeedleNotes Documentation

NeedleNotes is a browser app for trying out tattoo designs on a photo of your
own body. You load a body photo, add one or more designs, place them on the
skin and export the result as a JPG. Designs are cut out automatically, wrap
around arms and legs, and take on the light and shadow of the photo. All image
processing runs locally in the browser.

![Loading a body photo, adding a text tattoo, placing it on the chest and bending it to the skin](assets/demo-text.gif)

![Adding an image tattoo: the background is cut out automatically; with bending on, the design lies almost flat on the chest and wraps around the shoulder and the side of the ribs when dragged there](assets/demo-cat.gif)

This document describes how the app works and how the code is organized. For
installation and scripts, see the [README](../README.md).

**Contents**

1. [Overview](#1-overview)
2. [Using the app](#2-using-the-app)
3. [Architecture](#3-architecture)
4. [Data model](#4-data-model)
5. [Features in detail](#5-features-in-detail)
6. [Privacy](#6-privacy)
7. [Development](#7-development)
8. [Limitations and open items](#8-limitations-and-open-items)
9. [Design decisions](#9-design-decisions)

---

## 1. Overview

### Workflow

1. Load a body photo.
2. Add one or more designs: an image (JPG, PNG, WebP) or a text tattoo.
3. Crop a design to the part you want, and cut it out from its background.
4. Move, scale, rotate and mirror it on the body.
5. Optionally bend it around the limb, take over the skin's light and hide it
   on individual body regions.
6. Adjust colour, hide individual colours or repeat the design as a pattern.
7. Export the result as a JPG, or save the project as a `.tattoo` file.

### Guiding principles

- **Local first.** Photos never leave the device. There is no backend.
- **The basic editor always works.** Every advanced feature (cutting out, skin
  detection, bending, body regions) is optional. If one fails or a model
  cannot load, the tattoo stays where it is and can still be edited normally.
- **Originals are never destroyed.** Uploaded images are kept unchanged.
  Everything derived from them (crop, cutout, colours, bend) is a setting that
  can be changed or reset at any time.
- **Editor and export render the same way.** The export uses the same
  pipeline as the editor, at the photo's original resolution and without UI
  elements.

---

## 2. Using the app

### Layout

- **Top bar:** load body photo, add tattoo image, create text tattoo,
  open/save project, undo/redo, help, JPG export.
- **Workspace:** the body photo with all tattoos. Click a tattoo to select it;
  drag to move it, use the handles to scale and rotate.
- **Below the workspace:** zoom out/in, fit to view, mouse-wheel zoom, pan
  mode and the light/shadow map (*Light/shadow*).
- **Right sidebar:** the layer list (*Layers*) and the inspector with the
  settings of the selected tattoo. On narrow screens both sit in a drawer.

### Inspector

The inspector is organized into three tabs:

| Tab | Sections |
|---|---|
| **Shape** | Position and size (incl. mirroring), crop, visible on (body regions), pattern |
| **Colour** | Hide colours (palette), image adjustment |
| **Skin** | Cut out, bend to the skin surface, apply skin lighting |

A dot on a tab or section shows that its values differ from the defaults.

### Layers

Each tattoo is its own layer above the body photo. In the layer list you can
select, show/hide, rename, reorder, duplicate and delete tattoos. The opacity
(*Opacity*) of the selected tattoo is set in the inspector.

### Input

Mouse, keyboard and touch are supported. On touch devices, one finger moves a
tattoo, two fingers scale and rotate it.

| Key | Action |
|---|---|
| Ctrl+Z | Undo |
| Ctrl+Y, Ctrl+Shift+Z | Redo |
| Delete, Backspace | Delete the selected tattoo |
| Arrow keys | Move the selected tattoo by 1 px (with Shift: 10 px) |

Shortcuts are not active while typing in an input field or while a dialog is
open. Holding an arrow key creates one undo step, not one per press.

### Zoom

Zoom only changes the view. It does not change the size of a tattoo and has
no effect on the export.

### Export

*Export JPG* renders the body photo with all visible tattoos at the
photo's working resolution (JPEG quality 0.92) and downloads it as
`needlenotes-export.jpg`. Selection frames, handles and editor overlays such
as the light/shadow map are never part of the export.

### Projects

*Save* saves the whole project as a `.tattoo` file; *Open* loads one (a `.tattoo` file can also be dropped onto the workspace).
See [Project file](#project-file) for the format.

---

## 3. Architecture

### Technology

- **Vite + React 18 + TypeScript** for the app
- **Zustand** for the application state
- **Canvas 2D** for rendering
- **MediaPipe Tasks Vision** (`@mediapipe/tasks-vision`, pinned to 0.10.35) for
  skin segmentation and pose detection
- Plain CSS (`styles/theme.css`), no UI framework

### Module structure

```text
src/
├── main.tsx                    Entry point
├── app/App.tsx                 Layout, top bar, connects all areas
├── components/                 Shared UI building blocks (logo, icons, slider, toast, help)
├── core/
│   ├── store.ts                Zustand store: project state + undo/redo
│   └── imageStore.ts           Image bitmaps, outside the serializable state
├── editor/
│   ├── canvas/                 <canvas> component and render loop
│   ├── inspector/              Settings of the selected tattoo (tabs, sections)
│   ├── interaction/            Pointer, gesture and keyboard handling
│   └── transforms/geometry.ts  Hit-testing and coordinate transforms
├── features/
│   ├── mediapipeRuntime.ts     Self-hosted MediaPipe runtime and model URLs
│   ├── adjust/                 Colour correction
│   ├── body-regions/           Body regions from pose detection
│   ├── crop/                   Cropping a design
│   ├── cutout/                 Cutting out
│   ├── palette/                Hiding colours
│   ├── pattern/                Repeating pattern
│   ├── skin-detection/         Skin mask
│   ├── skin-shading/           Skin light and light/shadow map
│   ├── surface-warp/           Bending around the limb
│   └── text/                   Text tattoos
├── image/                      Loading, cropping, soft edges
├── layers/LayerPanel/          Layer list
├── project/                    Project file (.tattoo, ZIP container)
├── rendering/                  Renderer interface and Canvas 2D implementation
├── export/jpeg/                JPG export
├── fonts/                      Fonts: tattoo/ (text tattoos), ui/ (Inter), licenses/
├── styles/theme.css            All styling
└── types/project.ts            Data model
public/models/                  MediaPipe models
```

### State and undo/redo

The project state lives in a Zustand store (`core/store.ts`). It holds only
serializable data: the tattoos with all their settings, the selection, the
feature flags and the body-region corrections. The UI changes the project
only through store actions; it never touches image data or the canvas
directly.

Undo/redo works with immutable snapshots of this state (up to 60 steps).
Changes happen in two stages:

- **Live changes** (dragging, moving a slider) update the store without
  creating an undo step.
- **`pushHistory()`** creates the undo step at the end of an action: on
  pointer-up, when a slider is released, or right after atomic actions such
  as delete or duplicate.

### Image store

Bitmaps are too large for snapshots and live in `core/imageStore.ts`, keyed
by tattoo `id`. For each tattoo the store keeps:

- the **original**, exactly as uploaded, and
- the **active** bitmap, i.e. the original with the current crop applied.

Bitmaps are not removed when a tattoo is deleted, so undo can bring it back.
The image store is only cleared when a new body photo is loaded.

Because a snapshot does not contain pixels, the store re-renders any active
bitmap whose size no longer matches the restored crop after undo/redo
(`resyncCroppedImages()`).

### Runtime caches

Results that are expensive to compute (cutout, detected cutout mode, palette,
skin mask, body regions, shading map) are cached in runtime modules next to
each feature (for example `cutoutRuntime.ts`, `skinMaskRuntime.ts`). They live
outside the undo history: undo restores the user's settings, and the results
are recomputed from them when needed. Each cache is keyed on its inputs, so a
result is only recomputed when a relevant setting or input image changes.

### Rendering

`rendering/Renderer.ts` defines the renderer interface with two entry points:

- `renderEditorFrame()` draws the workspace: photo, tattoos, selection and
  handles, and editor-only overlays.
- `renderExportFrame()` draws only the collage, at full resolution.

`rendering/Canvas2DRenderer.ts` is the only implementation. A WebGL renderer
could be added behind the same interface without changing callers.

### Render pipeline per tattoo

Editor and export run each tattoo through the same stages:

```text
active bitmap (cropped)
  → cut out
  → hide colours (palette)
  → colour correction
  → pattern
  → transform (position, scale, rotation, mirroring)
  → bend (LimbWarpModel, mesh)
  → skin light
  → clip to the skin / to the visible body regions
  → composite onto the body photo
```

Each stage caches its result per tattoo and is only recomputed when one of
its settings or its input changes.

### Feature flags

`FeatureFlags` in `types/project.ts` switch whole areas on or off:

| Flag | Default | Effect |
|---|---|---|
| `cutout` | on | Shows the cutting-out section |
| `warp` | on | Shows the bending section |
| `formMap` | off | Light/shadow map overlay (editor only, never exported) |

Skin detection and pose detection have no flag of their own: they start on
demand as soon as a feature needs them.

### Failure handling

An optional feature must never make the basic editor unusable. Concretely:

- Unsupported or too large files are rejected with a message
  (JPG/PNG/WebP, max. 60 MB). Images with a side longer than 4096 px are
  scaled down to that size.
- If a MediaPipe model fails to load, or the skin mask covers less than 2 % of
  the photo, skin detection reports a failure. Bending and clipping then stay
  off for the affected tattoos; positioning is not affected.
- Each runtime reports its status (`idle`, `computing`, `ready`, `failed`),
  and the panels show it in plain language.

---

## 4. Data model

All types are defined in `types/project.ts`, together with their defaults
(`defaultCutout()`, `defaultWarp()` and so on).

### Tattoo

| Field | Meaning |
|---|---|
| `id`, `name` | Identity and display name |
| `naturalWidth`, `naturalHeight` | Size of the active (cropped) image |
| `visible`, `opacity` | Visibility and opacity (0–1) |
| `transform` | `x`, `y`, `scale`, `rotation` (radians), `flipX`, `flipY` |
| `crop` | Crop rectangle in the original's pixels; `null` = whole image |
| `cutout` | Cutting out, see below |
| `adjust` | Colour correction |
| `palette` | Number of colour groups and the hidden colours |
| `pattern` | Repetition as a grid |
| `warp` | Bending: `enabled`, `axis` (`auto`/`vertical`/`horizontal`), `strength` (0–100) |
| `shading` | Skin light: `enabled`, `strength`, `texture` |
| `text` | `TextSpec` for text tattoos, otherwise `null` |
| `hiddenRegions` | Body regions on which the tattoo is hidden |

### Cutout settings

| Field | Meaning |
|---|---|
| `mode` | `auto` (use the detected case) or `skin-photo`, `flat-background`, `alpha` |
| `sensitivity` | 0–100; meaning depends on the mode |
| `edge` | 0–12, extra edge softening (default 0) |
| `strokes` | Brush strokes marking ink or skin, in the tattoo's pixel coordinates |
| `unmix` | Remove the source background colour from semi-transparent pixels |
| `ink` | `auto`, `black` or `color` |
| `whitePoint` | With black ink: how much of the lightest shading becomes bare skin |

### Coordinates

- **Body-photo pixels:** tattoo position, region strokes, skin mask.
- **Tattoo pixels:** crop (in the original upload) and cutout strokes (in the
  cropped image). Changing the crop resets the strokes, because their
  coordinates no longer fit.
- **Screen pixels:** only in the editor; converted via zoom and pan in
  `editor/transforms/geometry.ts`.

---

## 5. Features in detail

### Loading and cropping

`image/loader.ts` validates the file, applies EXIF orientation and scales
large photos down.

**Crop** (`features/crop/TattooCropModal.tsx`) lets you restrict a design to
part of the uploaded image, e.g. a phone photo or a scan with a wide margin.
The dialog always shows the original, so a crop can be enlarged again later;
*Use whole image* removes it. Cropping creates a new active bitmap
(`image/crop.ts`) and resets the cutout strokes. The cutout mode is then
detected again.

### Cutting out

`features/cutout/` distinguishes three kinds of source image. Each is handled
by exactly one algorithm, and the panel shows which one is active:

| Mode | Source image | Method |
|---|---|---|
| `alpha` | PNG with transparency | Used unchanged (`AlphaPassthroughCutout`) |
| `flat-background` | Design on paper or a plain background | Removes the background colour everywhere, including inside the motif (`FlatBackgroundCutout`) |
| `skin-photo` | Photo of a tattoo on skin | Extracts thin dark structures from the skin; the user marks the motif (`SkinPhotoCutout`) |

**Detection** (`detectCutoutMode.ts`) runs on upload and after each crop.
Transparency points to `alpha`. A flat, uniform border with a design that does
not reach the edge points to `flat-background`. Everything else, including
borderline cases, becomes `skin-photo`, which the user can guide. The mode
can always be overridden by hand.

**Flat background:** the background colour is estimated locally, so paper
shadows do not break the result, and pixels are faded out by colour distance
with a soft ramp. *Sensitivity* sets the threshold.

**Photo on skin:** the core is a *black-hat* operator (morphological closing
minus the image, `inkMask.ts`). It responds to narrow dark strokes but not
to wide brightness changes such as the shaded edge of an arm, and it ignores
skin tone and lighting gradients. Opacity comes from the ink density: a
second, wider closing estimates what the skin would look like without the
tattoo, and the ramp between skin and ink is anchored with Otsu's method.
Enclosed dark holes are filled; skin-coloured gaps inside the motif stay open.

In this mode the user marks the motif in *Mark motif*
(`TattooMarkModal.tsx`): strokes or single clicks on the tattoo (*Tattoo*), and
optionally on areas that are not part of it (*Skin*). The strokes only select
which connected parts survive; they do not change the colour model. A live
preview shows the result after each stroke. Separate parts of a motif each
need their own stroke.

**Unmixing:** semi-transparent edge pixels still carry the colour of the
original paper or skin. With `unmix` on, it is removed using
`F = B + (C − B) / a`.

**Ink mode:** with `black`, every grey level becomes black ink of varying
density and is laid onto the skin with `multiply`. Paper white can then never
end up on the body, which suits shaded, pencil and greywash designs.
`whitePoint` sets how much of the lightest shading becomes bare skin. `auto`
chooses black for a greyscale design on a flat background and colour
otherwise.

The panel shows the result on a checkerboard and offers *Reset*.

### Colour correction

`features/adjust/` provides brightness, contrast, black and white point,
fade (lifts black towards grey like healed ink), saturation, hue and colour
temperature. It is applied after cutting out, so it only affects the
remaining ink.

### Hiding colours

`features/palette/` groups the ink into 2–12 colours (k-means on a 200 px
copy). Individual groups can be hidden, for example the white highlights a
design on paper keeps inside the motif. The hidden *colours* are stored, not
group numbers, so the choice survives a changed group count or a recomputed
cutout. Transitions between hidden and visible groups are soft.

### Pattern

`features/pattern/` repeats the motif as a grid of up to 30 × 30 copies inside
the same layer. Gaps are given in percent of the motif size (negative values
overlap) and can alternate between two values (A, B, A, B …). The whole
pattern moves, scales, rotates and bends as one. `tattooExtent()` returns its
overall size for selection, hit-testing, bending and clipping.

### Text tattoos

`features/text/` creates a tattoo from text: font, colour, alignment, line
spacing and letter spacing. 33 fonts in tattoo styles (blackletter, serif,
script, fineline and more) are available. They come from the folder
`src/fonts/tattoo/`: `textFonts.ts` finds every font file there with
`import.meta.glob`, registers it with the browser through the `FontFace` API
and lists it in the picker. Label, category, order and the id stored in
projects come from `fonts.json` in that folder; files without an entry get
name, weight and style from the file name (`FamilyName-Style.woff2`). The
bundled fonts are WOFF2 (about 1.4 MB in total). A font is
only downloaded once it is used, and `ensureFontLoaded()` waits for it before
the canvas draws, so the text never renders in a fallback font. How to add a
font: `src/fonts/README.md`. The bitmap is always re-rendered from
the `TextSpec` and trimmed to the ink, so undo only needs the spec.

### Skin detection

`features/skin-detection/` computes a skin mask for the body photo with the
MediaPipe model `selfie_multiclass_256x256`. It distinguishes body and face
skin from hair, clothes and background. The mask is computed once per body
photo, given soft edges and cached. Bending, skin light, clipping and body
regions use it.

### Bending to the skin surface

`features/surface-warp/` wraps a tattoo around an arm, leg or torso:

- **`limbProfile.ts`** measures the limb under the tattoo from the skin mask.
  With axis `auto`, it first finds the limb's direction: around the tattoo
  centre it measures chords through the mask in 90 directions and takes the
  shortest as the cross-section. This also works for diagonal arms. On wide
  areas with no clear direction (torso), it stays vertical. Along this axis
  it then measures the radius at each station. Where an edge suddenly runs
  into another body part (a hand on the hip, an arm against the torso), it
  follows the other edge instead.
- **`LimbWarpModel.ts`** treats the limb as a cylinder with this axis and
  radius. A point at distance `s` from the centre line lands at `R·sin(s/R)`;
  *Strength* blends between flat and the full projection.
- **`meshRenderer.ts`** subdivides the tattoo into a 24 × 24 grid (finer for
  long patterns, up to 96 cells) and draws each triangle with its own affine
  texture transform. Neighbouring triangles overlap by about one pixel so no
  hairline seams appear. To keep that overlap invisible on semi-transparent
  ink, the motif is warped as two opaque layers (premultiplied colour and
  alpha as grey) that are recombined per pixel afterwards.

`WarpModel.ts` defines the interface (`enabled`, `getMesh()`,
`transformPoint()`), so other warp methods can be added without changing the
renderer.

With bending active and a skin mask available, the tattoo is clipped to the
skin, so it cannot hang over the edge of the body.

### Skin light

`features/skin-shading/` gives the tattoo the light and texture of the body
photo, so it does not look like a sticker:

- `shadingMap.ts` computes the luminance of the body photo once, at three
  scales: body shape without pores, overall light gradient and fine skin
  texture.
- `applySkinShading.ts` applies it after bending, relative to the average
  light under the tattoo: the chosen colour stays, only the variation is
  added. Ink in a groove (e.g. between abdominal muscles) darkens, ink on a
  bulge catches the skin's sheen.

Settings per tattoo (*Apply skin lighting*): *Light & shadow* (strength) and
*Skin texture*. With black ink, skin light is skipped, because the photo
already shows through via `multiply`.

The **light/shadow map** (feature flag `formMap`) shows the body's shape in
five bands: blue for recesses, where dark parts of a design fit, and yellow
for bulges, where skin could stay open. It is shown only in the editor.

### Body regions

`features/body-regions/` splits the skin mask into head, torso, upper arm,
forearm, hand, thigh and shin (left and right as seen in the photo). It uses
the MediaPipe Pose Landmarker (`pose_landmarker_full`, 33 points) and models
each bone as a capsule; where they overlap, limbs win over the torso.

Under *Visible on*, a tattoo can be hidden on individual
regions, e.g. a flower that spills from the arm onto the torso. Bending is
then fitted only to the visible part. Wrong assignments are corrected with a
brush in `RegionEditModal` (with zoom and hand tool). These corrections
belong to the project, not to a single tattoo.

### Project file

`project/projectFile.ts` saves a project as a `.tattoo` file: a ZIP archive
with

- `project.json`: format ID `needlenotes-project`, version 1, all tattoo
  settings, selection, feature flags, region corrections and view (zoom/pan);
- the body photo and all tattoo images as the originally uploaded bytes.

When a project is opened, the images go through the normal loader, crops are
reapplied, and everything derived (cutout, palette, skin light) is
recomputed. Text tattoos store no image. Files with the earlier format ID
`tattoo-planner-project` can still be opened. `zip.ts` is a small custom ZIP
implementation: it writes uncompressed archives and reads both stored and
deflated entries.

---

## 6. Privacy

Body photos are personal, so the app is local-first:

- No photo is uploaded. All image processing, including the MediaPipe
  models, runs in the browser.
- The MediaPipe WASM runtime is taken from the installed npm package, and the
  models are served from `public/models/`. No CDN is contacted.
- All fonts are served from `src/fonts/`. The app makes no third-party requests.
- The app has no tracking or analytics.

---

## 7. Development

Setup, scripts and requirements are described in the [README](../README.md).
In short: `npm install`, then `npm run dev`.

### Checks

There are no automated tests yet. Before committing, run:

```bash
npm run build   # typecheck + production build
npm run lint    # ESLint
```

Image-processing changes are best checked with real photos. Synthetic test
images are not detected as skin by the MediaPipe models, so skin detection,
bending and body regions cannot be tested meaningfully with them.

A useful diagnostic for cutting out is the **mean alpha grouped by the
brightness of the source pixel**. It shows at once whether opacity lands on
the ink or on the skin around it.

### Conventions

- The UI, code, comments and documentation are in English.
- Path alias `@/` points to `src/`.
- New settings go into the data model in `types/project.ts` with a default
  function. Loading a project normalizes missing fields to these defaults, so
  older files keep working.
- Expensive derived results belong in a runtime cache next to the feature,
  not in the store.

---

## 8. Limitations and open items

### Limitations

- **Limbs pointing into depth:** if an arm points towards or away from the
  camera, the foreshortening along the arm cannot be measured from the 2D
  silhouette. The bend is then only correct across the arm.
- **Cutting out on skin:** only parts connected to a stroke survive; separate
  parts of a motif each need their own stroke. Very light or pastel ink that
  is lighter than the skin is hard to separate.

### Open items

- Unit tests for `geometry.ts`, `LimbWarpModel`/`limbProfile.ts`, `store.ts`
  and `projectFile.ts`/`zip.ts` (transforms, undo/redo, layer order, profile
  measurement, serialization).
- Testing touch gestures on a real touch device; so far only mouse and
  pointer input have been verified.
- A loading indicator for the MediaPipe models on first use. Depending on the
  connection, loading can take several seconds.

---

## 9. Design decisions

Short notes on choices that are not obvious from the code.

**Snapshots instead of commands for undo.** Immutable snapshots of a small,
serializable state are simpler than a command system with `execute()`/
`undo()` and are sufficient for the app's size. Pixels stay out of the
snapshots (see [Image store](#image-store)).

**One algorithm per kind of source image.** An earlier version tried several
cutting-out methods in a fallback chain and chose between them silently.
Results could not be traced back to a method, and no single method handled all
cases. Three clearly separated modes, with the active one shown in the UI, are
easier to understand and to fix.

**Black-hat instead of colour distance.** Measuring colour distance to the
surrounding skin also picks up the darker edge of an arm. The black-hat
operator responds only to narrow structures, so wide brightness steps drop
out.

**Strokes select, they do not teach.** Every stroke inevitably covers some
skin. If strokes were used to learn the ink colour, that skin would become
part of the model. Using them only to choose which connected parts to keep
avoids this.

**Opacity from ink density, no default edge blur.** Opacity derived from
contrast left a pale veil of the source skin on the target body. Measuring how
far a pixel lies below the estimated skin gives fully opaque ink and almost no
veil. An extra edge blur smears ink onto the skin around thin lines, so
`edge` defaults to 0.

**Separate canvases for unmixing.** The background and alpha layers are
upscaled on separate canvases. On a shared canvas the browser interpolates
premultiplied colours, and the background colour bleeds towards black at low
alpha.

**Cutout detection outside the undo history.** The detected mode is a result,
not a user decision. If it were part of the snapshots, undo could revert a
detection.

**Silhouette instead of depth estimation.** A monocular depth model (Depth
Anything V2) was tried for bending. The curvature derived from it was
dominated by noise, so it was replaced by the cylinder model measured from the
skin silhouette. Full 3D body reconstruction (e.g. SMPL-based) was ruled out:
it does not run in the browser, needs full-body photos and has licence
restrictions.

**Self-hosted models.** The MediaPipe runtime and models are served by the app
itself, so no image-processing code is fetched from a third party at runtime.
