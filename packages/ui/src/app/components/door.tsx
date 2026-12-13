import { useId, type ReactNode } from 'react';
import { Icon } from './icon.js';
import { linkPress } from './link-press.js';

export function Door({
  children,
  href,
  onPress,
  disabled = false,
  waiting,
}: {
  children: ReactNode;
  href?: string;
  onPress?: () => void;
  disabled?: boolean;
  waiting?: string | undefined;
}) {
  const id = useId();
  if (waiting !== undefined)
    return (
      <button
        type="button"
        className="app-door app-door--waiting"
        aria-disabled="true"
        aria-label={typeof children === 'string' ? children : undefined}
        aria-describedby={id}
      >
        <span id={id}>{waiting}</span>
      </button>
    );
  const inside = (
    <>
      {children}
      <Icon name="chev" small />
    </>
  );
  return href ? (
    <a className="app-door" href={href} onClick={linkPress(onPress)}>
      {inside}
    </a>
  ) : (
    <button type="button" className="app-door" aria-disabled={disabled || undefined} onClick={disabled ? undefined : onPress}>
      {inside}
    </button>
  );
}
