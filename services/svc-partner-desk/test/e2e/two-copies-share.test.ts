/** Two copies of the service on one database, both under load. In a file of its own: it needs more than a minute, and so runs beside the rest. */
import { afterEach, expect, it } from 'vitest';
import type { Person } from '../support/client.js';
import { sleep } from '@intafaced/contracts/sleep';
import { throughout } from '@intafaced/feature-test-kit';
import { serviceAt } from '../support/processes.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

it('both ask as much as they can for more than a minute: together they stay under the one share, and orders go through', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const members = [member, ...(await Promise.all([1, 2, 3, 4, 5].map(() => world.member(desk))))];
  world.settings.VENUE_WEIGHT_PER_MINUTE = '400';
  await world.restart();
  const other = await world.copy(async () => undefined);
  const [went, refused]: [Set<string>, Set<string>] = [new Set(), new Set()];
  const time = 75_000;
  const load = async (base: string, name: string) => {
    // The same people, each with a session at both copies.
    const people = members.map((m) => Object.assign(Object.create(Object.getPrototypeOf(m) as object) as Person, m, { base }));
    const leads = Object.assign(Object.create(Object.getPrototypeOf(leader) as object) as Person, leader, { base });
    await Promise.all([
      throughout(time, () => leads.statement(desk.id).catch(() => null), 300),
      ...people.map(async (p, n) => {
        let i = 0;
        const trade = () =>
          p.trade(`${name}-${n}-${(i += 1)}`, { size: '0.001' }).then(
            () => went.add(name),
            () => refused.add(name),
          );
        await throughout(time, trade, 400);
      }),
    ]);
  };
  // Who still waits for a share when the time is over can wait another minute for it. So both copies end here: nothing is on its way any more
  // when the points are counted, and a trade that only this breaks off counts for neither of the two.
  await Promise.race([Promise.all([load(member.base, 'here'), load(other, 'other')]), sleep(time)]);
  const ways = [new Set(went), new Set(refused)];
  await Promise.all([member.base, other].map((url) => serviceAt(url).kill()));
  const most = (await world.pointsInAMinute()).at(-1)!;
  process.stdout.write(`SHARE two copies ${JSON.stringify(most)}\n`);
  const rows = (await world.venueState()).requests.filter((r) => !r.fromTest);
  const t0 = rows.at(-1)!.at - 75_000;
  const by: Record<string, number[]> = {};
  for (const r of rows.filter((r) => r.at >= t0 - 3_000)) { const s = Math.floor((r.at - t0) / 1000); (by[s] ??= [0, 0])[r.fromCopy ? 1 : 0]! += r.points; }
  process.stdout.write(`LAB line ${JSON.stringify(by)}\n`);
  expect(most).toMatchObject({ share: 400 });
  expect(most.most).toBeLessThanOrEqual(400);
  // Both wanted more than there was, and both got some of it.
  expect(most.most).toBeGreaterThan(300);
  expect(ways).toEqual([new Set(['here', 'other']), new Set(['here', 'other'])]);
}, 300_000);
