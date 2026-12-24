import { askedNow } from './asked-now';

/** An exit as it was typed: a price, a percent away from the entry, or for a target a multiple of what the stop loses. */
export interface AskedExit {
  readonly unit: 'price' | 'percent' | 'r';
  readonly text: string;
}
export type HeldLeg = { readonly symbol: string; readonly side: 'long' | 'short' };

/**
 * `wait` is the waiting order an ask came from. It counts as answered only once the person answered a review they could read.
 * `byKey`: Enter on a typed line asked for it, so its review is ready for the next Enter.
 */
export type DeskAsk = { wait?: string; byKey?: true } & Ask;
type Ask =
  | {
      kind: 'order';
      symbol: string;
      side: 'buy' | 'sell';
      size?: string;
      value?: string;
      price?: string;
      /** The most it may lose at its stop, fees included. The ticket works the size out from it. */
      risk?: string;
      stop?: AskedExit;
      target?: AskedExit;
      /** The size follows from `risk` at `price`, the worst price it may fill at, and the order never goes without this stop. */
      take?: { risk: string; stop: string; target: string | null };
    }
  /**
   * `held`: what the position was when this was agreed, for a close that waited. It never closes more than that percent of it.
   * `size`: an amount in coins instead of a percent. It never closes more than that, nor more than is held.
   */
  | ({ kind: 'close'; symbol: string; side?: 'long' | 'short' } & (
      { percent: number; held?: string; size?: undefined } | { size: string; percent?: undefined; held?: undefined }
    ))
  /** `beside`: stops that were placed somewhere else may stay beside it. */
  | { kind: 'stop'; symbol: string; side: 'long' | 'short'; price?: string; beside?: true }
  | { kind: 'breakeven'; symbol: string; side: 'long' | 'short'; closes?: number }
  | { kind: 'flip'; symbol: string; side: 'long' | 'short' }
  /** `spares`: the markets that were left out by name, so nothing of theirs is touched or offered. */
  | { kind: 'close-many'; legs: readonly HeldLeg[]; keeps: string | null; spares: readonly string[] }
  | { kind: 'cancel'; name: string; ids: readonly string[] }
  | { kind: 'cancel'; symbol: string }
  | { kind: 'alert'; symbol: string; price?: string; crosses?: 'above' | 'below' };

/** An order that must reach the ticket whole: without its stop it is another order. */
export const isWholeTrade = (ask: DeskAsk | null): boolean => ask?.kind === 'order' && Boolean(ask.risk || ask.stop || ask.target);

const KEPT_FOR_A_DESK_STILL_OPENING_MS = 20_000;
/** The ticket before a wallet is connected. An order already stands in it then, and typing there changes that order. */
const TICKET_BEFORE_WALLET = '[data-testid="venue-ticket-preview"]';

let waiting: { ask: DeskAsk; until: number; wanted: () => boolean } | null = null;
const listeners = new Set<() => void>();

const tell = () => {
  for (const listener of listeners) listener();
};

export function askDesk(ask: DeskAsk, now = Date.now()): { deskIsOpen: boolean } {
  const deskIsOpen = listeners.size > 0;
  const fields = ask.kind === 'order' && !isWholeTrade(ask) ? TICKET_BEFORE_WALLET : undefined;
  waiting = { ask, until: now + KEPT_FOR_A_DESK_STILL_OPENING_MS, wanted: askedNow(undefined, fields) };
  tell();
  return { deskIsOpen };
}

/** Null: there is none, it waited too long, or the person has gone on with something else since. */
export function takeDeskAsk(now = Date.now()): DeskAsk | null {
  const taken = waiting;
  waiting = null;
  if (taken) tell();
  return taken && now <= taken.until && taken.wanted() ? taken.ask : null;
}

export const deskAskWaiting = (): DeskAsk | null => waiting?.ask ?? null;

export function subscribeDeskAsk(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
