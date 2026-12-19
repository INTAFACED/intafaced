import { useCallback, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { usePrefersReducedMotion } from '../lib/reduced-motion';
import { ArrowRight } from './icons';
import { MetalButton } from './metal-button';

function CrossfadeLabel({ text }: { text: string }) {
  const [state, setState] = useState<{ shown: string; previous: string | null }>({ shown: text, previous: null });
  if (state.shown !== text) setState({ shown: text, previous: state.shown });
  const fadeOutRef = useCallback((node: HTMLSpanElement | null) => {
    if (!node) return;
    const timer = window.setTimeout(() => setState((now) => ({ ...now, previous: null })), 320);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <span className="label-crossfade" data-swapping={state.previous !== null || undefined}>
      {state.previous !== null && (
        <span key={`${state.previous}:${state.shown}`} ref={fadeOutRef} className="label-out" aria-hidden="true">
          {state.previous}
        </span>
      )}
      <span className="label-in" key={text}>
        {text}
      </span>
    </span>
  );
}

export function HeroMetal({
  label,
  className = '',
  children,
  onPointerEnter,
  onFocus,
  ...props
}: ComponentPropsWithoutRef<'button'> & { label: string }) {
  const reducedMotion = usePrefersReducedMotion();
  const [active, setActive] = useState(true);
  const feedbackTimer = useRef<number | undefined>(undefined);
  const feedback = useCallback(() => {
    window.clearTimeout(feedbackTimer.current);
    setActive(true);
    feedbackTimer.current = window.setTimeout(() => setActive(false), 900);
  }, []);
  const mountRef = useCallback(
    (node: HTMLSpanElement | null) => {
      if (!node) return;
      feedback();
      return () => window.clearTimeout(feedbackTimer.current);
    },
    [feedback],
  );
  return (
    <span ref={mountRef} className="hero-cta">
      <MetalButton
        {...props}
        className={`outreach-primary welcome-cta ${className}`}
        metalFxClassName="invitation-metal hero-metal"
        preset="silver"
        theme="dark"
        strength={0.5}
        borderRadius={14}
        disableGlow
        paused={reducedMotion || !active}
        onPointerEnter={(event) => {
          feedback();
          onPointerEnter?.(event);
        }}
        onFocus={(event) => {
          feedback();
          onFocus?.(event);
        }}
      >
        <span className="primary-caption">
          <span className="primary-caption-current">
            <CrossfadeLabel text={label} />
          </span>
        </span>
        <span className="cta-arrow" aria-hidden="true">
          {children || <ArrowRight />}
        </span>
      </MetalButton>
    </span>
  );
}
