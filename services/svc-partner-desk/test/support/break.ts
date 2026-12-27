import { until } from '@intafaced/feature-test-kit';
import type { FullStatement } from '../../src/domain/full-statement.js';
import type { Person } from './client.js';

/** "Not placed" and a difference each take two looks, this far apart or twice that. What the exchange shows does not change in between, so they can follow soon. */
export const TWO_LOOKS_SOON = { VENUE_LAG_MS: '500' };
export const BLIND = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];
export const DAY = 86_400_000;
export const offsetTo = (instant: string | number, plusMs = 0): number => new Date(instant).getTime() + plusMs - Date.now();
export const checked = (leader: Person, deskId: string): Promise<FullStatement> =>
  until(
    'the check',
    () => leader.statement(deskId),
    (s) => s.result !== 'pending',
  );
