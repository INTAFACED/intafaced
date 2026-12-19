import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { useEventListener, useWhenSet } from '../../shared/outside';
import { useUi } from './ui';

const STILL_MS = 100;
const WAIT_MS = 800;
const LEAST_PX = 24;
const EDGE = 2;
const SCROLLS = '.bx-body, .bx-actlist';

export function ScrollBar() {
  const ui = useUi();
  const bar = useRef<HTMLDivElement>(null);
  const of = useRef<HTMLElement | null>(null);
  const hovered = useRef(false);
  const grabbed = useRef<{ y: number; top: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const hide = () => {
    if (bar.current) bar.current.dataset.state = 'hidden';
  };
  const restAfter = (ms: number) => {
    clearTimeout(timer.current);
    if (!hovered.current && !grabbed.current) timer.current = setTimeout(hide, ms);
  };
  const draw = (): boolean => {
    const el = bar.current;
    const pane = of.current;
    const box = el?.parentElement;
    if (!el || !pane?.isConnected || !box || pane.clientHeight <= 0 || pane.scrollHeight <= pane.clientHeight) return false;
    const over = parseFloat(getComputedStyle(pane).scrollPaddingBlockStart) || 0;
    const track = pane.clientHeight - over - EDGE * 2;
    const size = Math.max(LEAST_PX, (track * pane.clientHeight) / pane.scrollHeight);
    const far = pane.scrollHeight - pane.clientHeight;
    const gone = Math.max(0, Math.min(1, pane.scrollTop / far));
    const frame = box.getBoundingClientRect();
    const seen = pane.getBoundingClientRect();
    el.style.insetBlockStart = `${seen.top - frame.top + over + EDGE + gone * (track - size)}px`;
    el.style.insetInlineEnd = `${Math.max(0, frame.right - seen.right) + EDGE}px`;
    el.style.blockSize = `${size}px`;
    return true;
  };

  useEventListener(
    document,
    'scroll',
    (e) => {
      const pane = e.target instanceof HTMLElement && e.target.matches(SCROLLS) ? e.target : null;
      if (!pane || !bar.current?.parentElement?.contains(pane)) return;
      of.current = pane;
      if (!draw()) return hide();
      bar.current.dataset.state = 'visible';
      restAfter(STILL_MS + WAIT_MS);
    },
    true,
  );
  useWhenSet(ui, () => {
    if (bar.current?.dataset.state === 'visible' && !draw()) hide();
  });

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !of.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    grabbed.current = { y: e.clientY, top: of.current.scrollTop };
  };
  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pane = of.current;
    const from = grabbed.current;
    if (!pane || !from) return;
    const room = pane.clientHeight - EDGE * 2 - e.currentTarget.offsetHeight;
    if (room > 0) pane.scrollTop = from.top + ((e.clientY - from.y) * (pane.scrollHeight - pane.clientHeight)) / room;
  };
  const letGo = () => {
    grabbed.current = null;
    restAfter(WAIT_MS);
  };

  return (
    <div
      ref={bar}
      className="bx-bar"
      data-scrollbar
      data-state="hidden"
      aria-hidden="true"
      onPointerEnter={() => {
        hovered.current = true;
        clearTimeout(timer.current);
      }}
      onPointerLeave={() => {
        hovered.current = false;
        restAfter(WAIT_MS);
      }}
      onPointerDown={down}
      onPointerMove={drag}
      onPointerUp={letGo}
      onPointerCancel={letGo}
    />
  );
}
