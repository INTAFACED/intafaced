import { formatAmount, parseAmount } from '../../../shared/money';
import type { ProtectionKind, ProtectionSource } from '../../../features/trade/venue-api';

/**
 * A position's protections on the venue desk (J-derivatives-03): where a kind rests, which fields it takes, and how much
 * of the position it covers. Pure, so each rule is tested on its own.
 */

/** The price fields each kind takes beside its size (svc-trade protections.ts `FIELDS`); any other is refused there. */
export const PROTECTION_FIELDS: Readonly<Record<ProtectionKind, readonly ('triggerPrice' | 'limitPrice' | 'trailingDistance')[]>> = {
  take_profit: ['triggerPrice'],
  stop_loss: ['triggerPrice'],
  stop_market: ['triggerPrice'],
  stop_limit: ['triggerPrice', 'limitPrice'],
  trailing_stop: ['trailingDistance'],
};

/**
 * Where a protection of this kind, judged on this source, rests: on the venue as its own trigger order when the venue
 * judges triggers on that source (never a trailing stop, which the venue lacks); on our engine for a trailing stop or a
 * stop market judged on the mark or the index, the only prices the engine reads; otherwise nowhere.
 */
export function whereItRests(
  kind: ProtectionKind,
  source: ProtectionSource,
  triggerSources: readonly string[] | undefined,
): 'venue' | 'engine' | 'none' {
  if (kind !== 'trailing_stop' && (triggerSources ?? []).includes(source)) return 'venue';
  if ((kind === 'stop_market' || kind === 'trailing_stop') && (source === 'mark' || source === 'index')) return 'engine';
  return 'none';
}

/**
 * The price a ticket's take profit and stop loss are judged on, each resting on the venue as its own trigger order: the
 * mark where the venue judges triggers on it, else the one price it does; null where the venue rests no trigger order on
 * the market at all, so an order carrying either is refused before it is sent.
 */
export function exitSource(triggerSources: readonly ('mark' | 'last')[] | undefined): 'mark' | 'last' | null {
  const sources = triggerSources ?? [];
  return sources.includes('mark') ? 'mark' : (sources[0] ?? null);
}

/** Whether a limit order will rest, given the best price on the side it meets (null: nothing there to meet). */
export function limitRests(side: 'buy' | 'sell', timeInForce: 'GTC' | 'IOC' | 'ALO', price: string, meets: string | null): boolean {
  if (timeInForce !== 'GTC') return timeInForce === 'ALO';
  if (meets === null) return true;
  return side === 'buy' ? parseAmount(price) < parseAmount(meets) : parseAmount(price) > parseAmount(meets);
}

/**
 * Whether an entry's take profit or stop sits on the wrong side of the price it is judged against, as svc-trade judges it:
 * the limit price of an order that will rest, else the mark. A long's take profit is above it and its stop below it, a
 * short's the other way; at it is wrong. An unreadable price is not judged here.
 */
export function exitWrongSide(entry: 'buy' | 'sell', leg: 'take_profit' | 'stop_loss', price: string, against: string): boolean {
  let at: bigint;
  let now: bigint;
  try {
    at = parseAmount(price);
    now = parseAmount(against);
  } catch {
    return false;
  }
  const above = (leg === 'take_profit') === (entry === 'buy');
  return above ? at <= now : at >= now;
}

/** How much of a position a protection's size covers: all of it, or a part and the rest it leaves; null when unreadable. */
export type Coverage = { whole: true } | { whole: false; covers: string; of: string; rest: string };

export function coverage(quantity: string, positionSize: string): Coverage | null {
  let q: bigint;
  let size: bigint;
  try {
    q = parseAmount(quantity.trim());
    size = parseAmount(positionSize);
  } catch {
    return null;
  }
  if (q <= 0n || size <= 0n) return null;
  if (q >= size) return { whole: true };
  return { whole: false, covers: formatAmount(q), of: formatAmount(size), rest: formatAmount(size - q) };
}

/**
 * The size an exit order closes, as its field shows it: what the person typed, else the whole position (the venue's size
 * now), else blank while no position is read.
 */
export const sizeToClose = (typed: string | null, positionSize: string | null): string => typed ?? positionSize ?? '';

/** The side that closes a position: a sell closes a long, a buy a short. */
export const closingSide = (side: 'long' | 'short'): 'buy' | 'sell' => (side === 'long' ? 'sell' : 'buy');

/** A canonical decimal for display (`1.0` is `1`), or the text as given when it is not a decimal. */
export function canonical(value: string): string {
  try {
    return formatAmount(parseAmount(value.trim()));
  } catch {
    return value;
  }
}

/** A protection's own id for one arm press: letters, digits and dashes, unique per press. */
export function protectionClientId(now: number, counter: number): string {
  return `p-${now.toString(36)}${counter.toString(36)}`;
}

/**
 * The size a moved stop or take profit takes: the size it rests on, or the position's size when that is smaller (a part
 * of the position closed since leaves a reduce-only exit larger than what it can close, which the venue refuses).
 */
export function movedSize(quantity: string, positionSize: string | null): string {
  if (positionSize === null) return quantity;
  try {
    const size = parseAmount(positionSize);
    return size > 0n && size < parseAmount(quantity) ? positionSize : quantity;
  } catch {
    return quantity;
  }
}
