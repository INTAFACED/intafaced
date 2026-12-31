/**
 * The one closed trade somebody asked to live again. A door sets it, the replay room reads it, and it ends when they leave that room:
 * every other way into the room shows what it always did. It is never kept or sent anywhere from here.
 */
import type { Dec, MarketId, Time } from '../plug.ts';
import type { ReplayFrom } from '../plug/replay.ts';

export interface AskedTrade {
  readonly market: MarketId;
  readonly openedAt: Time;
  readonly closedAt: Time;
}

/** What the room is called in every search, and other words somebody may look for it with. */
export const REPLAY_TITLE = 'Your costliest ten minutes';
/** The same over an account that somebody only looks at. */
export const REPLAY_THEIRS = 'The costliest ten minutes of this account';
export const REPLAY_ALSO = 'both futures replay live it again twice what if i had done it differently worst decision mistake hyperliquid';

const MINUTE = 60_000,
  TEN = 10 * MINUTE,
  /** The one-minute prices reach a little over three days back. A door must not open on the last minutes of it. */
  REACH = 4_700 * MINUTE;

/** The account that a copy was made of, asked for from that copy. `copied` says which copy: beside another one it means nothing. */
export interface AskedSource {
  readonly from: ReplayFrom;
  readonly copied: Time;
}

let trade: AskedTrade | null = null;
let source: AskedSource | null = null;
const heard = new Set<() => void>();
/** One at a time: whoever asks for the one no longer asks for the other. */
const put = (nextTrade: AskedTrade | null, nextSource: AskedSource | null): void => {
  if (nextTrade === trade && nextSource === source) return;
  trade = nextTrade;
  source = nextSource;
  for (const f of heard) f();
};
export const askReplay = ({ market, openedAt, closedAt }: AskedTrade): void => put({ market, openedAt, closedAt }, null);
export const askSource = (asked: AskedSource): void => put(null, asked);
export const endReplay = (): void => put(null, null);
export const askedReplay = (): AskedTrade | null => trade;
export const askedSource = (): AskedSource | null => source;
export const watchAskedReplay = (f: () => void): (() => void) => {
  heard.add(f);
  return () => void heard.delete(f);
};

/**
 * From when a closed trade that lost can be lived again. Null: never. It has to be open at a full minute, and ten minutes of prices have to have passed
 * after that one, also when the trade ended inside them.
 */
export function replayFrom(t: AskedTrade & { readonly result: Dec }, now: number): number | null {
  const first = Math.floor(t.openedAt / MINUTE) * MINUTE + MINUTE;
  if (!t.result.startsWith('-') || !/[1-9]/.test(t.result) || !/^(?:[a-z][a-z0-9]{0,9}:)?[^:]+-PERP$/.test(t.market)) return null;
  if (first > t.closedAt || first < now - REACH) return null;
  return first + TEN;
}
