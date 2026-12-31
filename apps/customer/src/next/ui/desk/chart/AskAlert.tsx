/** An alert on what was pressed on the chart: a study, or a line somebody drew. */
import { useLayoutEffect, useRef } from 'react';
import type { Market } from '../../../plug';
import { roomOf } from '../../../base/size';
import { Condition } from '../../alerts/Condition';
import type { Draft } from '../../alerts/draft';
import { useShell, usePlug } from '../core';

export interface AskedAlert {
  readonly x: number;
  readonly y: number;
  readonly first: Draft;
}
export function AskAlert({ x, y, first, m, close }: AskedAlert & { m: Market; close: () => void }) {
  const plug = usePlug(),
    { tell } = useShell(),
    ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover();
    const room = roomOf(el.ownerDocument.defaultView!);
    el.style.left = Math.max(4, Math.min(x, room.w - el.offsetWidth - 6)) + 'px';
    el.style.top = Math.max(4, Math.min(y, room.h - el.offsetHeight - 6)) + 'px';
    el.querySelector<HTMLElement>('[data-start], select')?.focus({ preventScroll: true });
  }, [x, y]);
  return (
    <div
      ref={ref}
      popover="auto"
      role="dialog"
      aria-label={`An alert on ${m.base}`}
      className="floating pop askAlert"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      onToggle={(e) => {
        if (e.newState === 'closed') close();
      }}
    >
      <Condition
        plug={plug}
        market={m}
        first={first}
        close={close}
        done={(a) => {
          close();
          tell(`Alert set: ${m.base} ${a.on?.says ?? `at ${a.price}`}`, true);
        }}
      />
    </div>
  );
}
