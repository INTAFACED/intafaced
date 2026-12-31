/**
 * What a room shows first that anybody may read, such as the candles of its chart. A hidden room asks for nothing, so its chart would begin to ask only once
 * somebody opened it. Its component says here what it will need. A room that stands asks by itself, and is taken off the list in the same commit.
 */
import { useLayoutEffect } from 'react';
import type { Live, Plug } from '../plug.ts';

/** The rooms are built one after the other, and what they ask for goes out together. */
const TOGETHER_MS = 400;
/** Nobody waits for it, so it isn't waited for either. */
const MOST_MS = 6_000;

const wanted = new Set<Live<unknown>>();
let soon: ReturnType<typeof setTimeout> | null = null;

/** Listens until the answer is here, and no longer. Who keeps it is up to whoever read it (`live/candles-kept.ts`). */
function ask(feed: Live<unknown>, refresh = false): void {
  const waiting = () => {
    const { is } = feed.read();
    return is === 'loading' || (refresh && is === 'old');
  };
  if (!waiting()) return;
  let off: (() => void) | null = null;
  const end = (): void => {
      clearTimeout(late);
      off?.();
      off = null;
    },
    late = setTimeout(end, MOST_MS),
    look = (): void => {
      if (!waiting()) end();
    };
  off = feed.watch(look);
  look();
}
function askAll(): void {
  soon = null;
  const all = [...wanted];
  wanted.clear();
  for (const feed of all) ask(feed);
}

/** Only for what anybody may read: an answer about somebody's own account is never asked for before they look, or have their hand on the way there. */
export function useAskAhead(feed: Live<unknown>): void {
  if (feed.read().is === 'loading' && !wanted.has(feed)) {
    wanted.add(feed);
    soon ??= setTimeout(askAll, TOGETHER_MS);
  }
  // Effects run only where somebody sees the room.
  useLayoutEffect(() => {
    wanted.delete(feed);
  }, [feed]);
}

let atHand: { plug: Plug; wants(): readonly Live<unknown>[] } | null = null;
/**
 * What the hidden desk shows beside its first things, such as its small charts: too much to ask for everybody who only sits on Home, so it waits for a hand
 * on the way there. `wants` is worked out only then, because a hidden room doesn't hear of prices that came after it was built. Only what anybody may read.
 */
export function useAskAtHand(plug: Plug, wants: () => readonly Live<unknown>[]): void {
  atHand = { plug, wants };
}
/** A hand rests on the way to the desk, or presses it. A desk that was built for somebody else is not asked. */
export function askDesk(plug: Plug): void {
  if (atHand?.plug === plug) for (const feed of atHand.wants()) askNow(feed);
}

/** For a press that opens a chart: ask while the page is drawn. On reload, also refresh candles kept from the last visit. */
export function askNow(feed: Live<unknown> | undefined, refresh = false): void {
  if (feed) ask(feed, refresh);
}

/** A hand rests on Money, or a finger is on it: what that room shows first is asked for now, and not only once it stands there without it. */
export function askMoney(plug: Plug): void {
  const { money } = plug;
  for (const feed of [
    money?.statements,
    money?.activity({ what: 'money' }),
    money?.ways,
    money?.people,
    plug.bills,
    plug.safeMoney?.status,
  ])
    askNow(feed);
}
