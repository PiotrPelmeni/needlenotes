import { useProjectStore } from '@/core/store';
import { defaultShading, type SkinShading, type Tattoo } from '@/types/project';
import { useEffect, useState } from 'react';
import { onCutoutUpdate, usesInkBlend } from '@/features/cutout/cutoutRuntime';
import { Section } from '@/editor/inspector/Section';
import { Slider } from '@/components/Slider';
import { modified } from '@/editor/inspector/sectionState';

interface Props {
  tattoo: Tattoo;
}

const SLIDERS: { key: 'strength' | 'texture'; label: string }[] = [
  { key: 'strength', label: 'Light & shadow' },
  { key: 'texture', label: 'Skin texture' }
];

export function ShadingPanel({ tattoo }: Props) {
  const updateShading = useProjectStore((s) => s.updateShading);
  const pushHistory = useProjectStore((s) => s.pushHistory);
  const sh = tattoo.shading;
  const featureFlags = useProjectStore((s) => s.featureFlags);
  const [, setTick] = useState(0);
  // The automatic ink choice depends on the image detection, which arrives later.
  useEffect(() => onCutoutUpdate((id) => id === tattoo.id && setTick((v) => v + 1)), [tattoo.id]);

  if (usesInkBlend(tattoo, featureFlags)) {
    return (
      <Section id="shading" title="Apply skin lighting">
        <div className="status-line" style={{ marginTop: 0 }}>
          Ink “Black only”: light, shadow and skin texture come straight from the photo – the ink sits in the skin like real pigment.
        </div>
      </Section>
    );
  }

  function patch(p: Partial<SkinShading>) {
    updateShading(tattoo.id, p);
  }

  return (
    <Section
      id="shading"
      title="Apply skin lighting"
      info="The skin's shadows and sheen fall onto the tattoo. Setting “Light & shadow” to 0 shows how the motif looks in flat frontal light – it must still read there too."
      modified={modified.shading(tattoo)}
      onReset={() => {
        patch(defaultShading());
        pushHistory();
      }}
      enabled={sh.enabled}
      onEnabledChange={(on) => {
        patch({ enabled: on });
        pushHistory();
      }}
    >
        <div>
          {SLIDERS.map(({ key, label }) => (
            <Slider
              key={key}
              label={label}
              min={0}
              max={100}
              value={sh[key]}
              onChange={(v) => patch({ [key]: v })}
              onCommit={pushHistory}
              defaultValue={defaultShading()[key]}
            />
          ))}
        </div>
    </Section>
  );
}
