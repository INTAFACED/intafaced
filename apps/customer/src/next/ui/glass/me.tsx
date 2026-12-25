/**
 * The person's name at the top, with a quiet sign when something new happened. Pressed, it opens their account. Where the account can't be read, it says where
 * it is and lets them sign out; in a house that has neither, it is only a name.
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { ProductProps } from '../../base/house.ts';
import { chosenName } from '../../base/named.ts';
import { Eye } from '../you/eye.tsx';
import { NewMark } from '../you/news.tsx';
import '../you/you.css';
import './me.css';

export function Me({
  name,
  known,
  leave,
  out,
  account,
}: {
  name: string | null;
  known: boolean;
  leave: ProductProps['leave'];
  out: ProductProps['out'];
  /** Opens the account in this product, where it can be read. */ account?: (() => void) | null;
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
  const called = chosenName(name) ?? 'Your account';
  if (account)
    return (
      <div className="me">
        <Eye />
        <button type="button" onClick={account}>
          <span className="me-name">{called}</span>
          <NewMark />
        </button>
      </div>
    );
  if (!leave && !out) return <b>{name ? called : ''}</b>;
  return (
    <div className="me" ref={box}>
      <button type="button" aria-expanded={on} onClick={() => set(!on)}>
        {called}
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
