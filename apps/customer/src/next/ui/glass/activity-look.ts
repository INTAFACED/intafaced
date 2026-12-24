/** What the Activity room is looking at. The calendar, the list and the best and worst share it, so that a press in one of them answers in all. */
import { dateWords } from '../columns/locale.ts';
import { createContext, useContext } from 'react';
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
export interface Room {
  look: Look;
  put(part: Partial<Look>): void;
  lit: Lit | null;
  light(l: Lit | null): void;
}
export const RoomIs = createContext<Room>(null as never);
export const useRoom = (): Room => useContext(RoomIs);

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
  target: 'its target',
  stop: 'its stop',
  'by hand': 'by hand',
  liquidation: 'liquidated',
  unknown: 'ending not known',
};
export const together = (all: readonly Trade[]): Dec => add('0', ...all.map((t) => t.result));
