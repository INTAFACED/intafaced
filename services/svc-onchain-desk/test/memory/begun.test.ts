import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { Address } from 'viem';
import type { z } from 'zod';
import type { beginSchema } from '@intafaced/onchain-desk-contract';
import { away, begin } from '../../src/domain/begun.js';
import { draftOrder } from '../../src/domain/orders.js';
import type { Sql } from '../../src/store/db.js';
import { MemoryDesk, migrated, PERSON, USDC, usdc, WETH } from './desk.js';
import { MemoryChain } from './memory-chain.js';

/** Orders that need transactions of their owner first, and an owner who leaves in between. */
const WALLET = PERSON.address.toLowerCase() as Address;
const OTHER: Address = `0x${'5'.repeat(40)}`;
const WEEK = 7 * 86_400;
const DAY = 86_400;
type Begin = z.output<typeof beginSchema>;
let sql: Sql;
let chain: MemoryChain;
let desk: MemoryDesk;
beforeAll(async () => {
  sql = await migrated(inject('postgres'));
});
afterAll(() => sql?.end());
beforeEach(async () => {
  chain = new MemoryChain(BigInt(Math.floor(Date.now() / 1000)));
  desk = new MemoryDesk(chain, sql);
  chain.people.add(WALLET);
  chain.give(USDC, WALLET, usdc(1_000));
  desk.setPrice(2_000);
  chain.mine(3);
  await desk.empty();
  await desk.settle();
});
const both = { sellToken: USDC.address, buyToken: WETH.address };
const weekly = async () => {
  const made = await desk.repeat({
    wallet: WALLET,
    sellPerPart: '50',
    parts: 4,
    everySeconds: WEEK,
    openForSeconds: 3_600,
    toleranceBps: 100,
    firstAt: null,
    leastPerPart: null,
  });
  const is: Begin = {
    ...both,
    id: made.planId,
    kind: 'repeat',
    sellAmount: '50',
    parts: 4,
    everySeconds: WEEK,
    price: null,
    validForSeconds: 3 * WEEK + 3_600,
    endsAt: made.terms.endsAt,
    opens: false,
  };
  return { made, is };
};
const limit = async () => {
  const made = await draftOrder(desk.app, { ...both, wallet: WALLET, sellAmount: '100', atLeast: '0.05', validForSeconds: DAY });
  const is: Begin = {
    ...both,
    id: made.uid,
    kind: 'limit',
    sellAmount: '100',
    parts: 1,
    everySeconds: null,
    price: '2000',
    validForSeconds: DAY,
    endsAt: made.terms.endsAt,
  };
  return { made, is };
};
const listed = async () => (await desk.view(WALLET)).begun.map((b) => b.id);

