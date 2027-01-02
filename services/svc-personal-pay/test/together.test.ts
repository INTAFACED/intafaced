import { randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import { MONEY_RECEIPTS } from '@intafaced/money-contract';
import * as call from '@intafaced/personal-pay-contract';
import { spendDoor, type SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import { notPaidTypedData, paidTypedData } from '@intafaced/personal-pay-vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Money } from './support/money.js';
import type { Savings } from './support/savings.js';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** One payment out of the free dollars and the savings of one person, with the real svc-money, the real svc-savings and the real contracts. */
let w: World;
let money: Money;
let savings: Savings;
let bank: SpendDoor;
const partner = privateKeyToAccount(generatePrivateKey());
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney({ MONEY_ROOMS: 'people-pay,get-paid,save' });
  savings = await w.withSavings();
  await Promise.all([savings.start(), w.start()]);
  await until('our contracts to be there', () => w.app.together, { good: (is) => is });
  bank = spendDoor({ s2s: undefined, url: w.url, service: 'svc-bank', secret: money.secret });
});
afterAll(() => w?.stop());

/** Somebody with 40 dollars free and 100 in savings. */
const saver = async (name: string): Promise<Human> => {
  const who = await w.person(name, { dollars: 140 });
  await savings.switchOn(who, '40');
  expect(await w.balance(who)).toBe(usd(40));
  return who;
};
/** Wallet and savings together: below half of the 40, savings fill the wallet up again by themselves, which moves no dollar out of this sum. */
const all = async (who: Human) => {
  const at = async () => [await w.balance(who), (await savings.has(who)).worth] as const;
  const [[wallet, worth], [again]] = [await at(), await at()];
  return wallet === again ? wallet + worth : null;
};
/** Exactly that much is gone. Interest goes on in between, and is less than a cent. */
const hasPaid = (who: Human, before: bigint, paid: number) =>
  until(`${paid} dollars to be gone`, () => all(who), {
    good: (now) => now !== null && now >= before - usd(paid) && now < before - usd(paid) + usd(0.01),
  });
const offer = async (who: Human, amount: string): Promise<string> => {
  const id = randomUUID();
  await bank.offer({
    ...{ id, userId: who.id, way: 'shop', payee: 'Warung Ibu Sari', title: 'Rp 1.050.000' },
    ...{ partner: partner.address, amount, ours: '0.04', agreed: '{"rupiah":"1050000"}' },
  });
  return id;
};
/** They have read the parts and signed all that there is to sign. */
const press = async (who: Human, id: string, fromSavings?: string) => {
  const words = await w.ok(who, call.SPEND_WORDS, { at: { id }, body: fromSavings === undefined ? {} : { fromSavings } });
  const [first] = words.toSign;
  if (first === undefined) throw new Error('nothing to sign');
  const sign = (data: call.ToSign['typedData']) => signWith(who.wallet, data);
  const beside = words.savings && {
    part: await sign(words.savings.part),
    ...(words.savings.shares !== null && { shares: await sign(words.savings.shares) }),
  };
  return { words, at: { id }, body: { signature: await sign(first.typedData), ...(beside && { savings: beside }) } };
};
const is = (id: string, state: call.Spend['state']) =>
  until(`it to be ${state}`, () => bank.seen({ id }), { good: (now) => now.spend.state === state });
const says = async (id: string, said: 'made' | 'not_made') => {
  const payment = hexOf((await bank.seen({ id })).payment ?? '');
  const at = { chainId: w.app.network.at.chainId, pay: w.app.network.pay };
  await bank.said({ id, said, signature: await signWith(partner, (said === 'made' ? paidTypedData : notPaidTypedData)(at, payment)) });
};
const freeOf = async (who: Human) => (await money.shop.purse({ userId: who.id, wallet: who.wallet.address.toLowerCase() })).free;

/** Savings have filled the wallet up again after a payment, and nothing of theirs moves. */
const atRest = async (who: Human) => {
  await until('the wallet to be filled up', () => w.balance(who), { good: (has) => has === usd(40) });
  await savings.look(who, 'nothing to move', (seen) => !seen.moves.some((one) => one.state === 'sending'));
};

it('65 with 40 free: 25 comes out of savings in the same step, once, and the second time there is less to sign', async () => {
  const ada = await saver('ada');
  const before = (await all(ada)) ?? 0n;
  const id = await offer(ada, '65');
  // Without savings it is what it always was.
  const alone = await press(ada, id);
  expect(await w.no(ada, call.SPEND_SIGN, alone)).toBe('409 personal_pay.not_enough');
  const one = await press(ada, id, '25');
  expect(one.words.spend).toMatchObject({ amount: '65', fromSavings: '25', state: 'to_sign' });
  expect(one.words.savings?.shares).not.toBeNull();
  // What was signed for the wallet alone is good for nothing now, and nobody can put in another part than she signed.
  expect(await w.no(ada, call.SPEND_SIGN, alone)).toBe('400 personal_pay.signature_wrong');
  expect(await w.no(ada, call.SPEND_SIGN, { at: { id }, body: { signature: one.body.signature } })).toBe('409 personal_pay.parts_changed');
  const other = { ...one, body: { ...one.body, savings: { ...one.body.savings, part: one.body.signature } } };
  expect(await w.no(ada, call.SPEND_SIGN, other)).toBe('400 personal_pay.signature_wrong');
  // Somebody else has nothing to do with it.
  const eve = await w.person('eve', { dollars: 50 });
  expect(await w.no(eve, call.SPEND_WORDS, { at: { id }, body: { fromSavings: '25' } })).toBe('404 personal_pay.not_found');
  expect(await w.no(eve, call.SPEND_SIGN, one)).toBe('404 personal_pay.not_found');
  await Promise.all([1, 2, 3].map(() => w.ok(ada, call.SPEND_SIGN, one)));
  await is(id, 'held');
  await hasPaid(ada, before, 65);
  await says(id, 'made');
  await is(id, 'paid');
  const [receipt] = (await w.ok(ada, MONEY_RECEIPTS, { by: money.url })).receipts;
  expect(receipt).toMatchObject({ amount: '65', beside: '25' });

  // All of it out of savings. Our contract may take shares by now, so there is one thing less to sign.
  await atRest(ada);
  const next = await offer(ada, '10');
  const again = await press(ada, next, '10');
  expect(again.words.savings?.shares).toBeNull();
  await w.ok(ada, call.SPEND_SIGN, again);
  await is(next, 'held');
  expect(await w.balance(ada)).toBe(usd(40));
  await hasPaid(ada, before, 75);
  // Not made: all of it comes back to the wallet, as they read before they signed.
  await says(next, 'not_made');
  await is(next, 'returned');
  expect(await w.balance(ada)).toBe(usd(50));
  await hasPaid(ada, before, 65);
});

