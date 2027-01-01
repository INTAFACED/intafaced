/** What the Activity room is looking at. The calendar, the list and the best and worst share it, so that a press in one of them answers in all. */
import { dateWords } from '../columns/locale.ts';
import { createContext, useContext, useSyncExternalStore } from 'react';
import { add } from '../../base/dec.ts';
import type { Dec, MarketId, Trade } from '../../plug.ts';

export type Kind = 'all' | 'trades' | 'money' | 'funding';
/** `span`: a day or a week. `open`: the line that stands open, by its own id or by the id of the trade that it ended. */
export interface Look {
  span: { from: number; to: number; name: string } | null;
  market: MarketId | null;
  kind: Kind;
  text: string;
  open: string | null;
}
export const NOTHING: Look = { span: null, market: null, kind: 'all', text: '', open: null };
/** `lit`: trades that shine in the calendar while the hand rests on what they are part of. */
export interface Lit {
  key: string;
  ids: ReadonlySet<string>;
}
/** So long the hand rests on a line before its trade shines, in ms. */
const RESTS = 90;
/**
 * It stands beside the room's state, so only what begins or stops to shine is drawn again, and never the room. It turns when the hand has come to
 * rest: over a hundred lines that pass under it, all the days would be drawn again at each one, and the list would stutter.
 */
export interface Lamp {
  read(): Lit | null;
  watch(onChange: () => void): () => void;
  /** `now`: for the keyboard, which means the line it goes to. */
  light(l: Lit | null, now?: boolean): void;
}
export function openLamp(): Lamp {
  let is: Lit | null = null,
    soon: ReturnType<typeof setTimeout> | undefined;
  const watchers = new Set<() => void>();
  const turn = (to: Lit | null): void => {
    if (to === is) return;
    is = to;
    for (const f of watchers) f();
  };
  return {
    read: () => is,
    watch(onChange) {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
    light(l, now) {
      clearTimeout(soon);
      if (now) turn(l);
      else soon = setTimeout(turn, RESTS, l);
    },
  };
}
export interface Room {
  look: Look;
  put(part: Partial<Look>): void;
  lamp: Lamp;
}
export const RoomIs = createContext<Room>(null as never);
export const useRoom = (): Room => useContext(RoomIs);
/** What the lamp says to one part of the room. That part is drawn again only when its own answer is another one. */
export function useLamp<T>(of: (lit: Lit | null) => T): T {
  const { lamp } = useRoom();
  return useSyncExternalStore(lamp.watch, () => of(lamp.read()));
}

export const plusDays = (at: number, n: number): number => {
  const d = new Date(at);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
export const midnight = (at: number): number => {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
export const monday = (at: number): number => plusDays(midnight(at), -((new Date(at).getDay() + 6) % 7));
export const keyDay = (at: number): string => new Date(at).toDateString();
/** "Saturday 5 December", or "Today". */
export const longDay = (at: number): string => {
  const n = midnight(Date.now());
  return keyDay(at) === keyDay(n)
    ? 'Today'
    : keyDay(at) === keyDay(plusDays(n, -1))
      ? 'Yesterday'
      : dateWords(at, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
};
export const daySpan = (at: number): NonNullable<Look['span']> => ({
  from: midnight(at),
  to: plusDays(midnight(at), 1),
  name: longDay(at),
});

export const ENDED: Record<Trade['ended'], string> = {
  target: 'take profit',
  stop: 'stop loss',
  'by hand': 'by hand',
  liquidation: 'liquidated',
  unknown: 'ending not known',
};
export const together = (all: readonly Trade[]): Dec => add('0', ...all.map((t) => t.result));
/** How far back the room goes. The trades are read before the days, and already tell: so it never opens on other weeks than it stays on. */
export const beganAt = (days: readonly { at: number }[] | null, trades: readonly { closedAt: number }[] | null): number =>
  days?.[0]?.at ?? trades?.reduce((first, t) => Math.min(first, t.closedAt), Date.now()) ?? Date.now();
