import { useEffect, useState } from 'react';
import { useProjectStore } from '@/core/store';
import { defaultPalette, type Tattoo } from '@/types/project';
import { Section } from '@/editor/inspector/Section';
import { Slider } from '@/components/Slider';
import { modified } from '@/editor/inspector/sectionState';
import { cutoutStageImage, onCutoutUpdate } from '@/features/cutout/cutoutRuntime';
import { getPalette, hiddenClusterSet, nearestCluster } from './paletteRuntime';

interface Props {
  tattoo: Tattoo;
}

/**
 * The colours left after the cutout, clustered into tiles. Clicking a tile
 * hides every pixel of that colour group — for leftover paper white or
 * highlights inside the motif that the cutout itself kept.
 */
export function PalettePanel({ tattoo }: Props) {
  const featureFlags = useProjectStore((s) => s.featureFlags);
  const updatePalette = useProjectStore((s) => s.updatePalette);
  const pushHistory = useProjectStore((s) => s.pushHistory);
  const [, setTick] = useState(0);

  // The clusters are taken from the cutout result, so re-read them once it is ready.
  useEffect(() => onCutoutUpdate((id) => id === tattoo.id && setTick((v) => v + 1)), [tattoo.id]);

  const source = cutoutStageImage(tattoo, featureFlags);
  const { count, hidden } = tattoo.palette;
  const clusters = source ? getPalette(tattoo.id, source, tattoo.naturalWidth, tattoo.naturalHeight, count) : [];
  const hiddenIdx = hiddenClusterSet(clusters, hidden);

  function toggle(i: number) {
    const next = hiddenIdx.has(i)
      ? hidden.filter((c) => nearestCluster(clusters, c) !== i)
      : [...hidden, clusters[i].color];
    updatePalette(tattoo.id, { hidden: next });
    pushHistory();
  }

  return (
    <Section
      id="palette"
      title="Hide colours"
      info="Clicking a colour hides all pixels of that colour group – e.g. leftover paper white or highlights in the motif."
      modified={modified.palette(tattoo)}
      onReset={() => {
        updatePalette(tattoo.id, defaultPalette());
        pushHistory();
      }}
    >

      <div className="palette-grid">
        {clusters.map((c, i) => {
          const off = hiddenIdx.has(i);
          const hex = '#' + c.color.map((v) => v.toString(16).padStart(2, '0')).join('');
          return (
            <button
              key={i}
              className={'palette-tile' + (off ? ' off' : '')}
              title={`${hex} — ${Math.round(c.share * 100)} % · click to ${off ? 'show' : 'hide'}`}
              aria-pressed={!off}
              onClick={() => toggle(i)}
            >
              <span className="swatch" style={{ background: hex }} />
              <span className="share">{c.share < 0.01 ? '<1' : Math.round(c.share * 100)}%</span>
            </button>
          );
        })}
      </div>

      <Slider
        label="Count"
        min={2}
        max={12}
        value={count}
        title="Number of colour groups"
        onChange={(v) => updatePalette(tattoo.id, { count: v })}
        onCommit={pushHistory}
        defaultValue={defaultPalette().count}
      />
    </Section>
  );
}
