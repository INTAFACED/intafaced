/** What this is, for somebody who has never seen it: our name and one quiet line. It goes once they are in. */
import type { JSX } from 'react';
import { NAME } from '../../base/card/mark.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import './what.css';

export function What(): JSX.Element | null {
  const who = useKnown(usePlug().who);
  if (who?.as !== 'visitor') return null;
  return (
    <p className="ft-what">
      <svg viewBox="0 0 2730 200" role="img" aria-label="INTAFACED">
        <path d={NAME} fill="currentColor" />
      </svg>
      <span>Trade crypto, stocks and metals from your own wallet</span>
    </p>
  );
}
