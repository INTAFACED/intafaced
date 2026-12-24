/** The person's name at the top. Pressed, it says where their account is and lets them sign out. In a house that has neither, it is only a name. */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { ProductProps } from '../../base/house.ts';
import './me.css';

export function Me({
  name,
  known,
  leave,
  out,
}: {
  name: string | null;
  known: boolean;
  leave: ProductProps['leave'];
  out: ProductProps['out'];
}): JSX.Element | null {
  const [on, set] = useState(false),
    box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    const away = (e: PointerEvent): void => {
        if (!box.current?.contains(e.target as Node)) set(false);
      },
      key = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          set(false);
        }
      };
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', key, true);
    };
  }, [on]);
  if (!known) return null;
  if (!leave && !out) return <b>{name ?? ''}</b>;
  return (
    <div className="me" ref={box}>
      <button type="button" aria-expanded={on} onClick={() => set(!on)}>
        {name ?? 'Account'}
      </button>
      {on ? (
        <div className="me-list">
          {leave ? (
            <button type="button" onClick={() => leave({ room: 'account' })}>
              Account and security
            </button>
          ) : null}
          {out ? (
            <button
              type="button"
              onClick={() => {
                set(false);
                out();
              }}
            >
              Sign out
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
