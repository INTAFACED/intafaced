/**
 * A group's page belongs to its leader and to whoever is a member now. svc-trade has settled whose wallet asks; this service settles what that wallet
 * may see, for every read and every change, and says nothing to anybody else.
 */
import { afterEach, expect, it } from 'vitest';
import type { GroupPage, GroupPageChange, LedGroup } from '@intafaced/contracts/trade-group-page';
import {
  PARTNER_DESK_CHANGE_GROUP_PAGE,
  PARTNER_DESK_GROUP_PAGE,
  PARTNER_DESK_GROUPS_LED,
  PARTNER_DESK_JOIN_FROM_APP,
  PARTNER_DESK_LEAVE_FROM_APP,
  PARTNER_DESK_START_FROM_APP,
} from '@intafaced/partner-desk-contract';
import type { ApiError, Person } from '../support/client.js';
import { SECRET, asService } from '../support/elsewhere.js';
import { World } from '../support/world.js';

const ends: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});
type PageOf = { page: GroupPage | null; leader: string | null };
const refused = (ask: Promise<unknown>) =>
  ask.then(
    () => 'answered',
    (error: ApiError) => `${error.status} ${error.code}`,
  );

async function open() {
  const world = await World.open({ INTERNAL_SERVICE_SECRET: SECRET });
  ends.push(() => world.close());
  const start = (who: Person, name: string) =>
    asService<{ group: LedGroup }>(world, PARTNER_DESK_START_FROM_APP.path, { account: who.address, name, ledBy: null }).then(
      (a) => a.group,
    );
  return {
    world,
    start,
    led: (who: Person) => asService<{ led: LedGroup[] }>(world, PARTNER_DESK_GROUPS_LED.path, { account: who.address }).then((a) => a.led),
    see: (who: Person, code: string) => asService<PageOf>(world, PARTNER_DESK_GROUP_PAGE.path, { account: who.address, code }),
    change: (who: Person, code: string, version: number, change: GroupPageChange) =>
      asService<PageOf>(world, PARTNER_DESK_CHANGE_GROUP_PAGE.path, { account: who.address, code, version, change }),
    join: (who: Person, code: string) =>
      asService(world, PARTNER_DESK_JOIN_FROM_APP.path, { account: who.address, code, version: 1, agreedMaxTenthsBp: 50 }),
    leave: (who: Person, code: string) => asService(world, PARTNER_DESK_LEAVE_FROM_APP.path, { account: who.address, code }),
  };
}
const NOBODY: PageOf = { page: null, leader: null };

// Catches: a page, or the leader's wallet behind its results, shown to somebody with another group's code, who left, or who leads it no more.
it('only its leader and whoever is in it now see a group’s page, and only its leader changes it', async () => {
  const { world, start, led, see, change, join, leave } = await open();
  const [leader, other, member, left, stranger] = [
    await world.person(),
    await world.person(),
    await world.person(),
    await world.person(),
    await world.person(),
  ];
  const night = await start(leader, 'Night desk');
  const day = await start(other, 'Day desk');
  await join(member, night.code);
  await join(left, night.code);
  expect(await led(leader)).toEqual([night]);
  expect(await led(member)).toEqual([]);

  const empty = (await see(leader, night.code)).page!;
  expect(empty).toMatchObject({ leads: true, members: 0, version: 0, markets: [], sessions: [], scans: [], desk: null, results: false });
  await change(leader, night.code, 0, { markets: ['BTC-PERP', 'SOL-PERP'], results: true });
  const seen = await see(member, night.code);
  expect(seen).toMatchObject({
    leader: leader.address,
    page: { leads: false, members: null, version: 1, markets: ['BTC-PERP', 'SOL-PERP'] },
  });
  // Not one wallet of a member, in what the leader reads or another member does.
  const said = JSON.stringify([await see(leader, night.code), seen]).toLowerCase();
  for (const one of [member, left]) expect(said).not.toContain(one.address);

  await leave(left, night.code);
  for (const [who, code] of [
    [stranger, night.code],
    [left, night.code],
    [other, night.code],
    [member, day.code],
    [leader, day.code],
    [member, 'nobodysgroup'],
  ] as const) {
    expect(await see(who, code)).toEqual(NOBODY);
    expect(await refused(change(who, code, 1, { results: false }))).toMatch(/^404 desk\.not_found$/);
  }
  expect(await refused(change(member, night.code, 1, { markets: [] }))).toMatch(/^404 desk\.not_found$/);

  // A leader who leads it no more reads it like a stranger, and a group that is closed is closed to its members too.
  await world.sql`UPDATE partner_desk.desks SET leader = ${stranger.address} WHERE invite_code = ${night.code}`;
  expect(await see(leader, night.code)).toEqual(NOBODY);
  expect(await refused(change(leader, night.code, 1, { results: false }))).toMatch(/^404/);
  expect(await led(leader)).toEqual([]);
  await world.sql`UPDATE partner_desk.desks SET status = 'closed' WHERE invite_code = ${night.code}`;
  for (const who of [stranger, member]) expect(await see(who, night.code)).toEqual(NOBODY);
  expect(await led(stranger)).toEqual([]);
});

// Catches: a second device that writes an old page over a new one, and a lost answer that reads as a refusal.
it('a change replaces what it names, once, and never from an older page', async () => {
  const { world, start, see, change } = await open();
  const leader = await world.person();
  const { code } = await start(leader, 'Night desk');
  const sessions = [{ id: 's1', title: 'Weekly review', at: '2027-01-08T18:00:00.000Z', link: 'https://meet.example.com/a?b=1' }];
  const first = await change(leader, code, 0, { sessions });
  expect(first.page).toMatchObject({ version: 1, sessions });
  // The same words again: it is there already.
  expect(await change(leader, code, 0, { sessions })).toEqual(first);
  expect(await refused(change(leader, code, 0, { markets: ['ETH-PERP'] }))).toBe('409 page.changed');
  const both = await Promise.all([
    refused(change(leader, code, 1, { markets: ['ETH-PERP'] })),
    refused(change(leader, code, 1, { markets: ['SOL-PERP'] })),
  ]);
  expect(both.sort()).toEqual(['409 page.changed', 'answered']);
  expect((await see(leader, code)).page).toMatchObject({ version: 2, sessions });
  for (const link of ['http://meet.example.com', 'javascript:alert(1)', 'https://a:b@example.com', 'https://localhost/x'])
    expect(await refused(change(leader, code, 2, { sessions: [{ ...sessions[0]!, link }] })), link).toMatch(/^400/);
  // A second group under the same name is refused, so a press that got no answer makes no second one.
  expect(await refused(start(leader, 'Night desk'))).toMatch(/desk\.name_taken$/);
});
