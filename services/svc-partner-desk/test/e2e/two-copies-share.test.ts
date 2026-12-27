/** Two copies of the service on one database, both under load. */
import { afterEach, expect, it } from 'vitest';
import type { Person } from '../support/client.js';
import { sleep } from '@intafaced/contracts/sleep';
import { until } from '@intafaced/feature-test-kit';
import { serviceAt } from '../support/processes.js';
import { forward, OWN_STOPWATCH } from '../support/side-by-side.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

/** So much of the minute is put forward, once its share is spent and nobody gets anything. The rest of it passes for real. */
const SKIPPED_MS = 50_000;

it('both ask as much as they can for more than a minute: together they stay under the one share, and orders go through', async () => {
  world = await World.open(OWN_STOPWATCH);
  const { leader, desk, member } = await world.desk();
  const members = [member, ...(await Promise.all([1, 2, 3, 4, 5].map(() => world.member(desk))))];
  world.settings.VENUE_WEIGHT_PER_MINUTE = '400';
  await world.restart();
  const other = await world.copy(async () => undefined);
  const [went, refused]: [Set<string>, Set<string>] = [new Set(), new Set()];
  let over = false;
  const tally: Record<string, Record<string, number>> = {};
  const t0 = Date.now();
  const said = (what: string): void => {
    const at = String(Math.floor((Date.now() - t0) / 4000) * 4);
    const row = (tally[at] ??= {});
    row[what] = (row[what] ?? 0) + 1;
  };
  const goOn = async (everyMs: number, ask: () => Promise<unknown>): Promise<void> => {
    for (; !over; await sleep(everyMs)) await ask();
  };
  const load = async (base: string, name: string) => {
    // The same people, each with a session at both copies.
    const people = members.map((m) => Object.assign(Object.create(Object.getPrototypeOf(m) as object) as Person, m, { base }));
    const leads = Object.assign(Object.create(Object.getPrototypeOf(leader) as object) as Person, leader, { base });
    await Promise.all([
      goOn(300, () => leads.statement(desk.id).catch(() => null)),
      ...people.map(async (p, n) => {
        let i = 0;
        const trade = () =>
          p.trade(`${name}-${n}-${(i += 1)}`, { size: '0.001' }).then(
            () => {
              went.add(name);
              said('yes');
            },
            (e: unknown) => {
              refused.add(name);
              said(`no ${String((e as Error)?.message ?? e).replace(/\d+/g, '#').slice(0, 90)}`);
            },
          );
        await goOn(400, trade);
      }),
    ]);
  };
  /** Most of a share was asked for since then, and now nobody has got anything for three seconds, however much both ask. Gives how much. */
  const spentSince = (since: number): Promise<{ points: number; quietMs: number }> =>
    until(
      'the share to be spent',
      async () => {
        const all = (await world.asked()).filter((r) => r.at >= since);
        return { points: all.reduce((sum, r) => sum + r.points, 0), quietMs: Date.now() - last(await world.venueState()) };
      },
      { good: ({ points, quietMs }) => points > 300 && quietMs >= 3_000, seconds: 120, everyMs: 200 },
    );
  const last = ({ requests }: Awaited<ReturnType<World['venueState']>>): number => requests.filter((r) => !r.fromTest).at(-1)?.at ?? 0;

  const began = Date.now();
  const loads = Promise.all([load(member.base, 'here'), load(other, 'other')]);
  await spentSince(began);
  process.stdout.write(`TALLY skip at ${Date.now() - t0}\n`);
  await world.minuteGoesOn(SKIPPED_MS);
  await Promise.all([member.base, other].map((url) => forward({ service: serviceAt(url) }, SKIPPED_MS, true)));
  // The minute is over a few seconds later. Then both get something again, and spend that too.
  const second = await spentSince(Date.now() + SKIPPED_MS);
  const ways = [new Set(went), new Set(refused)];
  // Who still waits for a share can wait another minute for it. So both copies end here.
  over = true;
  await Promise.all([member.base, other].map((url) => serviceAt(url).kill()));
  await loads;
  const most = (await world.pointsInAMinute()).at(-1)!;
  for (const [at, row] of Object.entries(tally)) process.stdout.write(`TALLY ${at} ${JSON.stringify(row)}\n`);
  process.stdout.write(`SHARE two copies ${JSON.stringify({ ...most, second: second.points })}\n`);
  expect(most).toMatchObject({ share: 400 });
  expect(most.most).toBeLessThanOrEqual(400);
  // Both wanted more than there was, and both got some of it.
  expect(most.most).toBeGreaterThan(300);
  expect(ways).toEqual([new Set(['here', 'other']), new Set(['here', 'other'])]);
}, 300_000);
