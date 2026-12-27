/** The leaders the owner named get a larger part of the app fee for a time. It ends by itself, and nobody stands still. */
import { afterEach, describe, expect, it } from 'vitest';
import { addressOf, newWallet } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const refusedWith = (code: string) => expect.objectContaining({ code });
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

describe('the end of the time', () => {
  // Catches: the end of a leader's early time accepts a new split for a member who never accepted it, or goes on giving out the larger
  // part (project-state#5738); no ordinary test lets such a time end against the real service.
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
