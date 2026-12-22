import { useEffect, useRef, useState } from 'react';
import { defaultTextSpec, type TextAlign, type TextSpec } from '@/types/project';
import { ensureFontLoaded, hasVisibleText, renderTextSync } from './renderText';
import { TEXT_COLOR_PRESETS, TEXT_FONTS, findFont } from './textFonts';

interface Props {
  /** Pre-fills the form when editing an existing text tattoo */
  initial?: TextSpec | null;
  onApply: (spec: TextSpec) => void;
  onClose: () => void;
}

const PREVIEW_W = 420;
const PREVIEW_H = 260;

const ALIGN_OPTIONS: { value: TextAlign; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Centre' },
  { value: 'right', label: 'Right' }
];

/**
 * Text generator: text (multi-line), font and colour are rendered into a
 * transparent bitmap that is then placed like any uploaded tattoo.
 */
export function TextTattooModal({ initial, onApply, onClose }: Props) {
  const [spec, setSpec] = useState<TextSpec>(() => (initial ? { ...initial } : defaultTextSpec()));
  const [lightBg, setLightBg] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const patch = (p: Partial<TextSpec>) => setSpec((s) => ({ ...s, ...p }));
  const canApply = hasVisibleText(spec);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(PREVIEW_W * dpr);
      canvas.height = Math.round(PREVIEW_H * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
      if (!hasVisibleText(spec)) return;
      const rendered = renderTextSync(spec);
      const margin = 16;
      const s = Math.min((PREVIEW_W - margin * 2) / rendered.width, (PREVIEW_H - margin * 2) / rendered.height, 1);
      const w = rendered.width * s;
      const h = rendered.height * s;
      ctx.drawImage(rendered.img, (PREVIEW_W - w) / 2, (PREVIEW_H - h) / 2, w, h);
    };
    // Draw immediately (maybe with a fallback font), then again once the web font is in.
    draw();
    void ensureFontLoaded(spec).then(draw);
    return () => {
      cancelled = true;
    };
  }, [spec]);

  function handleApply() {
    if (!canApply) return;
    onApply(spec);
    onClose();
  }

  return (
    <div className="modal-overlay" onPointerDown={onClose}>
      <div className="modal text-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="section-label" style={{ marginBottom: 0 }}>
            {initial ? 'Edit text tattoo' : 'Create text tattoo'}
          </div>
          <button className="btn icon small ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="text-modal-body">
          <div className="text-modal-controls">
            <div className="field">
              <label htmlFor="tattooText">Text (Enter = new line)</label>
              <textarea
                id="tattooText"
                ref={textareaRef}
                className="text-input"
                rows={3}
                value={spec.text}
                placeholder={'e.g.\nCarpe Diem'}
                onChange={(e) => patch({ text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    handleApply();
                  }
                }}
              />
            </div>

            <div className="field">
              <label>
                Font <span className="val">{findFont(spec.font).kind}</span>
              </label>
              <div className="font-grid" role="radiogroup" aria-label="Font">
                {TEXT_FONTS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    role="radio"
                    aria-checked={spec.font === f.id}
                    className={'font-tile' + (spec.font === f.id ? ' active' : '')}
                    style={{
                      fontFamily: `"${f.family}"`,
                      fontStyle: f.variant.includes('italic') ? 'italic' : undefined,
                      fontWeight: /\d{3}/.exec(f.variant)?.[0]
                    }}
                    title={`${f.label} · ${f.kind}`}
                    onClick={() => patch({ font: f.id })}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label>
                Colour  <span className="val">{spec.color.toUpperCase()}</span>
              </label>
              <div className="color-row">
                {TEXT_COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={'color-swatch' + (spec.color.toLowerCase() === c ? ' active' : '')}
                    style={{ background: c }}
                    aria-label={`Colour ${c}`}
                    onClick={() => patch({ color: c })}
                  />
                ))}
                <label className="color-custom" title="Custom colour">
                  <input type="color" value={spec.color} onChange={(e) => patch({ color: e.target.value })} />
                  <span>Custom</span>
                </label>
              </div>
            </div>

            <div className="field">
              <label>Alignment</label>
              <div className="segmented">
                {ALIGN_OPTIONS.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    className={'btn small' + (spec.align === o.value ? ' active' : '')}
                    onClick={() => patch({ align: o.value })}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <label>
                Line spacing <span className="val">{spec.lineHeight.toFixed(2)}</span>
              </label>
              <input
                type="range"
                min={70}
                max={250}
                step={5}
                value={Math.round(spec.lineHeight * 100)}
                onChange={(e) => patch({ lineHeight: Number(e.target.value) / 100 })}
              />
            </div>

            <div className="field">
              <label>
                Letter spacing <span className="val">{spec.letterSpacing}%</span>
              </label>
              <input
                type="range"
                min={-10}
                max={50}
                step={1}
                value={spec.letterSpacing}
                onChange={(e) => patch({ letterSpacing: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="text-modal-preview">
            <div className={'text-preview' + (lightBg ? ' light' : '')} style={{ width: PREVIEW_W, height: PREVIEW_H }}>
              <canvas ref={canvasRef} style={{ width: PREVIEW_W, height: PREVIEW_H }} />
              {!canApply && <div className="text-preview-empty">Preview appears as you type</div>}
            </div>
            <label className="toggle-inline">
              <input type="checkbox" checked={lightBg} onChange={(e) => setLightBg(e.target.checked)} />
              Light background
            </label>
          </div>
        </div>

        <div className="modal-actions">
          <div className="modal-hint" style={{ flex: 1 }}>
            The result is placed like a tattoo image: move, scale, rotate, bend.
          </div>
          <button className="btn small ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn small primary" disabled={!canApply} onClick={handleApply}>
            {initial ? 'Apply' : 'Create tattoo'}
          </button>
        </div>
      </div>
    </div>
  );
}
