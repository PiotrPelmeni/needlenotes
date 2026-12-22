import {
  defaultCutout,
  defaultPalette,
  defaultShading,
  isNeutralAdjust,
  type Tattoo
} from '@/types/project';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** "Differs from defaults" per inspector section — drives the header dots and the tab dots. */
export const modified = {
  crop: (t: Tattoo) => t.crop !== null,
  pattern: (t: Tattoo) => t.pattern.enabled,
  palette: (t: Tattoo) => !same(t.palette, defaultPalette()),
  adjust: (t: Tattoo) => !isNeutralAdjust(t.adjust),
  cutout: (t: Tattoo) => !same(t.cutout, defaultCutout()),
  warp: (t: Tattoo) => t.warp.enabled,
  shading: (t: Tattoo) => !same(t.shading, defaultShading()),
  regions: (t: Tattoo) => t.hiddenRegions.length > 0
};

export type InspectorTab = 'form' | 'color' | 'skin';

export function tabModified(tab: InspectorTab, t: Tattoo): boolean {
  switch (tab) {
    case 'form':
      return modified.crop(t) || modified.regions(t) || modified.pattern(t);
    case 'color':
      return modified.palette(t) || modified.adjust(t);
    case 'skin':
      return modified.cutout(t) || modified.warp(t) || modified.shading(t);
  }
}
