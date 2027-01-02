import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { newKey } from './practice-town/people.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** “7 days free” is kept to the hour, and given to each of them once. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

const DAY = 86_400n;
const now = () => w.app.head?.time ?? 0n;
const secondsOf = (at: string | null | undefined) => BigInt(Date.parse(at ?? '') / 1000);
const club = async (more: Record<string, unknown> = {}) => {
  const maya = await w.person('maya');
  return { maya, ...(await w.club(maya, { every: 'week', freeDays: 7, ...more })) };
};
const looks = async (who: Human | Stranger, code: string, more: Record<string, unknown> = {}) => {
  const id = randomUUID();
  const open = 'browser' in who;
  const body = { id, ...(open ? { wallet: who.wallet.address } : {}), ...more };
  return { id, ...(await w.ok(who, open ? call.OPEN_BUYS_CREATE : call.BUYS_CREATE, { params: { code }, body })) };
};
const stops = (who: Human | Stranger, id: string) =>
  w.ok(who, 'browser' in who ? call.OPEN_BUY_STOP : call.BUY_STOP, { params: { id }, body: {} });

it('all of them, from the yes on, and what was read too long before is read again', async () => {
  const { maya, offer } = await club();
  const [sam, tom] = [await w.stranger(100), await w.stranger(100)];
  const [soon, late] = [await looks(sam, offer.code), await looks(tom, offer.code)];
  expect([soon.purchase.freeDays, soon.purchase.state]).toEqual([7, 'to_sign']);
  await w.wait(500n);
  const at = now();
  const signed = await w.sign(sam, soon.id, soon.toSign.slice(0, 1));
  expect(secondsOf(signed.paidUntil)).toBeGreaterThanOrEqual(at + 7n * DAY);
  await w.wait(200n);
  expect((await w.ok(tom, call.OPEN_BUY_WORDS, { params: { id: late.id }, body: {} })).toSign).toEqual([]);
  const says = { params: { id: late.id }, body: await w.signed(tom.wallet, late.toSign) };
  expect(await w.no(tom, call.OPEN_BUY_SIGN, says)).toBe('409 get_paid.over');

  await w.join(sam, soon.id);
  await w.until('them to be in', sam, soon.id, (p) => p.seat?.state === 'in');
  await w.wait(at + 7n * DAY - now() - 60n);
  await w.rounds(3);
  expect(await w.balance(maya)).toBe(0n);
  await w.wait(1_000n);
  await w.until('the first week', sam, soon.id, (p) => p.payments[0]?.state === 'arrived');
});

// Catches: everybody in their free days dropped without a word, because nothing of theirs had been paid yet when the seller changed wallets.
it('a member in their free days pays by what they signed, also after the seller changed wallets', async () => {
  const { maya, offer } = await club();
  const [sam, own] = [await w.stranger(100), privateKeyToAccount(generatePrivateKey())];
  const { id, toSign } = await looks(sam, offer.code);
  await w.sign(sam, id, toSign.slice(0, 1));
  await w.join(sam, id);
  await w.until('them to be in', sam, id, (p) => p.seat?.state === 'in');

  const at = Math.floor(Date.now() / 1000);
  const { network } = await w.ok(maya, call.MORNING_READ);
  const typedData = call.paidIntoData({ wallet: own.address, seller: maya.handle, at, network });
  const { signatures } = await w.signed(own, [{ id, typedData }]);
  await w.ok(maya, call.PAID_INTO_SET, { body: { wallet: own.address, at, signature: signatures[0]?.signature } });
  await w.nextWalletCounts(maya);
  await w.wait(7n * DAY + 1_000n);
  await w.until('the first week', sam, id, (p) => p.payments[0]?.state === 'arrived');
  expect([await w.balance(maya), await w.balance({ wallet: own })]).toEqual([usd(50), 0n]);
});

// Catches: a place that is free for good, by a new purchase each week.
it('once for an account, for a wallet, and for whoever comes to the door', async () => {
  const { maya, offer, group } = await club();
  const ada = await w.person('ada', 100);
  const first = await w.buy(ada, offer.code);
  const [account, sam] = [newKey(), await w.stranger(100)];
  await w.join(ada, first, account);
  await w.until('them to be in', ada, first, (p) => p.seat?.state === 'in');
  await stops(ada, first);

  // While the free days last, the same person comes with an address that nothing lies at.
  const lia = await w.stranger();
  const theirs = await looks(lia, offer.code, { later: true });
  expect(theirs.purchase.freeDays).toBe(7);
  await w.sign(lia, theirs.id, theirs.toSign.slice(0, 1));
  const second = (await w.read(lia, theirs.id)).seat?.door ?? '';
  await w.chat(account, second, 'open');
  const told = await until('an answer', () => w.chat(account, second, 'look'), { good: (c) => c.said.length > 0 });
  expect(told.said.at(-1)?.words).toMatch(/^You had your free days here already, so this place opens on \d+ \p{L}+, /u);
  expect((await w.read(lia, theirs.id)).seat?.state).toBe('link');
  // Another person comes in by that very place.
  await w.join(lia, theirs.id, newKey());
  await w.until('somebody else to be in', lia, theirs.id, (p) => p.seat?.state === 'in');

  await w.wait(7n * DAY + 700n);
  await w.until('the first one to be over', ada, first, (p) => p.state === 'over');
  // Another link for the same rooms gives them no second time either.
  const other = await w.offer(maya, { kind: 'member', every: 'month', title: 'Alpha', group: group.id, freeDays: 14 });
  for (const code of [offer.code, other.code]) {
    const again = await looks(ada, code);
    expect([again.purchase.freeDays, secondsOf(again.purchase.payments[0]?.startsAt) <= now() + 60n]).toEqual([0, true]);
  }
  const before = await w.balance(maya);
  const id = await w.buy(ada, offer.code);
  await w.join(ada, id, account);
  await w.until('the first week', ada, id, (p) => p.payments[0]?.state === 'arrived');
  expect((await w.balance(maya)) - before).toBe(usd(50));

  // A wallet without an account: the same. From an address the money has to come first then.
  await w.buy(sam, offer.code).then((one) => stops(sam, one));
  const more = await w.person('bob', 100);
  const [one, two] = [await looks(more, offer.code), await looks(more, other.code)];
  expect([one.purchase.freeDays, two.purchase.freeDays]).toEqual([7, 14]);
  // Two were opened side by side, and only one of them is signed with its free days.
  await w.sign(more, one.id, one.toSign.slice(0, 1));
  expect(await w.no(more, call.BUY_SIGN, { params: { id: two.id }, body: await w.signed(more.wallet, two.toSign) })).toBe(
    '409 get_paid.over',
  );
});

