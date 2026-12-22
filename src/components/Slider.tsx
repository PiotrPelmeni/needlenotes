import { useId } from 'react';

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  /** Shown on the right; defaults to the plain value. */
  display?: string;
  onChange: (value: number) => void;
  /** After a drag or key press ends — typically pushHistory(). */
  onCommit?: () => void;
  /** When given, a double-click on the label or the slider resets to it. */
  defaultValue?: number;
  title?: string;
}

/** One compact row: label · slider · value. */
export function Slider({ label, value, min, max, step = 1, display, onChange, onCommit, defaultValue, title }: SliderProps) {
  const id = useId();
  const canReset = defaultValue !== undefined;

  function reset() {
    if (!canReset || value === defaultValue) return;
    onChange(defaultValue);
    onCommit?.();
  }

  const tip = [title, canReset ? 'Double-click to reset' : ''].filter(Boolean).join(' · ') || undefined;

  return (
    <div className={'slider-row' + (canReset && value !== defaultValue ? ' changed' : '')}>
      <label htmlFor={id} title={tip} onDoubleClick={reset}>
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.max(min, Math.min(max, value))}
        title={tip}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={() => onCommit?.()}
        onKeyUp={(e) => {
          if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End' || e.key.startsWith('Page')) onCommit?.();
        }}
        onDoubleClick={reset}
      />
      <span className="val">{display ?? value}</span>
    </div>
  );
}
