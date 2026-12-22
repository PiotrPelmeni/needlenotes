# NeedleNotes

Browser app for trying out tattoo designs on a photo of your own body.
Designs can be placed, scaled and rotated freely, are cut out automatically
and wrap around an arm or leg like a decal. All images stay local in the
browser.

Built with Vite, React, TypeScript, Zustand and MediaPipe.

![Loading a body photo, adding a text tattoo, placing it on the chest and bending it to the skin](docs/assets/demo-text.gif)

![Adding an image tattoo: the background is cut out automatically; with bending on, the design lies almost flat on the chest and wraps around the shoulder and the side of the ribs when dragged there](docs/assets/demo-cat.gif)

## Features

- **Load body photo and designs:** JPG, PNG, WebP via file picker or drag & drop
- **Move, scale, rotate, mirror:** with mouse, keyboard or two-finger gestures; undo/redo
- **Cut out:** detects automatically whether the design is on a flat background,
  has transparency or is a photo on skin; areas can be marked by hand;
  shading can optionally become pure black ink
- **Fit to the skin surface:** skin detection (MediaPipe selfie segmentation) and
  a cylinder bend whose axis and radius are measured from the silhouette
- **Body regions:** arm, torso, leg … via pose detection, correctable by hand;
  a tattoo can be hidden on individual regions
- **Light and shadow:** the photo's skin shading is carried over onto the tattoo
- **Colour, palette, pattern, text tattoos:** colour correction, colour palette filter,
  repeating patterns and lettering in many tattoo fonts; add your own by
  dropping a font file into `src/fonts/tattoo/`
- **Export and projects:** JPG export at original resolution, save and open projects as `.tattoo` files

## Privacy

Photos are not uploaded; all image processing runs locally in the browser.
The MediaPipe runtime, the models and all fonts are served by the app itself,
so it makes no requests to third parties (no CDN, no Google Fonts).

## Requirements

- Node.js 20 or newer

## Setup

```bash
npm install
npm run dev       # dev server on http://localhost:5173
```

```bash
npm run build     # typecheck + production build into dist/
npm run preview   # view the build locally
npm run lint      # ESLint
```

## Structure

```text
src/
├── main.tsx                    Entry point
├── app/App.tsx                 Layout, connects all areas
├── components/                 Shared UI building blocks (icons, slider, toast, help)
├── core/
│   ├── store.ts                Zustand store: project state + undo/redo (snapshots)
│   └── imageStore.ts           Image bitmaps outside the serializable state
├── editor/
│   ├── canvas/                 <canvas> component, render loop
│   ├── inspector/              Sidebar with the settings of the selected tattoo
│   ├── interaction/            Pointer, gesture and keyboard handling
│   └── transforms/geometry.ts  Hit-testing, coordinate transforms
├── features/
│   ├── mediapipeRuntime.ts     Self-hosted MediaPipe WASM runtime (from the npm package) and model URLs
│   ├── adjust/                 Colour correction
│   ├── body-regions/           Body regions from pose detection
│   ├── crop/                   Crop the design
│   ├── cutout/                 Cutting out (flat background, alpha, photo on skin)
│   ├── palette/                Colour palette filter
│   ├── pattern/                Repeating pattern
│   ├── skin-detection/         Skin mask via MediaPipe
│   ├── skin-shading/           Light/shadow map of the skin
│   ├── surface-warp/           WarpModel interface, cylinder bend, mesh renderer
│   └── text/                   Text tattoos
├── image/                      Load images, crop, soft edges
├── layers/LayerPanel/          Layer list (visibility, order, rename)
├── project/                    Project file (.tattoo, ZIP container)
├── rendering/                  Renderer abstraction (editor vs. export frame)
├── export/jpeg/                JPG export without UI, independent of editor zoom
├── fonts/                      Interface and text-tattoo fonts (see src/fonts/README.md)
├── styles/theme.css            All styling (no UI framework)
└── types/project.ts            Data model for project, tattoo and transform
public/models/                  MediaPipe models (see public/models/README.md)
```

How the app works, its architecture and design decisions: [docs/documentation.md](docs/documentation.md).

## Keyboard

| Key | Action |
|---|---|
| Ctrl+Z | Undo |
| Ctrl+Y, Ctrl+Shift+Z | Redo |
| Delete, Backspace | Delete the selected tattoo |
| Arrow keys | Move the selected tattoo by 1 px (with Shift: 10 px) |

## Tests

There are no automated tests yet; `npm run build` (typecheck) and
`npm run lint` are the only checks.

## Limitations

If an arm points into depth (towards or away from the camera), the
foreshortening along the arm cannot be measured from the 2D silhouette; the
bend is then only correct across the arm.

## License

Copyright (C) 2026 PiotrPelmeni

[GNU Affero General Public License v3.0 or later](LICENSE) (AGPL-3.0-or-later).

You may use, modify and share the code. If you distribute a modified version
or run it as a publicly accessible web app, you must make its complete source
code available to its users under the same license.

The libraries it uses keep their own licenses (MIT, Apache-2.0 and others),
as do the MediaPipe models in `public/models/` (Apache-2.0);
the fonts in `src/fonts/` are under the SIL Open Font License or Apache-2.0
(license texts in `src/fonts/licenses/`).
