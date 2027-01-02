/** The leaders the owner named get a larger part of the app fee for a time. It ends by itself, and nobody stands still. */
import { afterEach, describe, expect, it } from 'vitest';
import { until } from '@intafaced/feature-test-kit';
import { addressOf, newWallet } from '../support/client.js';
import { World } from '../support/world.js';
import { PARTNER_DESK_TERMS_OF_ACCOUNT } from '@intafaced/partner-desk-contract';
import { SECRET, asService } from '../support/elsewhere.js';

let world: World;
afterEach(() => world?.close());
const refusedWith = (code: string) => expect.objectContaining({ code });

/** A service that names these leaders. The test's own settings are 80% for everybody and 90% for two early leaders, for 365 days. */
async function named(count: number, settings: Record<string, string> = {}) {
  const wallets = Array.from({ length: count }, newWallet);
  world = await World.open({ PARTNER_DESK_EARLY_LEADERS: wallets.map(addressOf).join(', '), ...settings });
  const leaders = [];
  for (const wallet of wallets) leaders.push(await world.person('0', wallet));
  return leaders;
}

// Catches: a share that is one number for everybody, or a changed setting that reaches into terms members said yes to.
it('each leader gives out as much as the owner gave them, and what stands stays', async () => {
  const [known, early] = [newWallet(), newWallet()];
  world = await World.open({
    PARTNER_DESK_LEADER_SHARE_MAX: '25000',
    PARTNER_DESK_LEADER_SHARES: `${addressOf(known)}=60000`,
    PARTNER_DESK_EARLY_SHARE: '70000',
    PARTNER_DESK_EARLY_LEADERS: addressOf(early),
  });
  const most = async (who: Awaited<ReturnType<World['person']>>, name: string, share: number) => {
    await expect(who.createDesk(name, [{ address: who.address, share: share + 1 }])).rejects.toEqual(
      refusedWith('split.shares_above_leader_part'),
    );
    return who.createDesk(name, [{ address: who.address, share }]);
  };
  const anybody = await world.person('0');
  expect((await most(anybody, 'Anybody', 25_000)).leaderPart).toMatchObject({ share: 25_000, until: null });
  const named = await world.person('0', known),
    desk = await most(named, 'Known', 60_000),
    member = await world.member(desk);
  expect(desk.leaderPart).toMatchObject({ share: 60_000, until: null });
  expect((await most(await world.person('0', early), 'Early', 70_000)).leaderPart).toMatchObject({
    share: 70_000,
    afterwardsPercent: '25%',
  });

  await world.restart(undefined, { PARTNER_DESK_LEADER_SHARES: '' });
  const now = await named.get<typeof desk>(`/v1/desks/${desk.id}`);
  expect(now.split).toEqual(desk.split);
  expect(now.leaderPart).toMatchObject({ share: 25_000 });
  expect(await member.get('/v1/me')).toMatchObject({ termsToAccept: null, memberOf: { terms: { recipients: [{ share: 60_000 }] } } });
});

describe('the end of the time', () => {
  // Catches: the end of a leader's early time accepts a new split for a member who never accepted it, or goes on giving out the larger
  // part; no ordinary test lets such a time end against the real service.
  it('a member who had not accepted the leader’s last split still has to', async () => {
    const [leader] = await named(1);
    const desk = await leader!.createDesk('Early desk', [{ address: leader!.address, share: 70_000 }]);
    const member = await world.member(desk);
    await leader!.newSplit(desk.id, [{ address: leader!.address, share: 90_000 }]);
    await world.set({ clockOffsetMs: Date.parse(desk.leaderPart!.until!) - Date.now() + 1_000 });
    await expect(member.prepare('k')).rejects.toEqual(refusedWith('split.not_accepted'));
    expect(await member.get('/v1/me')).toMatchObject({ termsToAccept: { version: 3, terms: { recipients: [{ share: 80_000 }] } } });
  });

  // Catches: the larger part that goes on for good in INTAFACED's own app, which asks for the terms a member accepted and not for the newest.
  it.each([
    ['gives out less', 60_000, 60_000],
    ['gives out as much as before', 90_000, 80_000],
  ])('it ends for a member on older terms too, when the newest split %s', async (_, newest, newestAfter) => {
    const [leader] = await named(1, { INTERNAL_SERVICE_SECRET: SECRET });
    const at = (share: number) => [{ address: leader!.address, share }];
    const desk = await leader!.createDesk('Early desk', at(90_000));
    const older = await world.member(desk);
    await leader!.newSplit(desk.id, at(newest));
    const newer = await world.member(desk);
    const inTheApp = async (who: typeof older) =>
      (
        await asService<{ terms: { version: number; recipients: unknown[] } }>(world, PARTNER_DESK_TERMS_OF_ACCOUNT.path, {
          account: who.address,
        })
      ).terms;
    expect(await inTheApp(older)).toMatchObject({ version: 1, recipients: at(90_000) });

    await world.set({ clockOffsetMs: Date.parse(desk.leaderPart!.until!) - Date.now() + 1_000 });
    await until(
      'the smaller part',
      () => inTheApp(older),
      (terms) => terms.version !== 1,
    );
    expect(await inTheApp(older)).toMatchObject({ recipients: at(80_000) });
    expect(await inTheApp(newer)).toMatchObject({ recipients: at(newestAfter) });
    // The newest split stays the newest: who took it is asked nothing, and who did not still has it to accept.
    expect(await newer.get('/v1/me')).toMatchObject({ termsToAccept: null, memberOf: { terms: { recipients: at(newestAfter) } } });
    expect(await older.get('/v1/me')).toMatchObject({
      termsToAccept: { terms: { recipients: at(newestAfter) } },
      memberOf: { terms: { recipients: at(80_000) } },
    });
    await newer.prepare('after-the-end');
  });
});
