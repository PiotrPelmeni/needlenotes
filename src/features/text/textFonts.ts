import manifest from '@/fonts/tattoo/fonts.json';

/**
 * Text-tattoo fonts come from the folder `src/fonts/tattoo/`: every font file
 * there shows up in the font picker. `fonts.json` in the same folder adds a
 * label, category, order and stable id; files without an entry there are
 * picked up anyway, with name, weight and style derived from the file name
 * (`FamilyName-Style.ttf`, e.g. `GreatVibes-Regular.ttf`, `Cinzel-SemiBoldItalic.otf`).
 * See `src/fonts/README.md`.
 */

export interface TextFont {
  /** What `TextSpec.font` stores. Must stay stable, saved projects refer to it. */
  id: string;
  /** CSS font-family the file is registered under */
  family: string;
  label: string;
  /** Style/weight prefix for the canvas font shorthand, e.g. `italic 600` ('' = regular) */
  variant: string;
  /** Rough category, shown as a hint in the picker */
  kind: string;
}

interface ManifestEntry {
  file: string;
  family: string;
  label: string;
  kind: string;
  weight?: number;
  style?: 'normal' | 'italic';
  id?: string;
}

/** Bundled URL per font file name (Vite copies the files into the build). */
const fontFileUrls: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../fonts/tattoo/*.{ttf,otf,woff,woff2}', { eager: true, query: '?url', import: 'default' })
  ).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url])
);

const WEIGHT_NAMES: [RegExp, number][] = [
  [/thin|hairline/, 100],
  [/(extra|ultra)light/, 200],
  [/light/, 300],
  [/medium/, 500],
  [/(semi|demi)bold/, 600],
  [/(extra|ultra)bold/, 800],
  [/black|heavy/, 900],
  [/bold/, 700]
];

/** `CormorantGaramond-MediumItalic.ttf` → family "Cormorant Garamond", weight 500, italic. */
export function parseFontFileName(file: string): { family: string; weight: number; style: 'normal' | 'italic'; styleName: string } {
  const base = file.replace(/\.[^.]+$/, '');
  const dash = base.lastIndexOf('-');
  const familyPart = dash > 0 ? base.slice(0, dash) : base;
  const stylePart = dash > 0 ? base.slice(dash + 1) : '';
  const s = stylePart.toLowerCase();
  const numeric = /\b([1-9]00)\b/.exec(s.replace(/italic/, ' '));
  const weight = numeric ? Number(numeric[1]) : (WEIGHT_NAMES.find(([re]) => re.test(s))?.[1] ?? 400);
  const style = /italic|oblique/.test(s) ? 'italic' : 'normal';
  const family = familyPart
    .replace(/[_\s]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim();
  const styleName = /^(regular|normal|book)?$/.test(s) ? '' : stylePart.replace(/([a-z])([A-Z])/g, '$1 $2');
  return { family, weight, style, styleName };
}

function variantOf(weight: number, style: 'normal' | 'italic'): string {
  return [style === 'italic' ? 'italic' : '', weight !== 400 ? String(weight) : ''].filter(Boolean).join(' ');
}

const described = (manifest as ManifestEntry[]).filter((e) => fontFileUrls[e.file]);
const describedFiles = new Set(described.map((e) => e.file));

const fromManifest = described.map((e) => ({
  file: e.file,
  weight: e.weight ?? 400,
  style: e.style ?? 'normal',
  font: { id: e.id ?? e.family, family: e.family, label: e.label, kind: e.kind, variant: variantOf(e.weight ?? 400, e.style ?? 'normal') }
}));

const fromFileNames = Object.keys(fontFileUrls)
  .filter((file) => !describedFiles.has(file))
  .map((file) => {
    const { family, weight, style, styleName } = parseFontFileName(file);
    const label = styleName ? `${family} ${styleName}` : family;
    return { file, weight, style, font: { id: label, family, label, kind: 'Custom font', variant: variantOf(weight, style) } };
  })
  .sort((a, b) => a.font.label.localeCompare(b.font.label));

const entries = [...fromManifest, ...fromFileNames];

// Register every file with the browser. Like a CSS @font-face rule, a face is
// only downloaded once something actually uses it.
if (typeof document !== 'undefined' && document.fonts) {
  for (const { file, weight, style, font } of entries) {
    document.fonts.add(new FontFace(font.family, `url("${fontFileUrls[file]}")`, { weight: String(weight), style }));
  }
}

export const TEXT_FONTS: TextFont[] = entries.map((e) => e.font);

export function findFont(id: string): TextFont {
  return TEXT_FONTS.find((f) => f.id === id) ?? TEXT_FONTS[0];
}

/** Canvas/CSS `font` shorthand for font `id` at `sizePx`. */
export function fontShorthand(id: string, sizePx: number): string {
  const f = findFont(id);
  return `${f.variant ? f.variant + ' ' : ''}${sizePx}px "${f.family}"`;
}

export const TEXT_COLOR_PRESETS = ['#141414', '#3a3a3a', '#1f3b73', '#8b1e1e', '#1f5a3a', '#b8860b', '#5b2a86', '#ffffff'];
