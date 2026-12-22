import { useEffect, useMemo, useState } from 'react';
import { useProjectStore } from '@/core/store';
import type { BodyRegionId, Tattoo } from '@/types/project';
import { Section } from '@/editor/inspector/Section';
import { modified } from '@/editor/inspector/sectionState';
import {
  detectBodyRegions,
  getBodyRegionsError,
  getBodyRegionsStatus,
  getBodyRegionsVersion,
  onBodyRegionsUpdate,
  regionsTouchedBy,
  REGION_INFO,
  REGION_ORDER,
  setHighlightedRegion,
  wasPoseFound
} from './bodyRegionsRuntime';
import { RegionEditModal } from './RegionEditModal';

/**
 * "Visible on": one checkbox per body region the tattoo lies on. Unticking
 * a region hides the tattoo there — e.g. a flower that reaches from the arm
 * onto the torso can be kept on the arm only.
 */
export function RegionsPanel({ tattoo }: { tattoo: Tattoo }) {
  const setHiddenRegions = useProjectStore((s) => s.setHiddenRegions);
  return (
    <Section
      id="regions"
      title="Visible on"
      info="Body regions are detected automatically. Untick a region to hide the tattoo there – e.g. only on the arm and not on the torso next to it."
      modified={modified.regions(tattoo)}
      onReset={() => setHiddenRegions(tattoo.id, [])}
    >
      <RegionsBody tattoo={tattoo} />
    </Section>
  );
}

function RegionsBody({ tattoo }: { tattoo: Tattoo }) {
  const setHiddenRegions = useProjectStore((s) => s.setHiddenRegions);
  const [, setTick] = useState(0);
  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => onBodyRegionsUpdate(() => setTick((n) => n + 1)), []);
  // Detection costs two model downloads, so it only starts once someone opens this section.
  useEffect(() => {
    if (getBodyRegionsStatus() === 'idle') void detectBodyRegions();
  }, []);
  useEffect(() => () => setHighlightedRegion(null), []);

  const status = getBodyRegionsStatus();
  const version = getBodyRegionsVersion();
  const { x, y, scale, rotation } = tattoo.transform;
  const touched = useMemo(
    () => (status === 'ready' ? regionsTouchedBy(tattoo) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status, version, x, y, scale, rotation, tattoo.naturalWidth, tattoo.naturalHeight, tattoo.pattern]
  );

  if (status === 'computing' || status === 'idle') {
    return <div className="status-line busy">Detecting body regions … (first use loads the models)</div>;
  }
  if (status === 'failed') {
    return (
      <>
        <div className="status-line" style={{ marginBottom: 8 }}>
          {getBodyRegionsError() || 'Body regions could not be detected.'}
        </div>
        <button className="btn small block" onClick={() => void detectBodyRegions()}>
          Try again
        </button>
      </>
    );
  }

  const hidden = new Set(tattoo.hiddenRegions);
  const shown = REGION_ORDER.filter((r) => touched.includes(r) || hidden.has(r));

  function toggle(region: BodyRegionId, visible: boolean) {
    const next = visible ? tattoo.hiddenRegions.filter((r) => r !== region) : [...tattoo.hiddenRegions, region];
    setHiddenRegions(tattoo.id, next);
  }

  return (
    <>
      {shown.length === 0 ? (
        <div className="status-line" style={{ marginBottom: 8 }}>
          The tattoo is not on any detected skin.
        </div>
      ) : (
        <ul className="region-list" onMouseLeave={() => setHighlightedRegion(null)}>
          {shown.map((r) => (
            <li key={r} onMouseEnter={() => setHighlightedRegion(r)}>
              <label className="region-row">
                <input type="checkbox" checked={!hidden.has(r)} onChange={(e) => toggle(r, e.target.checked)} />
                <span className="region-swatch" style={{ background: `rgb(${REGION_INFO[r].color.join(',')})` }} />
                <span className="region-name">{REGION_INFO[r].label}</span>
                {!touched.includes(r) && <span className="region-note">not under the tattoo</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
      {!wasPoseFound() && (
        <div className="status-line" style={{ marginBottom: 8 }}>
          No pose detected – draw the regions yourself with “Correct regions”.
        </div>
      )}
      <button className="btn small block" title="Touch up the detected regions with a brush" onClick={() => setEditOpen(true)}>
        Correct regions …
      </button>
      {editOpen && <RegionEditModal onClose={() => setEditOpen(false)} />}
    </>
  );
}
