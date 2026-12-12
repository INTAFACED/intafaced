import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

export function DeadEnd({
  title,
  icon = 'clock',
  children,
  keys,
  headingLevel = 2,
}: {
  title: ReactNode;
  icon?: IconName;
  children?: ReactNode;
  keys?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  return (
    <div className="app-deadend">
      <span className="app-deadend__mark" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <Heading className="app-title">{title}</Heading>
      {children}
      {keys !== undefined && <div className="app-keys">{keys}</div>}
    </div>
  );
}
