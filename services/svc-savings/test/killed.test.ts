import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { until, units, usd, World } from './support/world.js';

/** A power cut at the worst moments: after a move was written down and before it went out, and right after it went out. */
let w: World;
beforeAll(async () => {
  w = await World.create();
});
afterAll(() => w?.stop());

// Catches: a move that is lost or made twice because the service ended in the middle of it.
it.each(['written', 'sent'] as const)('a power cut once it is %s: it goes in once and comes out once', async (point) => {
  await w.start();
  const ada = await w.person({ dollars: 1_000 });
  await w.switchOn(ada, { keep: '200' });
  await w.settled(ada);
  await w.chain.finish();
  await w.look(ada, 'all to be final', (seen) => seen.moves.every((move) => move.final));
  await w.pause();

  await w.chain.mint(ada.wallet.address, usd(300));
  expect(await (await w.untilPowerCut(point)).gone).toBe('SIGKILL');
  await w.start();
  const more = await w.settled(ada, (inside) => inside > usd(1_090));
  expect(await w.has(ada)).toBe(usd(200));
  expect(more.savings).toMatchObject({ putIn: '1100', takenOut: '0' });
  await w.pause();

  const { gone } = await w.untilPowerCut(point);
  const body = { id: randomUUID(), need: '500' };
  // The answer may get lost with the service.
  await w.ask(ada, call.SAVINGS_FILL, { body }).catch(() => undefined);
  expect(await gone).toBe('SIGKILL');
  await w.start();
  await w.ok(ada, call.SAVINGS_FILL, { body });
  await until('it to be there', () => w.ok(ada, call.SAVINGS_FILL_READ, { at: { id: body.id } }), {
    good: (fill) => fill.state === 'there',
  });
  expect(await w.has(ada)).toBe(usd(700));
  const seen = await w.settled(ada);
  expect(units(seen.savings?.takenOut ?? '0')).toBe(usd(500));
  await w.pause();
});
