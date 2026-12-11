import type { ReactNode } from 'react';
import { Icon } from './icon.js';

/** A text door: where a key would be one too many. A link when it has an address, else a button. */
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