describe('an order that was begun and whose owner left before its last step', () => {
  // Catches: a permission without a word about the order it was given for, for whoever signs in again or takes another device.
  it('is found again until it is placed, and only by its own wallet', async () => {
    const { made, is } = await weekly();
    await begin(desk.app, WALLET, is);
    await begin(desk.app, WALLET, is);
    const [permission, place] = made.steps;
    expect(chain.send(WALLET, permission!.to as Address, permission!.data as Address).ok).toBe(true);
    await desk.settle();
    const view = await desk.view(WALLET);
    const { opens: _, ...asked } = is;
    expect(view.begun).toEqual([{ ...asked, open: false, before: [], beganAt: expect.any(Number), placed: false }]);
    expect(view.balances[0]).toMatchObject({ allowedForPlans: '200', neededForPlans: '0', planApproval: 'high' });
    expect((await desk.view(OTHER)).begun).toEqual([]);

    // While its block isn't counted yet it is said to be there, so nobody orders it a second time. It is never in both lists.
    expect(chain.send(WALLET, place!.to as Address, place!.data as Address).ok).toBe(true);
    const now = await desk.view(WALLET);
    expect([now.plans.map((p) => p.id), now.begun]).toEqual([
      [],
      [{ ...asked, open: false, before: [], beganAt: expect.any(Number), placed: true }],
    ]);
    await desk.settle();
    expect(await listed()).toEqual([]);
    await expect(away(desk.app, WALLET, made.planId)).rejects.toMatchObject({ code: 'onchain_desk.order_is_there' });
  });

  // Catches: the same order twice, because one device put it away and began it anew while another one was still at it.
  it('is never taken once it was put away, and another wallet can’t do that', async () => {
    const { is } = await limit();
    await begin(desk.app, WALLET, is);
    await away(desk.app, OTHER, is.id);
    expect(await listed()).toEqual([is.id]);
    await away(desk.app, WALLET, is.id);
    expect(await listed()).toEqual([]);
    await expect(begin(desk.app, WALLET, is)).rejects.toMatchObject({ code: 'onchain_desk.put_away' });
    // The very order that was put away, signed on the other device: it gets its permission, and then nobody takes it.
    await expect(
      desk.sign({ sell: USDC, buy: WETH, amount: '100', atLeast: '0.05', seconds: DAY, before: (uid) => put(uid) }),
    ).rejects.toMatchObject({ code: 'onchain_desk.put_away' });
    expect((await desk.view(WALLET)).orders).toEqual([]);
    // Whoever orders the same anew in the same block gets one with another number.
    const again = await limit();
    expect(again.made.uid).not.toBe(is.id);
    expect(again.made.order.validTo).toBeGreaterThan(is.endsAt);
    // One that nobody put away is taken as always, and then it can only be stopped.
    const { uid } = await desk.sign({ sell: USDC, buy: WETH, amount: '100', atLeast: '0.05', seconds: DAY + 60 });
    await expect(away(desk.app, WALLET, uid)).rejects.toMatchObject({ code: 'onchain_desk.order_is_there' });
  });
  const put = async (uid: string) => {
    await begin(desk.app, WALLET, { ...(await limit()).is, id: uid });
    await away(desk.app, WALLET, uid);
  };

  // Catches: two orders for one, because two devices went on with it at the same moment and each was told that it had put the old one away.
  it('gives its place to one other alone', async () => {
    const { is } = await limit();
    const id = (n: number) => `0x${n.toString(16).padStart(112, '0')}`;
    await begin(desk.app, WALLET, is);
    const [one, two] = [1, 2].map((n) => ({ ...is, id: id(n), instead: is.id })) as [Begin, Begin];
    const said = await Promise.allSettled([begin(desk.app, WALLET, one), begin(desk.app, WALLET, two)]);
    expect(said.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(said.find((x) => x.status === 'rejected')).toMatchObject({ reason: { code: 'onchain_desk.put_away' } });
    const [has, hasnt] = said[0].status === 'fulfilled' ? [one, two] : [two, one];
    // Asked again, because the answer was lost: each hears the same as before.
    await begin(desk.app, WALLET, has);
    await expect(begin(desk.app, WALLET, hasnt)).rejects.toMatchObject({ code: 'onchain_desk.put_away' });
    expect(await listed()).toEqual([has.id]);
    // Nobody takes the place of one that is there, that somebody else has, or that nobody knows.
    await expect(begin(desk.app, OTHER, { ...is, id: id(3), instead: has.id })).rejects.toMatchObject({ code: 'onchain_desk.put_away' });
    const { made, is: other } = await weekly();
    await begin(desk.app, WALLET, other);
    for (const step of made.steps) expect(chain.send(WALLET, step.to as Address, step.data as Address).ok).toBe(true);
    await desk.settle();
    await expect(begin(desk.app, WALLET, { ...other, id: id(4), instead: other.id })).rejects.toMatchObject({
      code: 'onchain_desk.order_is_there',
    });
    expect(await listed()).toEqual([has.id]);
  });

  // Catches: two orders for one, because the first device was still waiting for its wallet's yes when the second one took its place. Nobody can call that yes back.
  it('gives its place to nobody once a wallet was asked to place it, however long that takes and whatever is said of it later', async () => {
    const { made, is } = await weekly();
    const id = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
    const other = (n: number): Begin => ({ ...is, id: id(n), instead: is.id });
    const held = { code: 'onchain_desk.open_elsewhere' };
    await begin(desk.app, WALLET, is);
    await begin(desk.app, WALLET, { ...is, opens: true, number: 7 });
    expect(await sql`SELECT open, open_at::int AS at FROM onchain_desk.begun`).toMatchObject([{ open: true, at: 7 }]);
    await expect(begin(desk.app, WALLET, other(2))).rejects.toMatchObject(held);
    // The first page asks again for its permission, or is asked a second time: it goes on, and stays the only one.
    await begin(desk.app, WALLET, is);
    chain.goTo(chain.time + WEEK);
    await desk.settle();
    await expect(begin(desk.app, WALLET, { ...other(2), opens: true })).rejects.toMatchObject(held);
    expect((await desk.view(WALLET)).begun).toMatchObject([{ id: is.id, open: true }]);
    // What was confirmed in the wallet arrives, and then it is there once.
    expect(chain.send(WALLET, made.steps[1]!.to as Address, made.steps[1]!.data as Address).ok).toBe(true);
    await desk.settle();
    await expect(begin(desk.app, WALLET, other(3))).rejects.toMatchObject({ code: 'onchain_desk.order_is_there' });
    // The first page slept through all of that, and wants its wallet to place the very same one again.
    await expect(begin(desk.app, WALLET, { ...is, opens: true })).rejects.toMatchObject({ code: 'onchain_desk.order_is_there' });
  });

  it('is taken back from everywhere while a wallet is still asked, and says that it may arrive all the same', async () => {
    const { is } = await weekly();
    await begin(desk.app, WALLET, { ...is, opens: true });
    await expect(away(desk.app, OTHER, is.id)).resolves.toEqual({ away: true, mayStillCome: false });
    await expect(away(desk.app, WALLET, is.id)).resolves.toEqual({ away: true, mayStillCome: true });
    await expect(away(desk.app, WALLET, is.id)).resolves.toEqual({ away: true, mayStillCome: true });
    expect(await listed()).toEqual([]);
    // Neither its own page nor another one gets a yes for it again.
    for (const next of [
      { ...is, opens: true },
      { ...is, id: `0x${'2'.repeat(64)}`, instead: is.id },
    ])
      await expect(begin(desk.app, WALLET, next)).rejects.toMatchObject({ code: 'onchain_desk.put_away' });
    const { is: quiet } = await weekly();
    await begin(desk.app, WALLET, { ...quiet, id: `0x${'3'.repeat(64)}` });
    await expect(away(desk.app, WALLET, `0x${'3'.repeat(64)}`)).resolves.toEqual({ away: true, mayStillCome: false });
  });

  // Catches: both hear a yes, because one of the two was read before the other was written.
  it('goes to one of two that ask in the same moment, one for its wallet and one for its place', async () => {
    const { is } = await weekly();
    for (let n = 1; n <= 20; n += 1) {
      const [one, two] = [n, n + 100].map((i) => `0x${i.toString(16).padStart(64, '0')}`) as [string, string];
      await begin(desk.app, WALLET, { ...is, id: one });
      const asked = [
        () => begin(desk.app, WALLET, { ...is, id: one, opens: true }),
        () => begin(desk.app, WALLET, { ...is, id: two, instead: one, opens: true }),
      ];
      const said = await Promise.allSettled((n % 2 ? asked : asked.reverse()).map((ask) => ask()));
      expect(said.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      expect(await listed()).toHaveLength(1);
      await away(desk.app, WALLET, (await listed())[0]!);
    }
  });

  // Catches: a page from before this rule, which asks its wallet without saying so.
  it('takes no repeated order and no stop from a page that doesn’t say whether it asks a wallet', async () => {
    const { opens: _, ...old } = (await weekly()).is;
    await expect(begin(desk.app, WALLET, old)).rejects.toMatchObject({ code: 'onchain_desk.app_old' });
    await expect(begin(desk.app, WALLET, { ...old, kind: 'stop', parts: 1, everySeconds: null })).rejects.toMatchObject({
      code: 'onchain_desk.app_old',
    });
    expect(await listed()).toEqual([]);
  });

  // Catches: two orders for one, because its owner went on twice and only the last one before was looked for. What stood in front of a wallet can still arrive.
  it('is over as soon as any that came before it is there', async () => {
    const { made, is } = await weekly();
    const id = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
    await begin(desk.app, WALLET, is);
    const [second, third] = [
      { ...is, id: id(2), instead: is.id },
      { ...is, id: id(3), instead: id(2) },
    ] as [Begin, Begin];
    await begin(desk.app, WALLET, second);
    await begin(desk.app, WALLET, third);
    expect((await desk.view(WALLET)).begun).toMatchObject([{ id: id(3), before: [is.id, id(2)] }]);
    // Asked again, it keeps those that it had.
    await begin(desk.app, WALLET, third);
    for (const step of made.steps) expect(chain.send(WALLET, step.to as Address, step.data as Address).ok).toBe(true);
    await desk.settle();
    const isThere = { code: 'onchain_desk.order_is_there' };
    await expect(begin(desk.app, WALLET, third)).rejects.toMatchObject(isThere);
    await expect(begin(desk.app, WALLET, { ...is, id: id(4), instead: id(3) })).rejects.toMatchObject(isThere);
    // It is still there to be put away, and the one that arrived isn't, also after its own row is gone.
    expect(await listed()).toEqual([id(3)]);
    await away(desk.app, WALLET, id(3));
    const { is: other } = await limit();
    await begin(desk.app, WALLET, other);
    await expect(away(desk.app, WALLET, is.id)).rejects.toMatchObject(isThere);
    expect(await listed()).toEqual([other.id]);
  });

  // Catches: a permission that is called another app's and grows with every order that its owner left half way.
  it('leaves a permission that is known to be ours', async () => {
    const { made, is } = await limit();
    await begin(desk.app, WALLET, is);
    expect(chain.send(WALLET, made.steps[0]!.to as Address, made.steps[0]!.data as Address).ok).toBe(true);
    await desk.settle();
    const dollars = async () => (await desk.view(WALLET)).balances[0];
    expect(await dollars()).toMatchObject({ allowedForOrders: '100', neededForOrders: '0', orderApproval: 'high' });
    await away(desk.app, WALLET, is.id);
    expect(await dollars()).toMatchObject({ orderApproval: 'high' });
    // One that was begun without a permission hides nothing of the one before it.
    await begin(desk.app, WALLET, { ...is, id: `0x${'7'.repeat(112)}`, sellAmount: '30' });
    expect(await dollars()).toMatchObject({ orderApproval: 'high' });
    const next = await limit();
    expect(next.made.steps).toEqual([]);
  });

  // Catches: a list that grows without an end, or one that holds what is over.
  it('is gone once its time is over, and there are never more than a few dozen', async () => {
    const { is } = await limit();
    await begin(desk.app, WALLET, { ...is, endsAt: Number(chain.time) + 600 });
    expect(await listed()).toHaveLength(1);
    chain.goTo(chain.time + 700);
    await desk.settle();
    expect(await listed()).toEqual([]);
    const id = (n: number) => `0x${n.toString(16).padStart(112, '0')}`;
    for (let n = 1; n <= 50; n += 1) await begin(desk.app, WALLET, { ...is, id: id(n) });
    await expect(begin(desk.app, WALLET, { ...is, id: id(51) })).rejects.toMatchObject({ code: 'onchain_desk.too_many_orders' });
    await expect(begin(desk.app, WALLET, { ...is, endsAt: 1 })).rejects.toMatchObject({ code: 'onchain_desk.validity_refused' });
  });
});
