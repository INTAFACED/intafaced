/** The leaders the owner named get a larger part of the app fee for a time. It ends by itself, and nobody stands still. */
import { afterEach, describe, expect, it } from 'vitest';
import type { DeskView, InviteView } from '@intafaced/partner-desk-contract';
import { type ApiError, Person, addressOf, call, newWallet } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const DAY = 86_400_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const refusedWith = (code: string) => expect.objectContaining({ code });
const deskOf = (leader: Person, id: string) => leader.get<DeskView>(`/v1/desks/${id}`);
const me = (who: Person) => who.get<{ leaderPart: DeskView['leaderPart'] }>('/v1/me');
/** Only sees the venue's new time after a second. */
const later = async (ms: number) => {
  await world.set({ clockOffsetMs: ms });
  await pause(1_200);
};

/** A service that names these leaders. The test's own settings are 80% for everybody and 90% for two early leaders, for 365 days. */
async function named(count: number, settings: Record<string, string> = {}) {
  const wallets = Array.from({ length: count }, newWallet);
  world = await World.open({ PARTNER_DESK_EARLY_LEADERS: wallets.map(addressOf).join(', '), ...settings });
  const leaders = [];
  for (const wallet of wallets) leaders.push(await world.person('0', wallet));
  return leaders;
}

describe('who is an early leader', () => {
  it('is named by the owner; everybody else gets the ordinary part from the start', async () => {
    const [early] = await named(1);
    const other = await world.person('0');
    expect((await me(early!)).leaderPart).toMatchObject({ share: 90_000, until: null, notice: expect.stringContaining('90%') });
    expect((await me(other)).leaderPart).toMatchObject({ share: 80_000, until: null, notice: null });
    await expect(other.createDesk('Too much', [{ address: other.address, share: 90_000 }])).rejects.toEqual(
      refusedWith('split.shares_above_leader_part'),
    );
    const desk = await early!.createDesk('First', [{ address: early!.address, share: 90_000 }]);
    const days = (Date.parse(desk.leaderPart!.until!) - Date.now()) / DAY;
    expect(days).toBeGreaterThan(364.9);
    expect(days).toBeLessThan(365.1);
    // A second desk starts nothing new.
    await later(10 * DAY);
    const second = await early!.createDesk('Second', [{ address: early!.address, share: 90_000 }]);
    expect(second.leaderPart!.until).toBe(desk.leaderPart!.until);
  });

  it('keeps a time that has begun when the name is taken off the list; one that has not begun is gone', async () => {
    const [begun, waiting] = await named(2);
    await begun!.createDesk('First', [{ address: begun!.address, share: 90_000 }]);
    world.settings.PARTNER_DESK_EARLY_LEADERS = '';
    await world.restart();
    expect((await me(begun!)).leaderPart).toMatchObject({ share: 90_000, until: expect.any(String) });
    expect((await me(waiting!)).leaderPart).toMatchObject({ share: 80_000, until: null, notice: null });
    await begun!.createDesk('Second', [{ address: begun!.address, share: 90_000 }]);
    // Whatever the owner sets later, this leader keeps what was promised.
    world.settings.PARTNER_DESK_EARLY_SHARE = '85000';
    await world.restart();
    expect((await me(begun!)).leaderPart).toMatchObject({ share: 90_000 });
    // Unless everybody gets more by then.
    Object.assign(world.settings, { PARTNER_DESK_EARLY_SHARE: '95000', PARTNER_DESK_LEADER_SHARE_MAX: '95000' });
    await world.restart();
    expect((await me(begun!)).leaderPart).toMatchObject({ share: 95_000 });
    await begun!.createDesk('Third', [{ address: begun!.address, share: 95_000 }]);
  });

  it('two who take the last place in the same moment: only one gets it', async () => {
    const [first, second] = await named(2);
    // Somebody named before, whose time has begun, holds one of the two places.
    await world.sql`INSERT INTO partner_desk.early_leaders (leader, since_ms, until_ms, share, later_share)
                    VALUES (${addressOf(newWallet())}, 1, ${Date.now() + DAY}, 90000, 80000)`;
    const open = (who: Person) =>
      who.createDesk('Same moment', [{ address: who.address, share: 90_000 }]).then(
        () => 'ok',
        (e: ApiError) => e.code,
      );
    expect((await Promise.all([open(first!), open(second!)])).sort()).toEqual(['ok', 'split.shares_above_leader_part']);
    expect(await world.sql`SELECT 1 FROM partner_desk.early_leaders`).toHaveLength(2);
  });

  it('more names than places, or an early part below the ordinary one: the service does not start', async () => {
    await expect(named(3)).rejects.toThrow(/names 3 wallets, and PARTNER_DESK_EARLY_MOST allows 2/);
    await expect(named(1, { PARTNER_DESK_EARLY_SHARE: '70000' })).rejects.toThrow(/early leaders would get less/);
    world = await World.open();
  });
});

