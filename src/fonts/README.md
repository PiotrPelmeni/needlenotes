# Fonts

All fonts are served with the app; nothing is loaded from Google Fonts or
another third party.

```text
src/fonts/
├── tattoo/        Fonts for text tattoos (every file here appears in the font picker)
│   └── fonts.json Optional details per file: label, category, order, id
├── ui/            Interface font (Inter), declared in styles/theme.css
└── licenses/      License text of every font family
```

## Adding a text-tattoo font

1. Copy the font file into `tattoo/`. Supported: `.woff2`, `.woff`, `.ttf`, `.otf`
   (WOFF2 is the smallest, see below).
2. Copy its license file into `licenses/` (see below).
3. Restart `npm run dev` if it is running.

That is all: the font now appears at the end of the font picker, with the
category "Custom font".

Name, weight and style come from the file name, in the usual
`FamilyName-Style` form:

| File name | Shown as | Weight | Style |
|---|---|---|---|
| `GreatVibes-Regular.ttf` | Great Vibes | 400 | normal |
| `IMFellEnglish.woff2` | IM Fell English | 400 | normal |
| `Cinzel-SemiBold.ttf` | Cinzel Semi Bold | 600 | normal |
| `CormorantGaramond-MediumItalic.otf` | Cormorant Garamond Medium Italic | 500 | italic |

Recognized style words: Thin, ExtraLight, Light, Regular, Medium, SemiBold,
Bold, ExtraBold, Black, Italic (or a number such as `600`). Several cuts of
one family, e.g. `LibreBaskerville-Regular.ttf` and
`LibreBaskerville-Italic.ttf`, become separate entries of the same family.
The file extension does not matter for the name.

## Converting to WOFF2

The bundled fonts are WOFF2, which is about 60 % smaller than TTF with the
same glyphs. Other formats work too; to convert a font:

```bash
pip install fonttools brotli
fonttools ttLib.woff2 compress GreatVibes-Regular.ttf   # writes GreatVibes-Regular.woff2
```

## Giving a font a nicer name (`fonts.json`)

To set the label, the category or the position in the picker, add an entry
to `tattoo/fonts.json`. Entries appear in the order of the file; files without
an entry follow alphabetically.

```json
{ "file": "GrenzeGotisch-SemiBold.woff2", "family": "Grenze Gotisch", "label": "Grenze", "kind": "Blackletter", "weight": 600 }
```

| Field | Required | Meaning |
|---|---|---|
| `file` | yes | File name in `tattoo/` |
| `family` | yes | Font family name it is registered under |
| `label` | yes | Name shown in the picker |
| `kind` | yes | Category shown as a hint (e.g. "Script") |
| `weight` | no | 100–900, default 400 |
| `style` | no | `"normal"` (default) or `"italic"` |
| `id` | no | Stored in project files, default `family`. Needed when one family has several cuts |

**Do not change the `id` (or, without `id`, the `family`) of an existing
entry:** saved `.tattoo` projects refer to fonts by it. A project whose font
is missing falls back to the first font in the list.

## Licenses

Only add fonts whose license allows redistribution, because the files are
part of this repository and of every build. Fonts from Google Fonts are under
the SIL Open Font License or the Apache License 2.0 and qualify; purchased
fonts usually do not.

The bundled fonts come from Google Fonts. Their license texts are in
`licenses/`, named after the family:

- SIL Open Font License 1.1: all families except the four below
- Apache License 2.0: Homemade Apple, Permanent Marker, Satisfy, Special Elite

The fonts are not covered by this project's AGPL license.
