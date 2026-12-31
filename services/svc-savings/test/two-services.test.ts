import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { until, World } from './support/world.js';

/** Two services of ours at once, as while one takes the place of the other. */
let w: World;
beforeAll(async () => {
  // The two share what the database gives one service, 6 connections. With 4 each, whichever asks for the seventh is refused and sees nothing.
  w = await World.create({ DATABASE_POOL_MAX: '3' });
  await w.start();
});
afterAll(() => w?.stop());

// Catches: two services of ours that both move the same money.
it('two services side by side move it once, and either knows what the other was asked', async () => {
  const other = await w.another();
  try {
    const gil = await w.saver(1_000);
    expect(await w.runs(gil, 'in')).toBe(1);
    const body = { id: randomUUID(), need: '500' };
    const both = await Promise.all([w.url, other.url].map((by) => w.ok(gil, call.SAVINGS_FILL, { body, by })));
    expect(both[0]?.move?.id).toBe(both[1]?.move?.id);
    await until('it to be there', () => w.ok(gil, call.SAVINGS_FILL_READ, { at: { id: body.id }, by: other.url }), {
      good: (fill) => fill.state === 'there',
    });
    expect(await w.runs(gil, 'out')).toBe(1);
  } finally {
    await other.running.close();
  }
});
