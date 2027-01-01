/** An alert on what was pressed on the chart: a study, or a line somebody drew. */
import { useLayoutEffect, useRef, useState } from 'react';
import type { Market } from '../../../plug';
import { goesSays } from '../../../base/alerts';
import { roomOf } from '../../../base/size';
import { Condition } from '../../alerts/Condition';
import { onLine, onStudy } from '../../alerts/draft';
import type { Drawing } from './drawings';
import type { Used } from './studies';
import { useShell, usePlug } from '../core';
import '../parts/condition-desk.css';

export interface AskedAlert {
  readonly x: number;
  readonly y: number;
  readonly on:
    { readonly study: Used } | { readonly line: Drawing; /** On a chart whose prices stand by their share. */ readonly log: boolean };
  /** The timeframe of the chart. */
  readonly step: string;
}
export function AskAlert({ x, y, on, step, m, close }: AskedAlert & { m: Market; close: () => void }) {
  const plug = usePlug(),
    { tell } = useShell(),
    ref = useRef<HTMLDivElement>(null),
    [first] = useState(() => ('study' in on ? onStudy(on.study, step) : onLine(on.line.at, step, on.log)));
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover();
    const place = (): void => {
      const room = roomOf(el.ownerDocument.defaultView!);
      el.style.left = Math.max(4, Math.min(x, room.w - el.offsetWidth - 4)) + 'px';
      el.style.top = Math.max(4, Math.min(y, room.h - el.offsetHeight - 4)) + 'px';
    };
    place();
    el.querySelector<HTMLElement>('[data-start], select')?.focus({ preventScroll: true });
    // An order that gets ready makes it longer: it stays in the window.
    const grows = new ResizeObserver(place);
    grows.observe(el);
    return () => grows.disconnect();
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
        waits={(words) => {
          close();
          tell(words, true);
        }}
        done={(a) => {
          close();
          tell(`Alert set: ${m.base} ${a.on ? goesSays(a.on, true) : `at ${a.price}`}`, true);
        }}
      />
    </div>
  );
}
