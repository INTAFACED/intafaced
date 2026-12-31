/**
 * Two copies of the service on one database, as whenever a new version starts before the old one has ended. Whatever one of them says or does
 * has to be true for both.
 */
import { afterEach, expect, it } from 'vitest';
import type { OrderView } from '@intafaced/partner-desk-contract';
import type { Person } from '../support/client.js';
import { throughout, until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const orders = async () => (await world.venueState()).orders.length;
/** Says how it ended, and never throws. */
const ended = (what: Promise<OrderView>) =>
  what.then(
    (o) => ({ state: o.state as string, message: '' }),
    (e: Error) => ({ state: 'refused', message: e.message }),
  );

/**
 * A member, and a second copy that is held up when it asks about this member's account for the first or the second time, until `goOn`: first
 * it wants to know who pays for the questions, and later what the account holds just before the order.
 */
async function heldUp(question = 1) {
  world = await World.open();
  const { member } = await world.desk();
  const p = await member.prepare('k');
  const signature = await member.sign(p);
  let [waits, asked, goOn]: [boolean, number, () => void] = [false, 0, () => undefined];
  const gate = new Promise<void>((r) => (goOn = r));
  const other = await world.copy(async (type, user) => {
    if (type !== 'clearinghouseState' || user !== member.address || waits || (asked += 1) < question) return;
    waits = true;
    await gate;
  });
  const here = member.base;
  const at = async <T>(base: string, run: (m: Person) => Promise<T>): Promise<T> => {
    member.base = base;
    try {
      return await run(member);
    } finally {
      member.base = here;
    }
  };
  const submit = (base: string) => at(base, (m) => ended(m.submit(p.order.id, signature)));
  const first = submit(other);
  await until(
    'the other copy to be held up',
    async () => waits,
    (is) => is,
  );
  return { member, submit: () => submit(here), first, goOn };
}

it.each([1, 2])(
  'one says that nothing was sent while the other one is about to send, at question %i: that one does not send it any more',
  async (question) => {
    const { member, submit, first, goOn } = await heldUp(question);
    await world.set({ failing: ['exchangeStatus'] });
    expect(await submit()).toMatchObject({ state: 'refused', message: expect.stringMatching(/Nothing was sent\.$/) });
    await world.set({ failing: [] });
    // The member acts on that sentence.
    expect((await member.trade('instead')).state).toBe('filled');
    goOn();
    // It does not say that nothing was sent either: that is not its business any more.
    const late = await first;
    expect(late).toMatchObject({ state: 'refused', message: expect.stringMatching(/from an earlier attempt/) });
    expect(late.message).not.toMatch(/nothing was sent/i);
    expect(new Set(await throughout(2_000, orders))).toEqual(new Set([1]));
    // The order itself is not lost: whoever still wants it can send it.
    expect((await submit()).state).toBe('filled');
    expect(await orders()).toBe(2);
  },
);

it('a request that carries an old number, or none, does nothing, however late it arrives; the one with the new number goes', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const p = await member.prepare('k');
  const signature = await member.sign(p);
  await world.set({ failing: ['exchangeStatus'] });
  await expect(member.submit(p.order.id, signature)).rejects.toMatchObject({ code: 'venue.unavailable', details: { attempt: 1 } });
  await world.set({ failing: [] });
  // Its body says number 0, wherever it was since.
  await expect(member.submit(p.order.id, signature, 0)).rejects.toMatchObject({ code: 'order.attempt_old', details: { attempt: 1 } });
  expect(await orders()).toBe(0);
  expect((await member.prepare('k')).attempt).toBe(1);
  expect((await member.submit(p.order.id, signature, 1)).state).toBe('filled');
  // Once it is there, the number is of no importance: whoever asks is shown the order.
  expect((await member.submit(p.order.id, signature, 0)).state).toBe('filled');

  // The same for a fee approval.
  const other = await world.person();
  const { approval } = await other.join(desk.id, desk.inviteCode);
  await expect(other.approve(desk.id, approval!, leader.wallet)).rejects.toMatchObject({
    code: 'approval.signature_wrong',
    details: { attempt: 1 },
  });
  other.attempts.clear();
  await expect(other.approve(desk.id, approval!)).rejects.toMatchObject({ code: 'approval.attempt_old', details: { attempt: 1 } });
  expect((await other.approve(desk.id, approval!)).state).toBe('confirmed');
});

it('one sends it while the other one is held up: the other one shows how that ended, and there is one order', async () => {
  const { submit, first, goOn } = await heldUp();
  expect((await submit()).state).toBe('filled');
  goOn();
  expect((await first).state).toBe('filled');
  expect(await orders()).toBe(1);
});
