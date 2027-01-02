/** Shared room header on the phone: one figure lying on the liquid. */
import type { JSX, ReactNode } from 'react';
import { Feedback } from '../../base/feedback.tsx';

export const Lead = ({
  label,
  figure,
  aside,
  children,
}: {
  label: ReactNode;
  figure: ReactNode;
  /** At the right of the label: how far back the room looks. */ aside?: ReactNode;
  children?: ReactNode;
}): JSX.Element => (
  <header className="lead-in">
    <h1>{label}</h1>
    <Feedback />
    {aside}
    <strong>{figure}</strong>
    <p>{children}</p>
  </header>
);
