/** Shared room header on the phone: one figure lying on the liquid. */
import type { JSX, ReactNode } from 'react';

export const Lead = ({
  label,
  figure,
  aside,
  small,
  children,
}: {
  label: ReactNode;
  figure: ReactNode;
  /** At the right of the label: how far back the room looks. */ aside?: ReactNode;
  /** Another figure leads the room. */ small?: boolean;
  children?: ReactNode;
}): JSX.Element => (
  <header className={small ? 'lead-in second' : 'lead-in'}>
    {small ? <h2>{label}</h2> : <h1>{label}</h1>}
    {aside}
    <strong>{figure}</strong>
    <p>{children}</p>
  </header>
);
