import { useCallback, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { usePrefersReducedMotion } from '../lib/reduced-motion';
import { ArrowRight } from './icons';
import { MetalButton } from './metal-button';

export function PrimaryMetal({
  label,
  busyLabel = 'Saving…',
  busy = false,
  className = '',
  disabled,
  children,
  onPointerEnter,
  onFocus,
  ...props
}: ComponentPropsWithoutRef<'button'> & {
  label: string;
  busy?: boolean;
  busyLabel?: string;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const [active, setActive] = useState(true);
  const feedbackTimer = useRef<number | undefined>(undefined);
  const feedback = useCallback(() => {
    window.clearTimeout(feedbackTimer.current);
    setActive(true);
    feedbackTimer.current = window.setTimeout(() => setActive(false), 700);
  }, []);
  const mountRef = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      feedback();
      return () => window.clearTimeout(feedbackTimer.current);
    },
    [feedback],
  );
  return (
    <MetalButton
      ref={mountRef}
      {...props}
      className={`outreach-primary ${className}`}
      metalFxClassName="invitation-metal"
      preset="silver"
      theme="dark"
      strength={0.35}
      borderRadius={10}
      disableGlow
      paused={reducedMotion || busy || disabled || !active}
      onPointerEnter={(event) => {
        feedback();
        onPointerEnter?.(event);
      }}
      onFocus={(event) => {
        feedback();
        onFocus?.(event);
      }}
      disabled={busy || disabled}
    >
      <span className="primary-caption">
        <span className="primary-caption-reserve" aria-hidden="true">
          {label}
        </span>
        <span className="primary-caption-reserve" aria-hidden="true">
          {busyLabel}
        </span>
        <span className="primary-caption-current">{busy ? busyLabel : label}</span>
      </span>
      <span aria-hidden="true">{children || <ArrowRight />}</span>
    </MetalButton>
  );
}
