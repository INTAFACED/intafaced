import type { ReactNode } from 'react';
import { betaDropsLink } from '../../app/beta-links';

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
