import { useEffect, useState } from 'react';
import { useProjectStore } from '@/core/store';
import type { Tattoo } from '@/types/project';
import {
  detectSkinForBodyImage,
  getSkinMaskError,
  getSkinMaskStatus,
  onSkinMaskUpdate,
  type SkinMaskStatus
} from '@/features/skin-detection/skinMaskRuntime';
import { CutoutPanel } from '@/features/cutout/CutoutPanel';
import { AdjustPanel } from '@/features/adjust/AdjustPanel';
import { PalettePanel } from '@/features/palette/PalettePanel';
import { ShadingPanel } from '@/features/skin-shading/ShadingPanel';
import { PatternPanel } from '@/features/pattern/PatternPanel';
import { RegionsPanel } from '@/features/body-regions/RegionsPanel';
import { TattooCropModal } from '@/features/crop/TattooCropModal';
import { IconCrop, IconFlipHorizontal, IconFlipVertical, IconText } from '@/components/icons';
import { TextTattooModal } from '@/features/text/TextTattooModal';
import { defaultWarp } from '@/types/project';
import { Section } from './Section';
import { Slider } from '@/components/Slider';
import { modified, tabModified, type InspectorTab } from './sectionState';

const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'form', label: 'Shape' },
  { id: 'color', label: 'Colour' },
  { id: 'skin', label: 'Skin' }
];
const TAB_KEY = 'tp.inspectorTab';

function readTab(): InspectorTab {
  try {
    const v = localStorage.getItem(TAB_KEY);
    if (v === 'form' || v === 'color' || v === 'skin') return v;
  } catch {
    // ignore
  }
  return 'form';
}

