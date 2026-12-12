import type { ReactNode } from 'react';
import { Icon } from './icon.js';

export function Door({
  children,
  href,
  onPress,
  disabled = false,
}: {
  children: ReactNode;
  href?: string;
  onPress?: () => void;
  disabled?: boolean;
}) {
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
    <button type="button" className="app-door" aria-disabled={disabled || undefined} onClick={disabled ? undefined : onPress}>
      {inside}
    </button>
  );
}
