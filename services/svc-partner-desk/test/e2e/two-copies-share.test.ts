/** Two copies of the service on one database, both under load. */
import { afterEach, expect, it } from 'vitest';
import { call, type Person } from '../support/client.js';
import { sleep } from '@intafaced/contracts/sleep';
import { until } from '@intafaced/feature-test-kit';
import { LoadTally } from '../support/load-tally.js';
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
  const goOn = async (everyMs: number, ask: () => Promise<unknown>): Promise<void> => {
    for (; !over; await sleep(everyMs)) await ask();
  };
  const tally = new LoadTally();
  /** `Person.trade`, with each of its two steps counted. */
  const tradeCounted = async (p: Person, name: string, key: string): Promise<void> => {
    const prepared = await tally.step(name, 'prepare', () => p.prepare(key, { size: '0.001' }));
    const signature = await p.sign(prepared);
    await tally.step(name, 'submit', () => p.submit(prepared.order.id, signature));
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
          tradeCounted(p, name, `${name}-${n}-${(i += 1)}`).then(
            () => went.add(name),
            () => refused.add(name),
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

  try {
    const began = Date.now();
    const loads = Promise.all([load(member.base, 'here'), load(other, 'other')]);
    await spentSince(began);
    let [ahead, shares, next] = [0, 1, { points: 0, quietMs: 0 }];
    // Who gets something is chance, and an order needs several answers. In the second share both nearly always got one through, else in the next.
    do {
      // Every clock goes on, and the minute last: until then the share is spent and nobody can ask. The exchange's own goes first. Without it each
      // copy takes every answer about an account for 50 seconds old, and sends no order.
      await call(world.venueUrl, 'POST', '/_fake/set', { clockOffsetMs: ahead + SKIPPED_MS });
      await Promise.all([member.base, other].map((url) => forward({ service: serviceAt(url) }, SKIPPED_MS, true)));
      tally.nextShare();
      await world.minuteGoesOn(SKIPPED_MS);
      ahead += SKIPPED_MS;
      shares += 1;
      // The minute is over a few seconds later. Then both get something again, and spend that too.
      next = await spentSince(Date.now() + ahead);
    } while (went.size < 2 && shares < 4);
    const ways = [new Set(went), new Set(refused)];
    // Who still waits for a share can wait another minute for it. So both copies end here.
    over = true;
    await Promise.all([member.base, other].map((url) => serviceAt(url).kill()));
    await loads;
    const most = (await world.pointsInAMinute()).at(-1)!;
    process.stdout.write(`SHARE two copies ${JSON.stringify({ ...most, last: next.points, shares })}\n`);
    expect(most).toMatchObject({ share: 400 });
    expect(most.most).toBeLessThanOrEqual(400);
    // Both wanted more than there was, and both got some of it.
    expect(most.most).toBeGreaterThan(300);
    expect(ways).toEqual([new Set(['here', 'other']), new Set(['here', 'other'])]);
    expect(tally.tooOld).toBe(0);
  } catch (error) {
    // Sums alone, before the world with the exchange's count is closed.
    const told = await world.venueState().then(
      (state) => tally.against(state, ['here', 'other']),
      () => 'the exchange is gone',
    );
    process.stdout.write(`SHARE by share, what was asked and what became of it: ${told}\n`);
    throw error;
  }
}, 300_000);
