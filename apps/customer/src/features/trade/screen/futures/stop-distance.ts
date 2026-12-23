import { dec, str } from '../../../../data/decimal';
import type { VenuePosition } from '../../venue-api';
import { samePrice } from './exit-figures';

const KEPT = 'intafaced.desk.stop-distance.v1';
type Kept = { readonly stop: string; readonly distance: string };

const store = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};
const keyOf = (owner: string, symbol: string) => JSON.stringify([owner.toLowerCase(), symbol]);

function readAll(): Record<string, Kept> {
  try {
    const parsed: unknown = JSON.parse(store()?.getItem(KEPT) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, Kept>) : {};
  } catch {
    return {};
  }
}

export function distanceOf(price: string, stop: string): string | null {
  const [at, rests] = [dec(price), dec(stop)];
  if (at === null || rests === null) return null;
  return str(at > rests ? at - rests : rests - at);
}

export function keepStopDistance(owner: string, symbol: string, stop: string, distance: string | null): void {
  if (distance === null) return;
  try {
    store()?.setItem(KEPT, JSON.stringify({ ...readAll(), [keyOf(owner, symbol)]: { stop, distance } }));
  } catch {}
}

/** How far this stop stood from the price when it was set: what this device saw when it moved it, else its distance from the entry. */
export function distanceWhenSet(
  owner: string,
  position: Pick<VenuePosition, 'symbol' | 'side' | 'entryPrice'>,
  stop: string | null,
): string | null {
  if (stop === null) return null;
  const kept = readAll()[keyOf(owner, position.symbol)];
  if (kept && samePrice(kept.stop, stop) && dec(kept.distance) !== null) return kept.distance;
  const [entry, rests] = [dec(position.entryPrice), dec(stop)];
  if (entry === null || rests === null) return null;
  const gap = position.side === 'long' ? entry - rests : rests - entry;
  return gap > 0n ? str(gap) : null;
}
