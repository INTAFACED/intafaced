/** Two groups at one limit: the one that trades a lot leaves the other its part, in placing orders and in reading what became of them. */
import { afterAll, expect, it, vi } from 'vitest';
import type { Context } from '../../src/context.js';
import { unsettledAccounts } from '../../src/domain/settle.js';
import { World } from '../support/world.js';

let world: World;
afterAll(() => world?.close());

it('a busy group is asked to wait, the other one places its order, whoever closes is never asked, and trades are read group by group', async () => {
  world = await World.open();
  const busy = await world.desk();
  const crowd = [busy.member, await world.member(busy.desk), await world.member(busy.desk)];
  const quiet = await world.desk();
  // Every trading key is known from here on, so an order costs what it costs as a rule.
  for (const [n, member] of [...crowd, quiet.member].entries()) await member.trade(`first-${n}`);
  await world.restart(undefined, { VENUE_WEIGHT_PER_MINUTE: '700', SYNC_EVERY_MS: '60000' });

  const told: string[] = [];
  await Promise.all(
    crowd.map(async (member, n) => {
      for (let i = 0; told.length < crowd.length && i < 60; i += 1) {
        const refusal = await member.trade(`busy-${n}-${i}`, { size: '0.001' }).then(
          () => null,
          (error: Error) => error.message,
        );
        if (refusal !== null) return void told.push(refusal);
      }
    }),
  );
  expect(told).toHaveLength(crowd.length);
  for (const refusal of told) expect(refusal).toMatch(/Your group has used its part of this minute.*Nothing was sent\./);
  expect((await quiet.member.trade('quiet', { size: '0.001' })).state).toBe('filled');
  // The limit of everybody together can be full too, and then it refuses a close as well. It is only ever that one, never their group's. Points
  // count for 61 seconds, and for 75 without an answer, so it is free again after that. Each try is a new order: nothing of the last one was sent,
  // and one that was prepared can only be signed for a minute.
  let tries = 0;
  const closes = (): Promise<string> =>
    busy.member.trade(`out-${(tries += 1)}`, { side: 'sell', size: '0.01', limitPrice: '40000', reduceOnly: true }).then(
      (order) => order.state,
      (error: Error) => error.message,
    );
  const out = await vi.waitFor(
    async () => {
      const said = await closes();
      if (/Too much is going on at once.*Nothing was sent\./.test(said)) throw new Error(said);
      return said;
    },
    { timeout: 90_000, interval: 5_000 },
  );
  expect(out).toBe('filled');

  await world.stop();
  await world.sql`UPDATE partner_desk.order_intents SET settled = false`;
  await world.sql`UPDATE partner_desk.order_intents SET checked_at = now() - interval '1 hour'`;
  await world.sql`UPDATE partner_desk.order_intents SET checked_at = now() WHERE account = ${quiet.member.address}`;
  const turns = await unsettledAccounts({ sql: world.sql } as Context);
  expect(turns).toHaveLength(4);
  expect(turns.indexOf(quiet.member.address)).toBe(1);
});
