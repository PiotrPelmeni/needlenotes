import { useEffect, useState } from 'react';
import { useProjectStore } from '@/core/store';
import { imageStore } from '@/core/imageStore';
import { defaultCutout, type CutoutMode, type InkMode, type Tattoo } from '@/types/project';
import { IconBrush } from '@/components/icons';
import {
  computeCutout,
  effectiveInkBlack,
  effectiveMode,
  getDetection,
  isComputing,
  didFail,
  hasCachedResult,
  onCutoutUpdate,
  ensureProcessedImage
} from './cutoutRuntime';
import { TattooMarkModal } from './TattooMarkModal';
import { Section } from '@/editor/inspector/Section';
import { Slider } from '@/components/Slider';
import { modified } from '@/editor/inspector/sectionState';

const MODE_LABEL: Record<CutoutMode, string> = {
  'skin-photo': 'Photo on skin',
  'flat-background': 'Light background',
  alpha: 'Already transparent'
};

const SENSITIVITY_LABEL: Record<CutoutMode, string> = {
  'skin-photo': 'Sensitivity',
  'flat-background': 'Threshold',
  alpha: 'Sensitivity'
};

const PREVIEW_SIZE = 116;

function statusFor(t: Tattoo, mode: CutoutMode): { text: string; busy: boolean } {
  if (isComputing(t.id)) return { text: 'Computing …', busy: true };
  if (didFail(t.id)) return { text: 'Failed.', busy: false };
  if (mode === 'alpha') return { text: 'The image has its own transparency.', busy: false };
  if (mode === 'skin-photo' && !t.cutout.strokes.some((s) => s.kind === 'ink' && s.points.length)) {
    return { text: 'Nothing removed yet — mark the motif.', busy: false };
  }
  if (hasCachedResult(t)) return { text: 'Done.', busy: false };
  return { text: 'Computing …', busy: true };
}

interface Props {
  tattoo: Tattoo;
}

/**
 * One visible mode, one meaningful slider per mode, and a live preview on a
 * checkerboard — replacing the twelve controls the old background-removal
 * block had accumulated (three of which were overlapping ways to restrict the
 * search area).
 */
