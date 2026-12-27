/**
 * A look reads what is known about an order, asks for a while, and writes down what it means. In between another copy of the service can have
 * written something. Here the look comes to its end with what it had read before that.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Context } from '../../src/context.js';
import type { Finding } from '../../src/domain/look.js';
import { conclude, place, type OrderRow } from '../../src/domain/settle.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const LAG = 300_000;
/** An order in doubt, after one look without a trace or before any. Only its row matters from here on, so the service is stopped. */
async function inDoubt(firstLook: number | null) {
  world = await World.open();
  const { member } = await world.desk();
  await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
  const { id } = await member.trade('lost');
  await world.service.kill();
  await world.sql`UPDATE partner_desk.order_intents SET state = 'unconfirmed', absent_since_ms = ${firstLook}, contradiction = NULL, checked_at = now() WHERE id = ${id}`;
  const row = async () => (await world.sql<OrderRow[]>`SELECT * FROM partner_desk.order_intents WHERE id = ${id}`)[0]!;
  const ctx = { sql: world.sql, env: { VENUE_LAG_MS: LAG, LOOK_AGAIN_MS: 60_000 } } as unknown as Context;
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

  it('this look found something against it while another copy saw no trace: that is not lost', async () => {
    const { ends } = await inDoubt(firstLook);
    const meanwhile = () => world.sql`UPDATE partner_desk.order_intents SET absent_since_ms = 1500 WHERE state = 'unconfirmed'`;
    expect(await ends({ kind: 'against', why: 'position' }, meanwhile)).toMatchObject({
      state: 'unconfirmed',
      contradiction: 'position',
      absent_since_ms: null,
    });
  });
});

it.each(['not_placed', 'unconfirmed'])(
  'Hyperliquid’s own answer names the order, and by then another copy called it "%s": the answer counts',
  async (state) => {
    await inDoubt(null);
    const { id } = (await world.sql<{ id: string }[]>`UPDATE partner_desk.order_intents SET state = 'signed' RETURNING id`)[0]!;
    // What a line to the database that stands still for a while looks like from here: the answer is there, and it is written down late.
    const send = async () => {
      await world.sql`UPDATE partner_desk.order_intents SET state = ${state}, settled = ${state === 'not_placed'}, absent_since_ms = 5, look_again_at = now()`;
      return { kind: 'ok', response: { type: 'order', data: { statuses: [{ resting: { oid: 77 } }] } } };
    };
    const venue = { send, about: () => 9_000, failures: { cleared: () => undefined } };
    await place({ sql: world.sql, venue, stopPoint: async () => undefined } as unknown as Context, id, true);
    expect((await world.sql<OrderRow[]>`SELECT * FROM partner_desk.order_intents`)[0]).toMatchObject({
      state: 'open',
      venue_order_id: '77',
      settled: false,
      absent_since_ms: null,
      look_again_at: null,
      taken_back_ms: state === 'not_placed' ? '9000' : null,
    });
  },
);
