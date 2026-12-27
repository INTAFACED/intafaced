/** The one count of the requests, when something goes wrong with it: see `take_points`. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { World } from '../support/world.js';

let world: World;
beforeEach(async () => {
  world = await World.open();
  await world.service.kill();
  await world.sql`DELETE FROM partner_desk.request_blocks`;
});
afterEach(() => world?.close());

const take = async (points: number) =>
  (await world.sql<{ taken: string | null; retry_ms: number | null }[]>`SELECT * FROM partner_desk.take_points(${points}, 600)`)[0]!;
/** As if so much time had passed. */
const later = (seconds: number) =>
  world.sql`UPDATE partner_desk.request_blocks SET taken_at = taken_at - make_interval(secs => ${seconds})`;

it('a copy takes points and dies before it asks: they count for as long as the question could have been under way, and are free then', async () => {
  expect((await take(600)).taken).not.toBeNull();
  await later(70);
  const full = await take(1);
  expect(full.taken).toBeNull();
  expect(full.retry_ms).toBeGreaterThan(1_000);
  expect(full.retry_ms).toBeLessThanOrEqual(5_000);
  await later(6);
  expect((await take(600)).taken).not.toBeNull();
});

it('what an answer did cost cannot be written down: the most it can have cost goes on counting, and is free after the same time', async () => {
  // Two questions of 120 that did cost 20. Only one of them could be written down.
  const [one] = [await take(120), await take(120)];
  await world.sql`UPDATE partner_desk.request_blocks SET points = 20, answered = true, taken_at = clock_timestamp() WHERE id = ${one.taken}`;
  expect([(await take(461)).taken, (await take(460)).taken !== null]).toEqual([null, true]);
  await later(76);
  expect((await take(600)).taken).not.toBeNull();
});

it('the clock of the database was ahead and is set right: the rows from before are over after a minute, and not when that time comes', async () => {
  await take(600);
  await world.sql`UPDATE partner_desk.request_blocks SET taken_at = taken_at + interval '30 minutes', answered = true`;
  const full = await take(1);
  expect(full.taken).toBeNull();
  expect(full.retry_ms).toBeLessThanOrEqual(61_000);
  await later(62);
  expect((await take(600)).taken).not.toBeNull();
});
