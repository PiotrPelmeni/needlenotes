import { useState, type ReactNode } from 'react';

const STORAGE_KEY = 'tp.openSections';
const DEFAULT_OPEN = new Set(['transform']);

function readOpen(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return new Set(JSON.parse(raw) as string[]);
  } catch {
    // ignore unavailable/corrupt storage
  }
  return new Set(DEFAULT_OPEN);
}

function writeOpen(id: string, open: boolean) {
  const set = readOpen();
  if (open) set.add(id);
  else set.delete(id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // ignore
  }
}

interface SectionProps {
  /** Stable id; the open/closed state is remembered per id across tattoos and reloads. */
  id: string;
  title: string;
  /** Shows a dot in the header — the section differs from its defaults. */
  modified?: boolean;
  /** Offered as "Reset" in the header while `modified`. */
  onReset?: () => void;
  /** With `onEnabledChange`: an on/off switch in the header; the body is only shown while on. */
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  switchTitle?: string;
  /** Explanatory text behind an ⓘ in the header instead of a paragraph in the body. */
  info?: string;
  children: ReactNode;
}

export function Section({ id, title, modified, onReset, enabled, onEnabledChange, switchTitle, info, children }: SectionProps) {
  const [open, setOpenState] = useState(() => readOpen().has(id));
  const hasSwitch = onEnabledChange !== undefined;
  const off = hasSwitch && !enabled;
  const expanded = open && !off;

  function setOpen(next: boolean) {
    setOpenState(next);
    writeOpen(id, next);
  }

  return (
    <section className={'section' + (expanded ? ' open' : '') + (off ? ' off' : '')}>
      <div className="section-head">
        <button
          className="section-toggle"
          aria-expanded={expanded}
          disabled={off}
          onClick={() => setOpen(!open)}
        >
          <svg className="i chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M9 6l6 6-6 6" />
          </svg>
          <span className="section-title">{title}</span>
          {modified && <span className="mod-dot" title="Changed" />}
        </button>
        {info && (
          <span className="info-tip" tabIndex={0} role="note" aria-label={info}>
            i<span className="info-bubble" aria-hidden="true">{info}</span>
          </span>
        )}
        {modified && onReset && (
          <button className="section-reset" title={`Reset ${title}`} onClick={onReset}>
            Reset
          </button>
        )}
        {hasSwitch && (
          <label className="switch" title={switchTitle ?? `${title} on/off`}>
            <input
              type="checkbox"
              checked={!!enabled}
              aria-label={`${title} on/off`}
              onChange={(e) => {
                onEnabledChange(e.target.checked);
                if (e.target.checked) setOpen(true);
              }}
            />
            <span className="track" />
          </label>
        )}
      </div>
      {expanded && <div className="section-body">{children}</div>}
    </section>
  );
}
