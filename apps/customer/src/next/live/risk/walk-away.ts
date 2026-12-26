/** Loaded only for the 24-hour answer or shared-money stop sizing, keeping the home bundle light. */
import type { WorstDay } from '../../night/rows';
import type { Dec, MarketId } from '../../plug';
import type { Walk } from '../../plug/waits';
import type { Get } from '../store';
import type { Around } from './dangers';
import { lightReading, reading } from './own';
import { testedStopsOf, walkOf } from './walk';

export function check(get: Get, about: Around, worstDay?: Readonly<Record<MarketId, WorstDay>> | null): Walk | undefined {
  const own = reading(get, about);
  return own ? walkOf(own, worstDay) : undefined;
}

export function checkStops(get: Get, about: Around, worstDay?: Readonly<Record<MarketId, WorstDay>> | null): Record<MarketId, Dec> {
  if (!worstDay || Object.keys(worstDay).length === 0) return {};
  const own = lightReading(get, about);
  return own ? testedStopsOf(own, worstDay) : {};
}
