/** Who practises on the past, and where that stands. The desk of now needs no more of it than this. */
import { createContext, useContext, type ComponentType } from 'react';
import type { MarketId, Plug, Time } from '../../../plug.ts';
import { Slot } from '../chart/loop.ts';
import type { Interval } from '../chart/steps.ts';
import type { PastDesk } from './past-plug.ts';

/** They pressed a candle: the last one that may be seen. `at` is when it closed. */
export interface FromHere {
  readonly market: MarketId;
  readonly iv: Interval;
  readonly at: Time;
}
/** `open`: the desk of that moment stands. Shut, it waits as it was left, until they go on or the page is closed. */
export interface PastAsked {
  readonly from: FromHere;
  readonly open: boolean;
}
export const pastAsked = new Slot<PastAsked | null>(null);
export const replayFrom = (from: FromHere): void => pastAsked.set({ from, open: true });
export const backToNow = (): void => {
  const was = pastAsked.read();
  if (was) pastAsked.set({ ...was, open: false });
};
export const goOn = (): void => {
  const was = pastAsked.read();
  if (was) pastAsked.set({ ...was, open: true });
};

export interface PastShown {
  readonly desk: PastDesk;
  /** The desk of now, for the one thing it must still say here: that a real trade is open. */
  readonly real: Plug;
  readonly from: FromHere;
  readonly Bar: ComponentType<{ now: PastShown }>;
}
export const PastContext = createContext<PastShown | null>(null);
export const usePast = (): PastShown | null => useContext(PastContext);
