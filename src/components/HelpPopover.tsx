import { useCallback, useRef, useState } from 'react';
import { IconHelp } from '@/components/icons';
import { useDismiss } from '@/components/useDismiss';

const ROWS: [string, string][] = [
  ['Drag tattoo', 'Move'],
  ['Corner handle', 'Scale'],
  ['Top handle', 'Rotate'],
  ['Mouse wheel', 'Zoom (when enabled)'],
  ['Two fingers', 'Zoom / rotate'],
  ['Arrow keys', 'Move by 1 px (Shift: 10 px)'],
  ['Del / ⌫', 'Delete selected tattoo'],
  ['Ctrl + Z', 'Undo'],
  ['Ctrl + Y', 'Redo'],
  ['Double-click a layer', 'Rename']
];

export function HelpPopover() {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, [wrapRef], close);

  return (
    <div className="popover-anchor" ref={wrapRef}>
      <button
        className={'btn icon' + (open ? ' active' : '')}
        aria-label="Controls & shortcuts"
        aria-expanded={open}
        title="Controls & shortcuts"
        onClick={() => setOpen((o) => !o)}
      >
        <IconHelp />
      </button>
      {open && (
        <div className="popover help-popover" role="dialog" aria-label="Controls & shortcuts">
          <div className="section-label">Controls</div>
          <dl>
            {ROWS.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}
