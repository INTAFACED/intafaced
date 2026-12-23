import { useId, useRef, type SyntheticEvent } from 'react';
import { Button } from '@intafaced/ui/lit';
import { practiceCopy } from './practice-copy';
import { usePractice } from './practice';
import './practice.css';

const GAP_PX = 6;
const EDGE_PX = 8;

/** "Practice" beside a balance or an order, and nothing at all when the venue's money is not practice money. */
export function PracticeMark() {
  return usePractice() ? (
    <>
      {' '}
      <Mark />
    </>
  ) : null;
}

function Mark() {
  const { t } = practiceCopy.useCopy();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  const pinned = useRef(false);

  // The top layer, so a panel that clips what runs past its edge never clips the sentence.
  const show = (open: boolean) => {
    const tip = bubble.current;
    if (!open) pinned.current = false;
    if (!tip?.showPopover || tip.matches(':popover-open') === open) return;
    if (!open) return tip.hidePopover();
    tip.showPopover();
    const at = button.current!.getBoundingClientRect();
    const { width, height } = tip.getBoundingClientRect();
    const below = at.bottom + GAP_PX;
    const top = below + height > innerHeight - EDGE_PX ? at.top - GAP_PX - height : below;
    tip.style.top = `${top}px`;
    tip.style.left = `${Math.max(EDGE_PX, Math.min(at.left, innerWidth - EDGE_PX - width))}px`;
  };
  const press = (e: SyntheticEvent) => {
    e.stopPropagation();
    const pin = !pinned.current;
    show(pin);
    pinned.current = pin;
  };

  return (
    <span className="practice-mark" data-practice="">
      <Button
        ref={button}
        tone="bare"
        className="practice-key"
        aria-describedby={id}
        onClick={press}
        onFocus={() => show(true)}
        onBlur={() => show(false)}
        onPointerEnter={(e) => e.pointerType === 'mouse' && show(true)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && !pinned.current && show(false)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || !bubble.current?.matches(':popover-open')) return;
          e.stopPropagation();
          show(false);
        }}
      >
        <span className="practice">{t('word')}</span>
      </Button>
      <span ref={bubble} id={id} popover="manual" className="practice__means">
        {t('means')}
      </span>
    </span>
  );
}