// Catches: savings that lose something after somebody read the parts, and a payment that then takes more of them, or only the half of it.
it('the pool loses something: before the yes it is asked anew, and after it nothing is paid and every part is where it was', async () => {
  const ben = await saver('ben');
  const id = await offer(ben, '65');
  const one = await press(ben, id, '25');
  await savings.loses(ben);
  expect(await w.no(ben, call.SPEND_SIGN, one)).toBe('409 personal_pay.parts_changed');
  expect(await w.balance(ben)).toBe(usd(40));
  // Read anew, it goes. Right before it is sent the pool loses something more.
  const two = await press(ben, id, '25');
  let asked = 0;
  let loss: Promise<void> | undefined;
  // Nobody waits longer than 3 seconds for that answer, so a later question waits for the same loss.
  w.freezeAsked = async (who) => void (who === ben.id && asked++ >= 1 && (await (loss ??= savings.loses(ben))));
  await w.ok(ben, call.SPEND_SIGN, two);
  await until('the network to refuse it', async () => asked, { good: (times) => times > 3 });
  w.freezeAsked = null;
  const left = (await until('nothing of theirs to move', () => all(ben), { good: (now) => now !== null })) ?? 0n;
  await until('savings to keep its part', () => savings.has(ben), { good: (now) => now.can === now.worth - usd(25) });
  await w.wait(700n);
  await w.chain.finish();
  await is(id, 'missed');
  await hasPaid(ben, left, 0);
  await until('savings to keep nothing for it', () => savings.has(ben), { good: (now) => now.can === now.worth });
  await until('the wallet to owe nothing', () => freeOf(ben), { good: (free) => usd(Number(free)) >= usd(40) });
});

// Catches: a part that stays kept for a payment that never went, a second payment with the same dollars, and a yes while savings can't be asked.
it('the free dollars are spent meanwhile, the account is frozen, and savings are away: nothing goes, and the next try does', async () => {
  const cid = await saver('cid');
  const before = (await all(cid)) ?? 0n;
  const id = await offer(cid, '65');
  const one = await press(cid, id, '25');
  // Not below half of what they keep as cash, so savings leave the wallet as it is.
  const other = await offer(cid, '19');
  await w.ok(cid, call.SPEND_SIGN, await press(cid, other));
  await is(other, 'held');
  expect(await w.no(cid, call.SPEND_SIGN, one)).toBe('409 personal_pay.not_enough');
  const isWhole = () => until('nothing to be kept', () => savings.has(cid), { good: (now) => now.can === now.worth });
  await isWhole();
  expect(await w.no(cid, call.SPEND_WORDS, { at: { id }, body: { fromSavings: '43.999999' } })).toBe('409 personal_pay.parts_changed');
  const two = await press(cid, id, '44');
  // Frozen right after we looked: svc-money says no, and at once nothing is kept for it.
  w.freezeAsked = (who) => void (who === cid.id && w.frozen.add(cid.id));
  expect(await w.no(cid, call.SPEND_SIGN, two)).toMatch(/frozen/);
  w.freezeAsked = null;
  w.frozen.delete(cid.id);
  await isWhole();
  await savings.kill();
  expect(await w.no(cid, call.SPEND_SIGN, two)).toBe('503 personal_pay.network_unseen');
  expect(await w.ok(cid, call.SPEND_READ, { at: { id } })).toMatchObject({ state: 'to_sign' });
  await savings.start();
  await savings.look(cid, 'their savings to be seen', (seen) => seen.savings !== null);
  const three = await press(cid, id, '44');
  await w.ok(cid, call.SPEND_SIGN, three);
  await is(id, 'held');
  await hasPaid(cid, before, 84);
});

// Catches: a server that dies between the yes and the payment, and puts it in twice, half or never.
it.each(['written', 'sent'])('the service is killed right after it was %s: once it is back, both parts are paid, once', async (point) => {
  const dan = await saver(`dan-${point}`);
  const before = (await all(dan)) ?? 0n;
  const id = await offer(dan, '65');
  const one = await press(dan, id, '25');
  await w.running?.close();
  const first = w.process('test/support/killed-at.ts', point);
  await first.ready();
  // The answer may get lost with it. The same press again has to be harmless.
  await w.ask(dan, call.SPEND_SIGN, one).catch(() => undefined);
  expect(await first.gone).toBe('SIGKILL');
  await w.start();
  await w.ok(dan, call.SPEND_SIGN, one);
  await is(id, 'held');
  await hasPaid(dan, before, 65);
});
