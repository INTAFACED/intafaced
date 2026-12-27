/**
 * When a closing order is complete. The exchange shrinks it to the position it closes, so its size alone doesn't say.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import type { Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());
const DAY = 86_400_000;
/** Past midnight, and past the time by which a trade may carry a stamp from before it. */
const CLOSED = DAY + 65_000;
const offsetTo = (instant: string | number, plusMs = 0): number => new Date(instant).getTime() + plusMs - Date.now();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const checked = (leader: Person, deskId: string): Promise<FullStatement> =>
  until(
    'the check',
    () => leader.statement(deskId),
    (s) => s.result !== 'pending',
  );
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number, plus = 0): string =>
  `?from=${new Date(from + plus * DAY).toISOString().slice(0, 10)}&to=${new Date(from + (plus + 1) * DAY).toISOString().slice(0, 10)}`;
const closing = (leader: Person, deskId: string, query: string, version = 1): Promise<FullStatement> =>
  until(
    `version ${version} of ${query}`,
    () => leader.statement(deskId, query),
    (s) => s.state === 'closed' && s.version >= version,
  );

describe('a fill that closes the position proves nothing about the fills before it', () => {
  // Catches: an order counts as complete because one of its trades closed the position, so a missing trade is never paid and the day
  // closes (project-state#5738); no ordinary test has a closing order with a trade missing in its middle.
  it('a hole in the middle keeps the order open, and the day is neither matched nor closed', async () => {
    world = await World.open({ HL_FILLS_PAGE: '3' });
    const { leader, desk, member } = await world.desk();
    await member.trade('open', { size: '0.0018' });
    await checked(leader, desk.id);
    await world.set({ pieces: 9, fillsPage: 3 });
    const order = await member.trade('close', { side: 'sell', size: '0.0018', reduceOnly: true });
    expect(order.fills).toHaveLength(6);
    await leader.statement(desk.id);
    const start = midnight();
    await world.set({ clockOffsetMs: offsetTo(start, CLOSED) });
    await pause(1_500);
    const s = await leader.statement(desk.id, day(start));
    expect(s).toMatchObject({
      state: 'open',
      ordersWithFillsToCome: 1,
      warnings: [expect.stringContaining('not complete')],
    });
    expect(['pending', 'mismatch']).toContain(s.result);
    // As soon as the venue hands out the rest, everything is right.
    await world.set({ fillsPage: 2000 });
    expect(await closing(leader, desk.id, day(start))).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.045' } });
  });
});
