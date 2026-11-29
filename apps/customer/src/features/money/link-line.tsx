import type { ReactNode } from 'react';
import { betaDropsLink } from '../../app/beta-links';

/**
 * A line that is a way into another room: the link, then a few words on what is there. Where the beta's build drops the
 * link (the room is not in this beta; app/beta-links.ts), the whole line goes with it, so its words never stand alone
 * under the tabs as if they were a tab's caption.
 */
export function LinkLine({
  href,
  label,
  hint,
  className = 'lt-muted',
}: {
  href: string;
  label: ReactNode;
  hint: ReactNode;
  className?: string;
}) {
  if (betaDropsLink(href)) return null;
  return (
    <p className={className}>
      <a className="lt-link" href={href}>
        {label}
      </a>{' '}
      {hint}
    </p>
  );
}
