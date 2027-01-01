/** Two groups at one limit: the one that trades a lot leaves the other its part, in placing orders and in reading what became of them. */
import { afterAll, expect, it } from 'vitest';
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
  // The limit of everybody together can be full for some seconds too, and then it refuses a close as well. It is only ever that one, never their group's.
  const closes = (): Promise<string> =>
    busy.member.trade('out', { side: 'sell', size: '0.01', limitPrice: '40000', reduceOnly: true }).then(
      (order) => order.state,
      (error: Error) => error.message,
    );
  let out = await closes();
  for (let i = 0; i < 20 && out.includes('Too much is going on at once'); i += 1) {
    // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- the exchange's limit fills again by the clock of the built service
    await new Promise((later) => setTimeout(later, 2_000));
    out = await closes();
  }
  expect(out).toBe('filled');

  await world.stop();
  await world.sql`UPDATE partner_desk.order_intents SET settled = false`;
  await world.sql`UPDATE partner_desk.order_intents SET checked_at = now() - interval '1 hour'`;
  await world.sql`UPDATE partner_desk.order_intents SET checked_at = now() WHERE account = ${quiet.member.address}`;
  const turns = await unsettledAccounts({ sql: world.sql } as Context);
  expect(turns).toHaveLength(4);
  expect(turns.indexOf(quiet.member.address)).toBe(1);
});
