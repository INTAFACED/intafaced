import type { ReactNode } from 'react';
import { Icon } from './icon.js';

export function Door({ children, href, onPress }: { children: ReactNode; href?: string; onPress?: () => void }) {
  const inside = (
    <>
      {children}
      <Icon name="chev" small />
    </>
  );
  return href ? (
    <a className="app-door" href={href}>
      {inside}
    </a>
  ) : (
    <button type="button" className="app-door" onClick={onPress}>
      {inside}
    </button>
  );
}
