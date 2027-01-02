/** Loaded only for the 24-hour answer or shared-money stop sizing, keeping the home bundle light. */
import type { WorstDay } from '../../night/rows';
import type { Dec, Draft, MarketId } from '../../plug';
import type { Walk } from '../../plug/waits';
import type { Get } from '../store';
import type { Around } from './dangers';
import { lightReading, reading } from './own';
import { readyOf } from './ready';
import { goesWithout, testedStopsOf, walkOf } from './walk';

/** `was`: what the last check of the same account offered. */
export function check(
  get: Get,
  about: Around,
  worstDay?: Readonly<Record<MarketId, WorstDay>> | null,
  was?: Draft | null,
): Walk | undefined {
  const own = reading(get, about);
  if (!own) return undefined;
  const walk = walkOf(own, worstDay, was);
  const ready = walk.is === 'go' ? null : readyOf(own, worstDay);
  return ready ? { ...walk, ready } : walk;
}

/** Null: it doesn't say "You can go" now. Else whether it still would once that much has left trading. */
export function checkWithout(
  get: Get,
  about: Around,
  worstDay?: Readonly<Record<MarketId, WorstDay>> | null,
): ((out: Dec) => boolean) | null {
  const own = reading(get, about);
  return own && walkOf(own, worstDay).is === 'go' ? (out) => goesWithout(own, out) : null;
}

export function checkStops(get: Get, about: Around, worstDay?: Readonly<Record<MarketId, WorstDay>> | null): Record<MarketId, Dec> {
  if (!worstDay || Object.keys(worstDay).length === 0) return {};
  const own = lightReading(get, about);
  return own ? testedStopsOf(own, worstDay) : {};
}
