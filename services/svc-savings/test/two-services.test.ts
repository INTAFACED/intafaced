import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { countedTo } from '../src/book.js';
import { until, World } from './support/world.js';

/** Two services of ours at once, as while one takes the place of the other. */
let w: World;
beforeAll(async () => {
  w = await World.create({}, 2);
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

// Catches: books that go back to a block before the one they were at, because a service of ours writes down an older look (#21223).
it('a slow look of one service never takes back what the other has seen since', async () => {
  const other = await w.another();
  const { network, sql } = other.running.app;
  const real = network.head.bind(network);
  const [asked, goOn, ended, end] = [gate(), gate(), gate(), gate()];
  let looks = 0;
  try {
    network.head = async () => {
      if (++looks > 1) {
        ended.open();
        await end.passed;
        return real();
      }
      const old = await real();
      asked.open();
      await goOn.passed;
      // On a real network many blocks share one final block, so that alone doesn't say which look is older.
      return { newest: old.newest, final: (await countedTo(sql))?.final ?? old.final };
    };
    await asked.passed;
    await w.chain.mine(1);
    const { number } = await w.chain.read.getBlock();
    await until('the first one to see the new block', () => countedTo(sql), { good: (head) => (head?.newest.number ?? 0n) >= number });
    await w.pause();
    goOn.open();
    await ended.passed;
    expect((await countedTo(sql))?.newest.number).toBeGreaterThanOrEqual(number);
  } finally {
    goOn.open();
    end.open();
    await other.running.close();
  }
});
function gate(): { passed: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const passed = new Promise<void>((ready) => (open = ready));
  return { passed, open: () => open() };
}
