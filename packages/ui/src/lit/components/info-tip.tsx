import * as React from 'react';
import { clsx } from 'clsx';

export type InfoTipProps = {
  text: string;
  label: string;
  side?: 'below' | 'end';
  className?: string;
  'data-testid'?: string;
};

type BubbleSide = 'below' | 'end';
type BubbleSpan = { left: number; right: number };
type BubblePlacement = { side: BubbleSide; nudgePx: number };

const SCREEN_EDGE_GAP_PX = 8;

function placeBubble(side: BubbleSide, screenWidth: number, landsAt: (side: BubbleSide) => BubbleSpan): BubblePlacement {
  const min = SCREEN_EDGE_GAP_PX;
  const max = screenWidth - SCREEN_EDGE_GAP_PX;
  const fits = (span: BubbleSpan) => span.left >= min && span.right <= max;
  const placed: BubbleSide = side === 'end' && !fits(landsAt('end')) ? 'below' : side;
  const span = landsAt(placed);
  const nudgePx = span.left < min ? min - span.left : span.right > max ? max - span.right : 0;
  return { side: placed, nudgePx: Math.round(nudgePx) };
}

function keepBubbleOnScreen(bubble: HTMLSpanElement | null, side: BubbleSide): void {
  const tip = bubble?.parentElement;
  if (!bubble || !tip) return;
  const placed = placeBubble(side, document.documentElement.clientWidth, (tried) => {
    tip.dataset.side = tried;
    bubble.style.setProperty('--tip-nudge', '0px');
    return bubble.getBoundingClientRect();
  });
  tip.dataset.side = placed.side;
  bubble.style.setProperty('--tip-nudge', `${placed.nudgePx}px`);
}

export function InfoTip({ text, label, side = 'below', className, 'data-testid': testId }: InfoTipProps) {
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const pinned = React.useRef(false);
  const close = () => {
    pinned.current = false;
    setOpen(false);
  };
  return (
    <span className={clsx('lit-tip', className)} data-side={side} data-open={open || undefined}>
      <button
        type="button"
        className="lit-tip__button"
        data-testid={testId}
        aria-label={label}
        aria-describedby={`${id}-text`}
        aria-expanded={open}
        onClick={() => {
          pinned.current = !pinned.current;
          setOpen(pinned.current);
        }}
        onFocus={() => setOpen(true)}
        onBlur={close}
        onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && !pinned.current && setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.stopPropagation();
            close();
          }
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
      </button>
      {open ? (
        <span ref={(bubble) => keepBubbleOnScreen(bubble, side)} className="lit-tip__bubble" aria-hidden="true">
          {text}
        </span>
      ) : null}
      <span id={`${id}-text`} className="lit-sr">
        {text}
      </span>
    </span>
  );
}
