import type { JSX } from 'react';

export const SHUT = 'M4 4l8 8M12 4l-8 8';
export function SignPath({ d }: { d: string }): JSX.Element {
  return (
    <i className="face">
      <svg viewBox="0 0 16 16" aria-hidden>
        <path d={d} />
      </svg>
    </i>
  );
}
