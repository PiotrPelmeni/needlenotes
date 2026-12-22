import type { SVGProps } from 'react';

/**
 * NeedleNotes monogram: two N sharing their middle stem, which is drawn as a
 * tattoo needle. The letters use currentColor,
 * so the mark follows the surrounding text colour.
 */
export function Logo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 32 32" role="img" aria-label="NeedleNotes" {...props}>
      <path d="M4 5h3.6v22H4zM24.4 5H28v22h-3.6z" fill="currentColor" />
      <path d="M4 5h3.6L17.2 27h-3.6zM14.8 5h3.6L28 27h-3.6z" fill="currentColor" />
      <path d="M14.3 2.5h3.4v20L16 29.5l-1.7-7z" fill="var(--red, #C6423C)" />
      <rect x="15.3" y="4.5" width="1.4" height="4.5" rx="0.7" fill="var(--ink-0, #0B0A0D)" />
    </svg>
  );
}
