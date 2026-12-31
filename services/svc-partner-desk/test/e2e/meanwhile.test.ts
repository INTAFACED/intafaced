/**
 * A look reads what is known about an order, asks for a while, and writes down what it means. In between another copy of the service can have
 * written something. Here the look comes to its end with what it had read before that.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Context } from '../../src/context.js';
import type { Finding } from '../../src/domain/look.js';
import { conclude, type OrderRow } from '../../src/domain/settle.js';
import { World } from '../support/world.js';

let world: World;
/** Orders that never arrived, one for each test. Only its own row matters to a test, so they share a database, and the service is stopped. */
let lost: string[] = [];
beforeAll(async () => {
  world = await World.open();
  const { member } = await world.desk();
  await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
  lost = (await Promise.all(Array.from({ length: 10 }, (_, n) => member.trade(`lost-${n}`)))).map((o) => o.id);
  await world.service.kill();
});
afterAll(() => world?.close());

const LAG = 300_000;
/** An order in doubt, after one look without a trace or before any. */
async function inDoubt(firstLook: number | null) {
  const id = lost.pop();
  if (id === undefined) throw new Error('there are more tests than lost orders: let `beforeAll` lose more');
  await world.sql`UPDATE partner_desk.order_intents SET state = 'unconfirmed', absent_since_ms = ${firstLook}, contradiction = NULL, checked_at = now() WHERE id = ${id}`;
  const row = async () => (await world.sql<OrderRow[]>`SELECT * FROM partner_desk.order_intents WHERE id = ${id}`)[0]!;
  const ctx = { sql: world.sql, env: { VENUE_LAG_MS: LAG, LOOK_AGAIN_MS: 60_000 } } as Context;
  /** Ends a look with what was read before `meanwhile`, and then two more without a trace. */
  const ends = async (finding: Finding, meanwhile: () => Promise<unknown>) => {
    const read = await row();
    await meanwhile();
    // Late enough to be the second one, if the first one still counted.
    await conclude(ctx, { order: read, finding, began: 1_000 + LAG, ended: 1_010 + LAG });
    return row();
  };
  const look = async (n: number) => {
    await conclude(ctx, { order: await row(), finding: { kind: 'absent' }, began: 1_000 + n * 2 * LAG, ended: 1_010 + n * 2 * LAG });
    return row();
  };
  const against = (why: string) =>
    world.sql`UPDATE partner_desk.order_intents SET contradiction = ${why}, contradicted_since_ms = 2000, contradicted_at_ms = 2000, absent_since_ms = NULL WHERE id = ${id}`;
  return { ends, look, against };
}

const LOOKS: [string, number | null][] = [
  ['the first one', null],
  ['the second one', 1_000],
];

describe.each(LOOKS)('%s of two looks comes to its end', (_which, firstLook) => {
  // Catches: an order that another copy of the service saw at the exchange is called "not placed", so the member places it twice; the
  // ordinary tests with two copies never let one write between another one's reading and its answer.
  it.each<[string, Finding]>([
    ['saw no trace', { kind: 'absent' }],
    ['found that the position does not fit', { kind: 'against', why: 'position' }],
  ])(
    'another copy saw the order among the open ones, and this look %s: never "not placed", however many follow',
    async (_what, finding) => {
      const { ends, look, against } = await inDoubt(firstLook);
      expect(await ends(finding, () => against('open'))).toMatchObject({ state: 'unconfirmed', contradiction: 'open' });
      for (const n of [1, 2, 3]) expect(await look(n)).toMatchObject({ state: 'unconfirmed', contradiction: 'open' });
    },
  );

  // Catches: a look counts as the second one although another copy found something against it meanwhile, and the order is called "not
  // placed"; no ordinary test writes in between.
  it.each(['position', 'hole', 'unclear'])(
    'another copy noted "%s", and this look saw no trace: the counting begins again',
    async (why) => {
      const { ends, look, against } = await inDoubt(firstLook);
      expect(await ends({ kind: 'absent' }, () => against(why))).toMatchObject({
        state: 'unconfirmed',
        contradiction: why,
        absent_since_ms: null,
      });
      expect(await look(1)).toMatchObject({ state: 'unconfirmed', contradiction: null });
      expect(await look(2)).toMatchObject({ state: 'not_placed' });
    },
  );
});