describe('the end of the time', () => {
  it('is known from the first day, comes by itself, and nobody signs or waits', async () => {
    const [leader] = await named(1);
    const friend = addressOf(newWallet());
    await world.give(friend, '0');
    const desk = await leader!.createDesk('Early desk', [
      { address: leader!.address, share: 60_000 },
      { address: friend, share: 30_000 },
    ]);
    const small = await leader!.createDesk('Small part', [{ address: leader!.address, share: 40_000 }]);
    const end = Date.parse(desk.leaderPart!.until!);
    const invite = await call<InviteView>(world.serviceUrl, 'GET', `/v1/invites/${desk.inviteCode}`);
    expect(invite.terms.change).toMatchObject({ on: desk.leaderPart!.until, recipients: [{ share: 53_334 }, { share: 26_666 }] });
    expect(invite.terms.words.join(' ')).toContain('from 90% to 80% of the app fee, by itself. What you pay stays the same');
    expect((await call<InviteView>(world.serviceUrl, 'GET', `/v1/invites/${small.inviteCode}`)).terms.change).toBeNull();

    const member = await world.member(desk);
    await member.trade('early');
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    await until(
      'the check',
      () => leader!.statement(desk.id),
      (s) => s.result === 'adds_up',
    );

    await later(end - Date.now() - 31 * DAY);
    expect((await deskOf(leader!, desk.id)).leaderPart!.notice).toBeNull();
    await later(end - Date.now() - 29 * DAY);
    expect((await deskOf(leader!, desk.id)).leaderPart!.notice).toContain('goes from 90% to 80%. It happens by itself');

    // The first order after the end, before anything else had time to notice it.
    await world.set({ clockOffsetMs: end - Date.now() + 1_000 });
    await pause(1_000);
    const after = await member.trade('after');
    expect(after).toMatchObject({ state: 'filled', splitVersion: 2 });
    await world.fill(resting.venueOrderId, '0.02');
    const filled = await until(
      'the waiting order',
      () => member.order(resting.id),
      (o) => o.state === 'filled' && o.paid.length === 3,
    );
    // Signed before the end, so it keeps the larger part. The new one pays the smaller part, and the member pays the same.
    const paid = (o: typeof filled, address: string) => o.paid.find((p) => p.address === address)!.amount;
    expect([paid(filled, leader!.address), paid(filled, friend), filled.appFee]).toEqual(['0.3', '0.15', '0.5']);
    const now = await member.order(after.id);
    expect([paid(now, leader!.address), paid(now, friend), now.appFee]).toEqual(['0.26667', '0.13333', '0.5']);
    expect(await member.get('/v1/me')).toMatchObject({
      termsToAccept: null,
      approvalNeeded: false,
      approvalStillToSign: null,
      memberOf: { splitVersion: 2, terms: { change: null } },
    });

    expect(await deskOf(leader!, desk.id)).toMatchObject({
      split: { version: 2, recipients: [{ share: 53_334 }, { share: 26_666 }] },
      leaderPart: { share: 80_000, until: null, notice: expect.stringContaining('is 80%, no longer 90%') },
    });
    expect((await deskOf(leader!, small.id)).split.version).toBe(1);
    await expect(leader!.newSplit(desk.id, [{ address: leader!.address, share: 90_000 }])).rejects.toEqual(
      refusedWith('split.shares_above_leader_part'),
    );
    const s = await until(
      'the check after it',
      () => leader!.statement(desk.id),
      (x) => x.result !== 'pending' && x.totals.orders === 3,
    );
    expect(s.recipients.map((r) => r.check.difference)).toEqual(['0', '0']);
    // The owner changes everybody's part afterwards: the notice names what a new split can really give out.
    world.settings.PARTNER_DESK_LEADER_SHARE_MAX = '75000';
    await world.restart();
    expect((await deskOf(leader!, desk.id)).leaderPart).toMatchObject({
      share: 75_000,
      notice: expect.stringContaining('With a new split you may give out up to 75%'),
    });
    await expect(leader!.newSplit(small.id, [{ address: leader!.address, share: 76_000 }])).rejects.toEqual(
      refusedWith('split.shares_above_leader_part'),
    );
    await leader!.newSplit(small.id, [{ address: leader!.address, share: 75_000 }]);
  });

  it('six members who order in the same moment get one new split, and a restart in between changes nothing', async () => {
    const [leader] = await named(1);
    const desk = await leader!.createDesk('Early desk', [{ address: leader!.address, share: 90_000 }]);
    const members = [];
    for (let i = 0; i < 6; i += 1) members.push(await world.member(desk));
    await world.set({ clockOffsetMs: Date.parse(desk.leaderPart!.until!) - Date.now() + 1_000 });
    await world.restart();
    const orders = await Promise.all(members.map((m) => m.trade('after')));
    expect(orders.map((o) => [o.state, o.splitVersion])).toEqual(orders.map(() => ['filled', 2]));
    expect(await world.sql`SELECT 1 FROM partner_desk.desk_splits WHERE desk_id = ${desk.id}`).toHaveLength(2);
  });

  it('a member who had not accepted the leader’s last split still has to', async () => {
    const [leader] = await named(1);
    const desk = await leader!.createDesk('Early desk', [{ address: leader!.address, share: 70_000 }]);
    const member = await world.member(desk);
    await leader!.newSplit(desk.id, [{ address: leader!.address, share: 90_000 }]);
    await later(Date.parse(desk.leaderPart!.until!) - Date.now() + 1_000);
    await expect(member.prepare('k')).rejects.toEqual(refusedWith('split.not_accepted'));
    expect(await member.get('/v1/me')).toMatchObject({ termsToAccept: { version: 3, terms: { recipients: [{ share: 80_000 }] } } });
  });
});
