import { useProjectStore } from '@/core/store';
import { defaultPattern, type PatternState, type Tattoo } from '@/types/project';
import { Section } from '@/editor/inspector/Section';
import { Slider } from '@/components/Slider';
import { modified } from '@/editor/inspector/sectionState';

interface Props {
  tattoo: Tattoo;
}

type NumKey = 'countX' | 'countY' | 'gapX' | 'gapY' | 'gapXAlt' | 'gapYAlt';

const GAP_MIN = -90;
const GAP_MAX = 300;

export function PatternPanel({ tattoo }: Props) {
  const updatePattern = useProjectStore((s) => s.updatePattern);
  const pushHistory = useProjectStore((s) => s.pushHistory);
  const p = tattoo.pattern;

  function patch(v: Partial<PatternState>) {
    updatePattern(tattoo.id, v);
  }

  function slider(key: NumKey, label: string, min: number, max: number, unit: string) {
    return (
      <Slider
        label={label}
        min={min}
        max={max}
        value={p[key]}
        display={`${p[key]}${unit}`}
        onChange={(v) => patch({ [key]: v })}
        onCommit={pushHistory}
        defaultValue={defaultPattern()[key]}
      />
    );
  }

  function toggle(key: 'alternateX' | 'alternateY', label: string) {
    return (
      <label className="toggle-row" style={{ marginBottom: 8 }}>
        <input
          type="checkbox"
          checked={p[key]}
          onChange={(e) => {
            patch({ [key]: e.target.checked });
            pushHistory();
          }}
        />
        {label}
      </label>
    );
  }

  return (
    <Section
      id="pattern"
      title="Repeat as pattern"
      info="Gaps in % of the motif width or height (negative = overlap). With “alternating”, the gaps follow the rhythm A, B, A, B … The whole pattern stays one layer and moves, rotates and bends as one."
      modified={modified.pattern(tattoo)}
      onReset={() => {
        patch(defaultPattern());
        pushHistory();
      }}
      enabled={p.enabled}
      onEnabledChange={(on) => {
        patch({ enabled: on });
        pushHistory();
      }}
    >
        <div>
          {slider('countX', 'Count X', 1, 30, '×')}
          {slider('gapX', 'Gap X', GAP_MIN, GAP_MAX, '%')}
          {toggle('alternateX', 'Alternating gap X')}
          {p.alternateX && slider('gapXAlt', 'Gap X (every 2nd)', GAP_MIN, GAP_MAX, '%')}

          {slider('countY', 'Count Y', 1, 30, '×')}
          {slider('gapY', 'Gap Y', GAP_MIN, GAP_MAX, '%')}
          {toggle('alternateY', 'Alternating gap Y')}
          {p.alternateY && slider('gapYAlt', 'Gap Y (every 2nd)', GAP_MIN, GAP_MAX, '%')}

        </div>
    </Section>
  );
}
