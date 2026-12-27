/** A trade from just after midnight that covers a payment missing on the day before. */
import { afterEach, describe, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('1. an order trades just before the closing reading, for as much as a trade of that day that was not paid', () => {
  const at = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });
  const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;

  /**
   * Up to the moment just after the closing reading. The total is not read between the trade that is not paid and then. The lists stand
   * at a moment before the waiting order traded, by less than an answer can be old. The total does not.
   */
  async function toTheClosing(where: 'here' | 'in another desk') {
    world = await World.open({ TOTAL_READ_EVERY_MS: '3600000', CLOSE_AFTER_MS: '3600000', VENUE_LAG_MS: '300000' });
    const first = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + 2 * DAY;
    await at(first + 12 * HOUR);
    const { leader, desk, member } = await world.desk();
    const theirs = where === 'here' ? desk : await leader.createDesk('Second', [{ address: leader.address, share: 50_000 }]);
    const other = await world.member(theirs);
    const resting = await other.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    await at(first + DAY - 5 * MINUTE);
    await world.set({ underpayPercent: 100 });
    const unpaid = await member.trade('unpaid');
    await world.set({ underpayPercent: 0 });
    await until(
      'the trade that is not paid',
      () => member.order(unpaid.id),
      (o) => o.fills.length === 1,
    );
    // The lists are read after midnight, and the total cannot be.
    await world.set({ failing: ['referral'] });
    await at(first + DAY + 45 * MINUTE);
    await until(
      'a first look after midnight',
      () => world.sql`SELECT 1 FROM partner_desk.accounts WHERE account = ${other.address} AND look_ms >= ${first + DAY + 44 * MINUTE}`,
      (rows) => rows.length === 1,
    );
    await at(first + DAY + 52 * MINUTE);
    await until(
      'the lists to agree up to midnight',
      () => world.sql`SELECT 1 FROM partner_desk.accounts WHERE account = ${other.address} AND agreed_to_ms >= ${first + DAY}`,
      (rows) => rows.length === 1,
    );
    const closing = first + DAY + HOUR;
    await at(closing - 30_000);
    await world.set({ failing: [], old: { types: LISTS, standsAt: closing - MINUTE } });
    await world.fill(resting.venueOrderId, '0.02');
    await at(closing + 30_000);
    const read = (): Promise<FullStatement> => leader.statement(desk.id, day(first));
    /** Lets the time go on until the day says this. */
    const goesOn = async (from: number, good: (s: FullStatement) => boolean, step = 3): Promise<{ s: FullStatement; minutes: number }> => {
      for (let minutes = from; minutes <= from + 30 * step; minutes += step) {
        await at(closing + minutes * MINUTE);
        // The wait until a closed day is worked out again goes by this PC's own clock. Where no look is set, none is made.
        await world.sql`UPDATE partner_desk.statement_checks SET next_at = now() WHERE next_at IS NOT NULL`;
        for (let n = 0; n < 4; n += 1) {
          const s = await read();
          if (good(s)) return { s, minutes };
          await pause(250);
        }
      }
      throw new Error(`not within ${30 * step} minutes: ${JSON.stringify(await read())}`);
    };
    return { read, goesOn };
  }

  // Catches: a late trade from just after midnight that no longer corrects the day whose missing payment it hid (project-state#5738); the
  // ordinary tests have no trade that is older than its day's last reading and listed after it.
  it('a server stands still for longer than we allow for: the trade that comes late wakes the day up, although it is dated after midnight', async () => {
    const { goesOn } = await toTheClosing('here');
    // Two looks agree on a list that is too old. That is the one thing we assume does not happen.
    const { s: wrong, minutes } = await goesOn(2, (x) => x.state === 'closed');
    expect(wrong).toMatchObject({ version: 1, result: 'matched' });
    await world.set({ old: null });
    // Here the total is only read once an hour, and a difference needs two readings.
    const { s: right } = await goesOn(minutes + 3, (x) => x.version === 2, 10);
    expect(right).toMatchObject({ result: 'mismatch' });
    expect(right.recipients[0]!.check.differences).toMatchObject([{ kind: 'less', amount: '0.25' }]);
  }, 200_000);
});
