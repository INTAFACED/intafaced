import { expect, it } from 'vitest';
import { World } from './support/world.js';

/** Both services use every connection of their pools at one moment. */
async function refusals(max: string): Promise<string[]> {
  const w = await World.create({ DATABASE_POOL_MAX: max });
  try {
    await w.start();
    const other = await w.another();
    try {
      const pools = [w.running, other.running].flatMap((one) => (one ? [one.app.sql] : []));
      const all = await Promise.allSettled(pools.flatMap((sql) => Array.from({ length: Number(max) }, () => sql`SELECT pg_sleep(1)`)));
      return all.flatMap((one) => (one.status === 'rejected' ? [String(one.reason)] : []));
    } finally {
      await other.running.close();
    }
  } finally {
    await w.stop();
  }
}
it('4 each is refused, 3 each is not', async () => {
  const four = await refusals('4');
  const three = await refusals('3');
  console.log('PROOF four', JSON.stringify(four), 'three', JSON.stringify(three));
  expect(four.join()).toMatch(/too many connections/);
  expect(three).toEqual([]);
});