// Catches: somebody who is in, is told to open the chat, and is out some days later without a word about the price.
it('the price falls in the free days: they are told, sign the lower one when it is due, and stay in', async () => {
  const { maya, offer } = await club({ amount: '50' });
  const sam = await w.person('sam', 100);
  const id = await w.buy(sam, offer.code);
  await w.join(sam, id);
  await w.until('them to be in', sam, id, (p) => p.seat?.state === 'in');
  await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '30' } });
  expect(await w.read(sam, id)).toMatchObject({ state: 'on', asks: 'cheaper', amount: '30' });
  await w.wait(8n * DAY);
  const due = await w.until('the first payment to wait', sam, id, (p) => p.state === 'short');
  expect(due).toMatchObject({ asks: 'cheaper', seat: { state: 'in' } });
  expect(due.payments[0]).toMatchObject({ state: 'held', why: 'price' });
  expect(due.outAt).not.toBeNull();
  const { toSign } = await w.ok(sam, call.BUY_WORDS, { params: { id }, body: {} });
  await w.sign(sam, id, toSign);
  await w.until('the first week', sam, id, (p) => p.state === 'on' && p.payments[0]?.state === 'arrived');
  expect(await w.balance(maya)).toBe(usd(30));
});

// Catches: anybody who types in the address of a wallet and hears what its owner has bought, had for free or signed away here, or keeps them out.
it('whoever only names a wallet hears nothing about it, and keeps nobody out, and its owner hears it once they have signed', async () => {
  const { maya, offer, group } = await club();
  const plain = await w.offer(maya, { kind: 'member', every: 'week', title: 'Beta', amount: '50' });
  const coffee = await w.offer(maya, { amount: '60' });
  const ada = await w.person('ada', 100);
  await w.buy(ada, offer.code);
  const first = await w.buy(ada, plain.code);
  await w.until('the first week', ada, first, (p) => p.state === 'on');
  await w.chain.automine(false);
  const going = await w.buy(ada, (await w.offer(maya, { amount: '45' })).code);

  const names = (wallet: typeof ada.wallet): Stranger => ({ browser: newKey(), wallet });
  const eve = names(ada.wallet);
  const sees = async (who: Stranger, code: string) => {
    const { purchase } = await looks(who, code);
    return [purchase.state, purchase.freeDays];
  };
  // The same as for a wallet that has never been here, with as much in it.
  expect([await sees(eve, offer.code), await sees(eve, plain.code)]).toEqual([
    ['to_sign', 7],
    ['to_sign', 0],
  ]);
  const dear = { params: { code: coffee.code }, body: { id: randomUUID(), wallet: ada.wallet.address } };
  expect(await w.no(eve, call.OPEN_BUYS_CREATE, dear)).toBe('409 get_paid.not_enough');
  await w.chain.automine(true);
  await w.chain.mine(1);
  await w.until('it to arrive', ada, going, (p) => p.state === 'on');

  // With free days none of these needs any money.
  const opens = () => ({ params: { code: offer.code }, body: { id: randomUUID(), wallet: ada.wallet.address } });
  for (let i = 0; i < 30; i++) await w.ask(eve, call.OPEN_BUYS_CREATE, opens());
  expect(await w.no(eve, call.OPEN_BUYS_CREATE, opens())).toBe('429 get_paid.too_many');
  await w.chain.mint(ada.wallet.address, usd(100));
  const other = await w.offer(maya, { kind: 'member', every: 'month', title: 'Alpha', group: group.id, freeDays: 14 });
  expect((await looks(ada, other.code)).purchase.freeDays).toBe(0);

  // A wallet without an account, in another browser of its owner.
  const sam = await w.stranger(100);
  const had = await w.buy(sam, offer.code);
  await stops(sam, had);
  await w.wait(8n * DAY);
  await w.until('it to be over', sam, had, (p) => p.state === 'over');
  const his = names(sam.wallet);
  const again = await looks(his, offer.code);
  expect(again.purchase.freeDays).toBe(7);
  expect(await w.no(his, call.OPEN_BUY_SIGN, { params: { id: again.id }, body: await w.signed(sam.wallet, again.toSign) })).toBe(
    '409 get_paid.over',
  );
  expect((await looks(his, offer.code)).purchase.freeDays).toBe(0);
  expect((await looks(names(sam.wallet), offer.code)).purchase.freeDays).toBe(7);
});
