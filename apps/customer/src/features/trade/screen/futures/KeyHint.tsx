import { useRef, type ReactNode, type RefObject } from 'react';
import { useEventListener } from '../../../../shared/outside';

const GAP_PX = 6;
const EDGE_PX = 8;
const page = typeof document === 'undefined' ? null : document;
const room = typeof window === 'undefined' ? null : window;

export function KeyHint({
  anchor,
  tone,
  testId,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  tone?: 'warn';
  testId: string;
  children: ReactNode;
}) {
  const own = useRef<HTMLDivElement | null>(null);
  const place = () => {
    const el = own.current;
    const by = anchor.current;
    if (!el?.isConnected || !by) return;
    if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) el.showPopover();
    const at = by.getBoundingClientRect();
    const size = el.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const within = (value: number, length: number, whole: number) => Math.max(EDGE_PX, Math.min(value, whole - length - EDGE_PX));
    const over = at.top - GAP_PX - size.height;
    el.style.left = `${Math.round(within(at.right - size.width, size.width, clientWidth))}px`;
    el.style.top = `${Math.round(over >= EDGE_PX ? over : within(at.bottom + GAP_PX, size.height, clientHeight))}px`;
  };
  useEventListener(page, 'scroll', place, { capture: true, passive: true });
  useEventListener(room, 'resize', place);
  return (
    <div
      ref={(el) => {
        own.current = el;
        place();
      }}
      popover="manual"
      className="pd-key-hint"
      data-tone={tone}
      data-testid={testId}
    >
      {children}
    </div>
  );
}
