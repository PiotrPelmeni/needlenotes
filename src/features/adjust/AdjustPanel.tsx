import { useProjectStore } from '@/core/store';
import { defaultAdjust, type ColorAdjust, type Tattoo } from '@/types/project';
import { Section } from '@/editor/inspector/Section';
import { Slider } from '@/components/Slider';
import { modified } from '@/editor/inspector/sectionState';

interface SliderDef {
  key: keyof ColorAdjust;
  label: string;
  min: number;
  max: number;
  format?: (v: number) => string;
}

const signed = (v: number) => (v > 0 ? `+${v}` : String(v));

const TONE: SliderDef[] = [
  { key: 'brightness', label: 'Brightness', min: -100, max: 100, format: signed },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, format: signed },
  { key: 'blackPoint', label: 'Black point', min: 0, max: 255 },
  { key: 'whitePoint', label: 'White point', min: 0, max: 255 },
  { key: 'fade', label: 'Fade', min: 0, max: 100 }
];

const COLOR: SliderDef[] = [
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, format: signed },
  { key: 'hue', label: 'Hue', min: -180, max: 180, format: (v) => `${signed(v)}°` },
  { key: 'temperature', label: 'Temperature', min: -100, max: 100, format: signed }
];

/** Minimum gap between black and white point, so the levels mapping never collapses. */
const LEVELS_GAP = 10;

interface Props {
  tattoo: Tattoo;
}

export function AdjustPanel({ tattoo }: Props) {
  const updateAdjust = useProjectStore((s) => s.updateAdjust);
  const pushHistory = useProjectStore((s) => s.pushHistory);
  const a = tattoo.adjust;

  function change(key: keyof ColorAdjust, value: number) {
    if (key === 'blackPoint') value = Math.min(value, a.whitePoint - LEVELS_GAP);
    if (key === 'whitePoint') value = Math.max(value, a.blackPoint + LEVELS_GAP);
    updateAdjust(tattoo.id, { [key]: value });
  }

  function renderSlider(def: SliderDef) {
    const value = a[def.key];
    return (
      <Slider
        key={def.key}
        label={def.label}
        min={def.min}
        max={def.max}
        value={value}
        display={def.format ? def.format(value) : String(value)}
        onChange={(v) => change(def.key, v)}
        onCommit={pushHistory}
        defaultValue={defaultAdjust()[def.key]}
      />
    );
  }

  return (
    <Section
      id="adjust"
      title="Image adjustment"
      modified={modified.adjust(tattoo)}
      onReset={() => {
        updateAdjust(tattoo.id, defaultAdjust());
        pushHistory();
      }}
    >
      <div className="sub-heading">Tones</div>
      {TONE.map(renderSlider)}
      <div className="sub-heading">Colour </div>
      {COLOR.map(renderSlider)}
    </Section>
  );
}
