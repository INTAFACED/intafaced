/** Whether people can pay each other here, and what waits for an answer: what every room needs to know of it, without the form and its review. */
import { useContext, useRef } from 'react';
import type { Plug } from '../../plug.ts';
import type { Pay, PayItem } from '../../plug/pay.ts';
import { useOn } from '../columns/kept.ts';
import { HouseIs, useKnown, usePlug, useSomeRead } from '../columns/kit.tsx';
import { tellLine } from './tells-line.ts';
import { needsMe } from './words.ts';

/** Null: its service doesn't run, and every screen is complete without it. */
export function usePay(): Pay | null {
  const pay = usePlug().pay;
  return useKnown(pay?.here) ? pay! : null;
}
/** On the phone every "Pay" begins in one place: names, links and the scanner for a shop's code. Null: that room doesn't run, and the form does it. */
export function usePayRoom(): (() => void) | null {
  const { leave } = useContext(HouseIs),
    runs = useKnown(usePlug().more?.rooms)?.some((one) => one.name === 'pay');
  return runs && leave ? () => leave({ room: 'more', part: 'pay' }) : null;
}
/** What is no name goes on to the line of that room, which reads it. Null: the room doesn't run. */
export function useTellsRoom(): ((text: string) => void) | null {
  const room = usePayRoom();
  return (
    room &&
    ((text) => {
      tellLine(text);
      room();
    })
  );
}
/** What asks for an answer of theirs, what a freeze kept back, and what was pressed here and never sent. */
export function useAsksMe(): readonly PayItem[] {
  const pay = usePlug().pay,
    asked = useSomeRead(pay?.items).filter((x) => needsMe(x) || x.state === 'not paid');
  return [...asked, ...useSomeRead(pay?.elsewhere).filter((x) => x.cut)];
}
/**
 * Opens a link that came as soon as it is read, and puts it away once they close its page. A used one is shown once. It never collects by itself.
 * `under`: the door lies over the page. Whoever comes through it finds the link open behind it, so it waits until the door has gone.
 */
export function useCollects(plug: Plug, stands: boolean, under: boolean, open: () => void): void {
  const came = useKnown(plug.pay?.came) ?? null,
    was = useRef(false);
  useOn([came === null, under], () => {
    if (came && !under && !stands) open();
  });
  const over = stands && !!came?.over;
  useOn([over, plug], () => {
    if (over) plug.pay?.shown();
  });
  useOn([stands, plug], () => {
    if (was.current && !stands) plug.pay?.forget();
    was.current = stands;
  });
}