export function CutoutPanel({ tattoo }: Props) {
  const updateCutout = useProjectStore((s) => s.updateCutout);
  const pushHistory = useProjectStore((s) => s.pushHistory);
  const cutoutOn = useProjectStore((s) => s.featureFlags.cutout);
  const setFeatureFlag = useProjectStore((s) => s.setFeatureFlag);

  // State instead of a ref: the canvas mounts later, when the section is expanded, and must trigger a redraw.
  const [previewCanvas, setPreviewCanvas] = useState<HTMLCanvasElement | null>(null);
  const [markOpen, setMarkOpen] = useState(false);
  const [, setTick] = useState(0);

  const mode = effectiveMode(tattoo);
  const detection = getDetection(tattoo.id);
  const status = statusFor(tattoo, mode);

  useEffect(() => onCutoutUpdate((id) => id === tattoo.id && setTick((v) => v + 1)), [tattoo.id]);

  // Live preview of whatever the current settings produce.
  useEffect(() => {
    const canvas = previewCanvas;
    if (!canvas) return;
    const entry = imageStore.get(tattoo.id);
    if (!entry) return;
    const source = ensureProcessedImage(tattoo) ?? entry.img;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(PREVIEW_SIZE * dpr);
    canvas.height = Math.round(PREVIEW_SIZE * dpr);
    canvas.style.width = PREVIEW_SIZE + 'px';
    canvas.style.height = PREVIEW_SIZE + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
    const s = Math.min(PREVIEW_SIZE / tattoo.naturalWidth, PREVIEW_SIZE / tattoo.naturalHeight);
    const w = tattoo.naturalWidth * s;
    const h = tattoo.naturalHeight * s;
    ctx.drawImage(source, (PREVIEW_SIZE - w) / 2, (PREVIEW_SIZE - h) / 2, w, h);
  });

  function recompute() {
    const fresh = useProjectStore.getState().tattoos.find((t) => t.id === tattoo.id);
    if (fresh) void computeCutout(fresh);
  }

  function commit() {
    recompute();
    pushHistory();
  }

  const inkBlack = effectiveInkBlack(tattoo);

  const hasInk = tattoo.cutout.strokes.some((s) => s.kind === 'ink' && s.points.length > 0);

  return (
    <Section
      id="cutout"
      title="Cut out"
      info="Removes skin or paper around the motif so that only the ink remains. The switch applies to all tattoos."
      modified={modified.cutout(tattoo)}
      onReset={() => {
        updateCutout(tattoo.id, defaultCutout());
        recompute();
        pushHistory();
      }}
      enabled={cutoutOn}
      onEnabledChange={(on) => setFeatureFlag('cutout', on)}
      switchTitle="Cut out on/off (applies to all tattoos)"
    >

      <select
        className="select-field"
        value={tattoo.cutout.mode}
        onChange={(e) => {
          updateCutout(tattoo.id, { mode: e.target.value as Tattoo['cutout']['mode'] });
          recompute();
          pushHistory();
        }}
      >
        <option value="auto">Automatic{detection ? ` (detected: ${MODE_LABEL[detection.mode]})` : ''}</option>
        <option value="skin-photo">{MODE_LABEL['skin-photo']}</option>
        <option value="flat-background">{MODE_LABEL['flat-background']}</option>
        <option value="alpha">{MODE_LABEL.alpha}</option>
      </select>

      <div className="cutout-preview">
        <canvas ref={setPreviewCanvas} />
      </div>

      {mode === 'skin-photo' && (
        <button className="btn small block" style={{ marginBottom: 8 }} onClick={() => setMarkOpen(true)}>
          <IconBrush /> {hasInk ? 'Edit marking' : 'Mark motif'}
        </button>
      )}

      {mode !== 'alpha' && (
        <>
          <div className="inline-row">
            <span className="inline-label">Ink</span>
            <select
              className="select-field"
              value={tattoo.cutout.ink ?? 'auto'}
              title="“Black only”: every grey level becomes black ink and the skin shows through – like tattooed shading."
              onChange={(e) => {
                updateCutout(tattoo.id, { ink: e.target.value as InkMode });
                recompute();
                pushHistory();
              }}
            >
              <option value="auto">Automatic ({inkBlack ? 'Black only' : 'Original colours'})</option>
              <option value="black">Black only (shading)</option>
              <option value="color">Original colours</option>
            </select>
          </div>
          {inkBlack && (
            <Slider
              label="White point"
              min={0}
              max={100}
              value={tattoo.cutout.whitePoint}
              title="How much of the lightest shading becomes bare skin"
              onChange={(v) => updateCutout(tattoo.id, { whitePoint: v })}
              onCommit={commit}
              defaultValue={defaultCutout().whitePoint}
            />
          )}
          <Slider
            label={SENSITIVITY_LABEL[mode]}
            min={0}
            max={100}
            value={tattoo.cutout.sensitivity}
            onChange={(v) => updateCutout(tattoo.id, { sensitivity: v })}
            onCommit={commit}
            defaultValue={defaultCutout().sensitivity}
          />
          <Slider
            label="Edges"
            min={0}
            max={12}
            value={tattoo.cutout.edge}
            onChange={(v) => updateCutout(tattoo.id, { edge: v })}
            onCommit={commit}
            defaultValue={defaultCutout().edge}
          />
        </>
      )}

      <div className={'status-line' + (status.busy ? ' busy' : '')}>{status.text}</div>

      {markOpen && (
        <TattooMarkModal
          tattoo={tattoo}
          onClose={() => setMarkOpen(false)}
          onApply={(strokes) => {
            updateCutout(tattoo.id, { strokes });
            recompute();
            pushHistory();
            setMarkOpen(false);
          }}
        />
      )}
    </Section>
  );
}