export function InspectorPanel() {
  const selected = useProjectStore((s) => s.tattoos.find((t) => t.id === s.selectedId) ?? null);
  const featureFlags = useProjectStore((s) => s.featureFlags);
  const updateTransform = useProjectStore((s) => s.updateTransform);
  const updateOpacity = useProjectStore((s) => s.updateOpacity);
  const updateWarp = useProjectStore((s) => s.updateWarp);
  const setTattooCrop = useProjectStore((s) => s.setTattooCrop);
  const updateTextTattoo = useProjectStore((s) => s.updateTextTattoo);
  const pushHistory = useProjectStore((s) => s.pushHistory);
  const setFeatureFlag = useProjectStore((s) => s.setFeatureFlag);

  const [skinStatus, setSkinStatus] = useState<SkinMaskStatus>(getSkinMaskStatus());
  const [skinError, setSkinError] = useState(getSkinMaskError());
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [tab, setTabState] = useState<InspectorTab>(readTab);

  function setTab(t: InspectorTab) {
    setTabState(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      // ignore
    }
  }

  useEffect(
    () =>
      onSkinMaskUpdate(() => {
        setSkinStatus(getSkinMaskStatus());
        setSkinError(getSkinMaskError());
      }),
    []
  );

  if (!selected) {
    return (
      <>
        <div className="inspector-empty">Click a tattoo on the photo or in the layer list to edit it.</div>
      </>
    );
  }

  function setWarpEnabled(enabled: boolean) {
    if (!selected) return;
    updateWarp(selected.id, { enabled });
    // Projects saved with the old global "show bend" switch off would otherwise never render it.
    if (enabled && !featureFlags.warp) setFeatureFlag('warp', true);
    // The silhouette is what the warp is fitted to, so detection is kicked
    // off on demand instead of costing a model download for everyone who never turns this on.
    if (enabled && (getSkinMaskStatus() === 'idle' || getSkinMaskStatus() === 'failed')) {
      void detectSkinForBodyImage();
    }
    pushHistory();
  }

  return (
    <>
      <div className="inspector-tabs" role="tablist" aria-label="Settings">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={'inspector-tab' + (tab === t.id ? ' active' : '')}
            onClick={() => setTab(t.id)}
          >
            {t.label}
            {tabModified(t.id, selected) && <span className="mod-dot" title="Has changes" />}
          </button>
        ))}
      </div>

      <div className="inspector-sections" role="tabpanel">
        {tab === 'form' && (
          <>
            {selected.text && (
              <button className="btn small block" title="Change text, font and colour" onClick={() => setTextModalOpen(true)}>
                <IconText /> Edit text
              </button>
            )}

            <Section id="transform" title="Position & size">
              <div className="xy-row">
                <div className="xy-field">
                  <label htmlFor="xInput">X</label>
                  <input
                    id="xInput"
                    type="number"
                    step={1}
                    value={Math.round(selected.transform.x)}
                    onChange={(e) => updateTransform(selected.id, { x: Number(e.target.value) })}
                    onBlur={() => pushHistory()}
                  />
                </div>
                <div className="xy-field">
                  <label htmlFor="yInput">Y</label>
                  <input
                    id="yInput"
                    type="number"
                    step={1}
                    value={Math.round(selected.transform.y)}
                    onChange={(e) => updateTransform(selected.id, { y: Number(e.target.value) })}
                    onBlur={() => pushHistory()}
                  />
                </div>
              </div>

              <Slider
                label="Size"
                min={5}
                max={400}
                value={Math.round(selected.transform.scale * 100)}
                display={`${Math.round(selected.transform.scale * 100)}%`}
                onChange={(v) => updateTransform(selected.id, { scale: v / 100 })}
                onCommit={pushHistory}
              />
              <Slider
                label="Rotation"
                min={-180}
                max={180}
                value={Math.round((selected.transform.rotation * 180) / Math.PI)}
                display={`${Math.round((selected.transform.rotation * 180) / Math.PI)}°`}
                onChange={(v) => updateTransform(selected.id, { rotation: (v * Math.PI) / 180 })}
                onCommit={pushHistory}
                defaultValue={0}
              />
              <Slider
                label="Opacity"
                min={0}
                max={100}
                value={Math.round(selected.opacity * 100)}
                display={`${Math.round(selected.opacity * 100)}%`}
                onChange={(v) => updateOpacity(selected.id, v / 100)}
                onCommit={pushHistory}
                defaultValue={100}
              />
              <div className="inline-row">
                <span className="inline-label">Mirror</span>
                <div className="segmented">
                  <button
                    className={`btn small${selected.transform.flipX ? ' active' : ''}`}
                    title="Mirror horizontally (left ↔ right)"
                    aria-pressed={selected.transform.flipX}
                    onClick={() => {
                      updateTransform(selected.id, { flipX: !selected.transform.flipX });
                      pushHistory();
                    }}
                  >
                    <IconFlipHorizontal /> Horiz.
                  </button>
                  <button
                    className={`btn small${selected.transform.flipY ? ' active' : ''}`}
                    title="Mirror vertically (top ↔ bottom)"
                    aria-pressed={selected.transform.flipY}
                    onClick={() => {
                      updateTransform(selected.id, { flipY: !selected.transform.flipY });
                      pushHistory();
                    }}
                  >
                    <IconFlipVertical /> Vert.
                  </button>
                </div>
              </div>
            </Section>

            <RegionsPanel tattoo={selected} />

            <Section
              id="crop"
              title="Crop"
              modified={modified.crop(selected)}
              onReset={() => void setTattooCrop(selected.id, null)}
            >
              <button className="btn small block" title="Choose the image area" onClick={() => setCropModalOpen(true)}>
                <IconCrop /> {selected.crop ? 'Change crop' : 'Crop'}
              </button>
              <div className="status-line">
                {selected.crop
                  ? `Cropped: ${selected.naturalWidth}×${selected.naturalHeight} px`
                  : 'Using the whole image.'}
              </div>
            </Section>

            <PatternPanel tattoo={selected} />
          </>
        )}

        {tab === 'color' && (
          <>
            <PalettePanel tattoo={selected} />
            <AdjustPanel tattoo={selected} />
          </>
        )}

        {tab === 'skin' && (
          <>
            <CutoutPanel tattoo={selected} />

            {/* Warp fitted to the limb's silhouette — see limbProfile.ts / LimbWarpModel.ts */}
            <Section
              id="warp"
              title="Bend"
              info="The tattoo follows the curve of the detected body outline; outside the skin it is hidden."
              modified={modified.warp(selected)}
              onReset={() => {
                updateWarp(selected.id, defaultWarp());
                pushHistory();
              }}
              enabled={featureFlags.warp && selected.warp.enabled}
              onEnabledChange={setWarpEnabled}
              switchTitle="Fit tattoo to the skin surface"
            >
              <select
                className="select-field"
                value={selected.warp.axis}
                onChange={(e) => {
                  updateWarp(selected.id, { axis: e.target.value as Tattoo['warp']['axis'] });
                  pushHistory();
                }}
              >
                <option value="auto">Automatic direction (also diagonal arms)</option>
                <option value="vertical">Bend vertically (e.g. arm, leg)</option>
                <option value="horizontal">Bend horizontally (e.g. wrist)</option>
              </select>

              {skinStatus !== 'ready' && (
                <div className={'status-line' + (skinStatus === 'computing' ? ' busy' : '')} style={{ marginBottom: 8 }}>
                  {skinStatus === 'computing' && 'Detecting body outline … (first use loads the model)'}
                  {skinStatus === 'failed' && (skinError || 'Skin detection failed.')}
                  {skinStatus === 'idle' && 'Still detecting the body outline …'}
                </div>
              )}
              {skinStatus === 'failed' && (
                <button className="btn small block" style={{ marginBottom: 8 }} onClick={() => void detectSkinForBodyImage()}>
                  Try again
                </button>
              )}

              <Slider
                label="Strength"
                min={0}
                max={100}
                value={selected.warp.strength}
                onChange={(v) => updateWarp(selected.id, { strength: v })}
                onCommit={pushHistory}
                defaultValue={defaultWarp().strength}
              />
            </Section>

            <ShadingPanel tattoo={selected} />
          </>
        )}
      </div>

      {textModalOpen && selected?.text && (
        <TextTattooModal
          initial={selected.text}
          onClose={() => setTextModalOpen(false)}
          onApply={(spec) => void updateTextTattoo(selected.id, spec)}
        />
      )}

      {cropModalOpen && selected && (
        <TattooCropModal
          tattoo={selected}
          onClose={() => setCropModalOpen(false)}
          onApply={(region) => void setTattooCrop(selected.id, region)}
        />
      )}
    </>
  );
}
