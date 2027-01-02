import { randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import { MONEY_DAY, MONEY_RECEIPTS } from '@intafaced/money-contract';
import * as call from '@intafaced/personal-pay-contract';
import { spendDoor, type SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import {
  notPaidTypedData,
  paidCall,
  paidTypedData,
  PRACTICE_HOUSE,
  PAY_ONCE_ABI,
  refundCall,
  refundTypedData,
  type TypedData,
} from '@intafaced/personal-pay-vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Network, TOKEN_ABI } from '../src/network.js';
import { spendById, stateOfSpend, type SpendRow } from '../src/spends.js';
import { USD } from './support/chain.js';
import { Line } from './support/line.js';
import type { Money } from './support/money.js';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** Somebody pays a partner out of their own wallet, with the real svc-money beside it and the real contract. */
let w: World;
let money: Money;
let line: Line;
let bank: SpendDoor;
const partner = privateKeyToAccount(generatePrivateKey());
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  line = await Line.to(money.url);
  w.env.PERSONAL_PAY_MONEY_URL = line.url;
  await w.start();
  await until('our contract to be there', () => w.app.spends, { good: (is) => is });
  bank = spendDoor({ s2s: undefined, url: w.url, service: 'svc-bank', secret: money.secret });
});
afterAll(async () => {
  await w?.stop();
  line?.close();
});

const at = (address: string) =>
  w.chain.read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [hexOf(address.toLowerCase())] });
const offer = (who: Human, more: Partial<Parameters<SpendDoor['offer']>[0]> = {}) => ({
  id: randomUUID(),
  userId: who.id,
  way: 'shop' as const,
  payee: 'Warung Ibu Sari',
  title: 'Rp 45.000',
  partner: partner.address,
  amount: '2.47',
  ours: '0.04',
  agreed: '{"rupiah":"45000","code":"00020101"}',
  ...more,
});
/** Offered, looked at and signed. */
async function pays(who: Human, more: Parameters<typeof offer>[1] = {}) {
  const input = offer(who, more);
  const { id } = input;
  await bank.offer(input);
  const { toSign } = await w.ok(who, call.SPEND_WORDS, { at: { id } });
  const signature = (await w.sign(who, toSign)).signatures[0]?.signature ?? '';
  return { id, input, press: { at: { id }, body: { signature } } };
}
const held = async (who: Human, more: Parameters<typeof offer>[1] = {}) => {
  const one = await pays(who, more);
  await w.ok(who, call.SPEND_SIGN, one.press);
  return { ...one, payment: hexOf((await is(one.id, 'held')).payment ?? '') };
};
const is = (id: string, state: call.Spend['state']) =>
  until(`it to be ${state}`, () => bank.seen({ id }), { good: (now) => now.spend.state === state });
const place = () => ({ chainId: w.app.network.at.chainId, pay: w.app.network.pay });
const word = (id: `0x${string}`, said: 'made' | 'not_made', by = partner): Promise<`0x${string}`> =>
  signWith(by, (said === 'made' ? paidTypedData : notPaidTypedData)(place(), id));
const purse = (who: Human) => money.shop.purse({ userId: who.id, wallet: who.wallet.address.toLowerCase() });

it('a shop is paid: held first, then the partner’s word, then each has what is theirs, and a refund brings back all of it', async () => {
  const [ada, ben] = [await w.person('ada', { dollars: 50 }), await w.person('ben', { dollars: 50 })];
  const before = await at(partner.address);
  const one = await pays(ada);
  expect(await w.ok(ada, call.SPEND_READ, one.press)).toMatchObject({ state: 'to_sign', amount: '2.47', payee: 'Warung Ibu Sari' });
  // Nobody else sees it, and nobody can sign for her. Nothing of it stands in her list before she said yes.
  expect(await w.no(ben, call.SPEND_READ, one.press)).toBe('404 personal_pay.not_found');
  expect(await w.no(ben, call.SPEND_SIGN, one.press)).toBe('404 personal_pay.not_found');
  expect(await w.no(ada, call.SPEND_SIGN, { ...one.press, body: { signature: `0x${'11'.repeat(65)}` } })).toBe(
    '400 personal_pay.signature_wrong',
  );
  expect((await w.ok(ada, call.SPENDS_LIST)).spends).toEqual([]);
  // Pressed three times at once, and the partner hears of it once.
  await Promise.all([1, 2, 3].map(() => w.ok(ada, call.SPEND_SIGN, one.press)));
  const now = await is(one.id, 'held');
  const payment = hexOf(now.payment ?? '');
  // The partner may begin for twenty minutes, and its word counts for a day.
  expect(Date.parse(now.spend.until ?? '') - Date.parse(now.askBefore ?? '')).toBe((86_400 - 1_200) * 1_000);
  expect([await w.balance(ada), await at(w.app.network.pay)]).toEqual([usd(47.53), usd(2.47)]);
  // Not the partner, and not for this payment.
  await expect(bank.said({ id: one.id, said: 'made', signature: await word(payment, 'made', ada.wallet) })).rejects.toThrow(
    'signature_wrong',
  );
  await expect(bank.said({ id: one.id, said: 'made', signature: await word(payment, 'not_made') })).rejects.toThrow('signature_wrong');
  await bank.said({ id: one.id, said: 'made', signature: await word(payment, 'made') });
  await is(one.id, 'paid');
  expect([await at(partner.address), await at(w.app.network.pay)]).toEqual([before + usd(2.43), usd(0.04)]);
  // What took it out of the wallet is still known after the next step, which is another transaction.
  const later = (await w.ok(ada, call.SPEND_READ, one.press)) ?? null;
  expect(later.moved).toEqual([{ hash: now.spend.transaction?.hash, way: 'out' }]);
  expect(later.transaction?.hash).not.toBe(now.spend.transaction?.hash);
  // Their later "no" changes nothing.
  await expect(bank.said({ id: one.id, said: 'not_made', signature: await word(payment, 'not_made') })).rejects.toThrow('not_waiting');

  // A part comes back, then the rest. Of each the partner gives their share, and ours comes out of the contract.
  const back = async (amount: string) => {
    const ask = { id: one.id, refund: randomUUID(), amount };
    const made = await bank.refund(ask);
    expect((await bank.refund(ask)).toSign).toEqual(made.toSign);
    if (made.toSign === null) throw new Error('nothing to sign');
    await expect(bank.refundSigned({ refund: ask.refund, signature: await signWith(ada.wallet, made.toSign.typedData) })).rejects.toThrow(
      'signature_wrong',
    );
    const signature = await signWith(partner, made.toSign.typedData);
    await Promise.all([bank.refundSigned({ refund: ask.refund, signature }), bank.refundSigned({ refund: ask.refund, signature })]);
    await until('it to come back', () => bank.seen({ id: one.id }), { good: (s) => s.spend.refunds.at(-1)?.state === 'arrived' });
    await w.chain.finish();
    await until('that to be for good', () => bank.seen({ id: one.id }), { good: (s) => s.spend.refunds.at(-1)?.final === true });
  };
  await expect(bank.refund({ id: one.id, refund: randomUUID(), amount: '2.48' })).rejects.toThrow('amount_wrong');
  await back('1.000001');
  expect((await bank.seen({ id: one.id })).spend).toMatchObject({ state: 'paid', final: true, refunded: '1.000001' });
  await expect(bank.refund({ id: one.id, refund: randomUUID(), amount: '1.47' })).rejects.toThrow('amount_wrong');
  await back('1.469999');
  expect([await w.balance(ada), await at(partner.address), await at(w.app.network.pay)]).toEqual([usd(50), before, 0n]);
  expect((await w.ok(ada, call.SPENDS_LIST)).spends.map((s) => [s.id, s.refunded])).toEqual([[one.id, '2.47']]);
  expect(await w.ok(ben, call.SPENDS_LIST)).toEqual({ spends: [] });
  expect(await at(PRACTICE_HOUSE)).toBe(0n);
});

// Catches: "refunded" said of dollars that never came back, a real refund that can't come any more after it, and one that the network showed too late and
// that nobody looks for again, because whoever was asked stood a few blocks behind a newer refund.
it('only our contract’s own word makes a refund arrive, and one that was handed straight to it counts like any other', async () => {
  const lea = await w.person('lea', { dollars: 50 });
  const one = await held(lea, { amount: '10', ours: '0' });
  await bank.said({ id: one.id, said: 'made', signature: await word(one.payment, 'made') });
  await is(one.id, 'paid');
  const now = async () => (await bank.seen({ id: one.id })).spend;
  const ask = (amount: string) => bank.refund({ id: one.id, refund: randomUUID(), amount });
  const settled = (refund: string, state: string) =>
    until(`the refund to be ${state}`, now, { good: (s) => s.refunds.some((r) => r.id === refund && r.state === state && r.final) });

  // The partner uses its number up at the token, for a cent to somebody else.
  const first = await ask('4');
  const words = first.toSign?.typedData.message ?? {};
  const terms = {
    from: hexOf(partner.address.toLowerCase()),
    to: hexOf(privateKeyToAccount(generatePrivateKey()).address.toLowerCase()),
    units: usd(0.01),
    validAfter: 0n,
    validBefore: BigInt(String(words.validBefore)),
    nonce: hexOf(String(words.nonce)),
  };
  await w.chain.stranger(USD, w.app.network.payCall(terms, await signWith(partner, w.app.network.payData(terms))));
  await w.rounds(3);
  expect([(await now()).refunded, await w.balance(lea)]).toEqual(['0', usd(40)]);
  await w.chain.finish();
  await settled(first.refund.id, 'missed');

  // Another one waits for its signature, and the partner hands the next straight to our contract.
  const waits = await ask('3');
  const direct = { id: one.payment, partner: terms.from, amount: usd(10), ours: 0n, before: 0n, back: usd(1) };
  const end = (await w.chain.read.getBlock()).timestamp + 3_000n;
  const signed = await signWith(partner, refundTypedData(w.app.network.domain, w.app.network.pay, direct, end));
  await w.chain.stranger(w.app.network.pay, refundCall(one.payment, usd(1), end, signed));
  expect(await w.balance(lea)).toBe(usd(41));
  await w.chain.finish();
  await settled(waits.refund.id, 'missed');
  await until('the receipt to say it', now, { good: (s) => s.refunded === '1' });

  // Another copy of the service stays here, before the app's own one comes after it.
  const behind = await w.another();
  await behind.running.watch.stop();
  const last = await ask('2');
  await bank.refundSigned({ refund: last.refund.id, signature: await signWith(partner, last.toSign?.typedData ?? never()) });
  await w.rounds(3);
  await w.chain.finish();
  await settled(last.refund.id, 'arrived');
  expect([(await now()).refunded, await w.balance(lea)]).toEqual(['3', usd(43)]);

  // What the network showed too late the first time is looked for again.
  await w.app.sql`DELETE FROM spend_refunds WHERE units = ${usd(1).toString()} AND signature IS NULL AND outcome = 'arrived'`;
  const there = spendDoor({ s2s: undefined, url: behind.url, service: 'svc-bank', secret: money.secret });
  await expect(there.refund({ id: one.id, refund: randomUUID(), amount: '5' })).rejects.toThrow('not_refundable');
  await behind.running.close();
  await until('it to be found', now, { good: (s) => s.refunded === '3' });
  expect((await ask('5')).toSign).not.toBeNull();
});
// Catches: a guest who waits minutes for the rest of their money, the same rupiah sent back under two numbers, and a second refund that gets lost when the
// network takes back the block of the first.
it('the next refund goes as soon as the one before it is seen, and what it is for comes back once', async () => {
  const may = await w.person('may', { dollars: 50 });
  const one = await held(may, { amount: '3', ours: '0' });
  await bank.said({ id: one.id, said: 'made', signature: await word(one.payment, 'made') });
  await is(one.id, 'paid');
  const before = await at(partner.address);
  const now = async () => (await bank.seen({ id: one.id })).spend;
  const ask = (amount: string, reason?: string) =>
    bank.refund({ id: one.id, refund: randomUUID(), amount, ...(reason !== undefined && { reason }) });
  const sign = async ({ refund, toSign }: Awaited<ReturnType<typeof ask>>) =>
    bank.refundSigned({ refund: refund.id, signature: await signWith(partner, toSign?.typedData ?? never()) });
  const there = (many: number) =>
    until(`${many} to be there`, now, { good: (s) => s.refunds.filter((r) => r.state === 'arrived').length === many });

  const [part, rest] = [randomUUID(), randomUUID()];
  const first = await ask('1', part);
  await expect(ask('2', rest)).rejects.toThrow('not_refundable');
  await sign(first);
  await there(1);
  // Nobody has made it final. For the same reason nothing goes a second time, and whoever names none waits as before.
  await expect(ask('1', part)).rejects.toThrow('not_refundable');
  await expect(ask('2')).rejects.toThrow('not_refundable');
  await sign(await ask('2', rest));
  await there(2);
  expect((await now()).refunds.map((r) => r.final)).toEqual([false, false]);
  expect(await w.balance(may)).toBe(usd(50));

  // The network forgets both blocks. Each goes out again under its own number, and nothing else does.
  await w.chain.replace(2);
  await w.rounds(3);
  const ended = async () => (await w.chain.finish(), now());
  await until('both to be for good', ended, {
    good: (s) => s.refunds.length === 2 && s.refunds.every((r) => r.state === 'arrived' && r.final),
  });
  expect([(await now()).refunded, await w.balance(may), await at(partner.address)]).toEqual(['3', usd(50), before - usd(3)]);
  await expect(ask('1', part)).rejects.toThrow('not_refundable');
});
const never = (): never => {
  throw new Error('nothing to sign');
};

it('the same offer again is the same one, and another one under its id is refused', async () => {
  const cid = await w.person('cid', { dollars: 50 });
  const input = offer(cid);
  expect(await bank.offer(input)).toEqual(await bank.offer(input));
  await expect(bank.offer({ ...input, amount: '2.48' })).rejects.toThrow('id_used');
  await expect(bank.offer({ ...input, agreed: 'something else' })).rejects.toThrow('id_used');
  await expect(bank.offer(offer(cid, { amount: '1000.01' }))).rejects.toThrow('amount_wrong');
  await expect(bank.offer(offer(cid, { amount: '0.04' }))).rejects.toThrow('amount_wrong');
  // Nobody but the services that are named, and nobody signed in.
  await expect(spendDoor({ s2s: undefined, url: w.url, service: 'svc-trade', secret: money.secret }).offer(offer(cid))).rejects.toThrow(
    'service_only',
  );
  await expect(spendDoor({ s2s: undefined, url: w.url, service: 'svc-bank', secret: 'x'.repeat(64) }).offer(offer(cid))).rejects.toThrow(
    'service_only',
  );
  expect(await w.no(cid, call.SPEND_OFFER, { body: offer(cid) })).toBe('401 personal_pay.service_only');
});

// Catches: a sale at a till that stays taken for ever because its guest never looked, and a number that is another one by the time the till has it.
it('where the service names the wallet, its number and its end stand at once, and nobody else’s wallet can pay it', async () => {
  const [fay, gus] = [await w.person('fay', { dollars: 50 }), await w.person('gus', { dollars: 50 })];
  const input = offer(fay, { payer: fay.wallet.address, openFor: 0, signWithin: 60 });
  const first = await bank.offer(input);
  expect(first).toMatchObject({ payer: fay.wallet.address.toLowerCase(), spend: { state: 'to_sign' } });
  expect(first.payment).toMatch(/^0x[0-9a-f]{64}$/);
  const { spend, toSign } = await w.ok(fay, call.SPEND_WORDS, { at: { id: input.id } });
  expect([toSign.length, spend.signBefore, (await bank.offer(input)).payment]).toEqual([1, first.spend.signBefore, first.payment]);
  // Hers to sign, but made for another wallet than she has.
  const other = offer(fay, { payer: gus.wallet.address, signWithin: 60 });
  await bank.offer(other);
  expect(await w.no(fay, call.SPEND_WORDS, { at: { id: other.id } })).toBe('409 personal_pay.over');
  // A till that holds its sale only until then: no later end, and one that comes after it is never fixed.
  const now = Number((await w.chain.read.getBlock()).timestamp);
  const by = (seconds: number) => new Date((now + seconds) * 1000).toISOString();
  const short = offer(fay, { payer: fay.wallet.address, signBefore: by(40) });
  expect(Date.parse((await bank.offer(short)).spend.signBefore ?? '')).toBe((now + 40) * 1000);
  await expect(bank.offer(offer(fay, { payer: fay.wallet.address, signBefore: by(-1) }))).rejects.toThrow('personal_pay.over');
  // Nobody signs any of them: they end.
  await w.wait(61n);
  await w.chain.finish();
  await Promise.all([input, other, short].map(({ id }) => is(id, 'missed')));
  expect([await w.balance(fay), await w.balance(gus)]).toEqual([usd(50), usd(50)]);
});

// Catches: a bill that stays taken because nobody ever signs for it, and one that was called off and is signed in the same moment.
it('called off it can’t be signed any more, whether its person had looked at it or not, and a signed one goes on', async () => {
  const kim = await w.person('kim', { dollars: 20 });
  const unseen = offer(kim);
  await bank.offer(unseen);
  const seen = await pays(kim, { amount: '3' });
  for (const { id } of [unseen, seen, unseen]) expect((await bank.off({ id })).spend.state).toBe('missed');
  expect((await w.ok(kim, call.SPEND_WORDS, { at: { id: unseen.id } })).toSign).toEqual([]);
  expect(await w.no(kim, call.SPEND_SIGN, seen.press)).toBe('409 personal_pay.over');
  const gone = await held(kim, { amount: '4' });
  expect((await bank.off({ id: gone.id })).spend.state).toBe('held');
  const both = await pays(kim, { amount: '5' });
  const [off] = await Promise.all([bank.off({ id: both.id }), w.ok(kim, call.SPEND_SIGN, both.press).catch(() => null)]);
  await is(both.id, off.spend.state === 'missed' ? 'missed' : 'held');
  await w.rounds(3);
  expect(await w.balance(kim)).toBe(usd(off.spend.state === 'missed' ? 16 : 11));
  const listed = (await w.ok(kim, call.SPENDS_LIST)).spends.map((s) => s.id);
  expect(listed).toContain(gone.id);
  expect(listed).not.toContain(unseen.id);
  await expect(bank.off({ id: randomUUID() })).rejects.toThrow('not_found');
});

// Catches: dollars that stay away from their owner because nobody says anything, and a late "paid" that takes them after they went back.
it('not made, or nobody says a thing: it comes back once, and a late "paid" changes nothing', async () => {
  const [dan, eve] = [await w.person('dan', { dollars: 10 }), await w.person('eve', { dollars: 10 })];
  const before = await at(partner.address);
  const no = await held(dan, { amount: '4' });
  await bank.said({ id: no.id, said: 'not_made', signature: await word(no.payment, 'not_made') });
  await is(no.id, 'returned');
  expect(await w.balance(dan)).toBe(usd(10));

  const silent = await held(eve, { amount: '6', openFor: 900 });
  expect(await w.balance(eve)).toBe(usd(4));
  await w.wait(900n);
  await is(silent.id, 'returned');
  expect(await w.balance(eve)).toBe(usd(10));
  const late = await word(silent.payment, 'made');
  await expect(bank.said({ id: silent.id, said: 'made', signature: late })).rejects.toThrow('not_waiting');
  await expect(w.chain.stranger(w.app.network.pay, paidCall(silent.payment, late))).rejects.toThrow();
  await w.chain.finish();
  await until('it to be over', () => bank.seen({ id: silent.id }), { good: (s) => s.spend.final });
  await w.rounds(3);
  expect([await w.balance(dan), await w.balance(eve), await at(partner.address)]).toEqual([usd(10), usd(10), before]);
});

// Catches: a shop that was never paid and still reads "paid" in the receipts, and two tries at one that says nothing using up somebody's whole day.
it('svc-money hears what came back: the receipt says so, and the day has room for it again', async () => {
  const jan = await w.person('jan', { dollars: 30 });
  const receipts = async () => (await w.ok(jan, MONEY_RECEIPTS, { by: money.url })).receipts;
  await w.ok(jan, MONEY_DAY, { by: money.url, body: { day: '10' } });
  const first = await held(jan, { amount: '9' });
  const second = await pays(jan, { amount: '9' });
  expect(await w.no(jan, call.SPEND_SIGN, second.press)).toBe('409 personal_pay.over_day');
  await bank.said({ id: first.id, said: 'not_made', signature: await word(first.payment, 'not_made') });
  await is(first.id, 'returned');
  const [said] = await until('the receipt to say it', receipts, { good: ([one]) => one?.refunded === '9' });
  expect([said?.what.payee, said?.refundedBy.length]).toEqual(['Warung Ibu Sari', 1]);
  // The network could still take that back, so the day goes on counting it until it is for good.
  expect((await purse(jan)).day).toMatchObject({ left: '1' });
  await w.chain.finish();
  await until('the day to have room again', () => purse(jan), { good: (p) => p.day.left === '10' });

  // A part of a payment that was made: only that part.
  const third = await held(jan, { amount: '9' });
  await bank.said({ id: third.id, said: 'made', signature: await word(third.payment, 'made') });
  await is(third.id, 'paid');
  const refund = randomUUID();
  const { toSign } = await bank.refund({ id: third.id, refund, amount: '4' });
  if (toSign === null) throw new Error('nothing to sign');
  await bank.refundSigned({ refund, signature: await signWith(partner, toSign.typedData) });
  await until('it to arrive', () => bank.seen({ id: third.id }), { good: (s) => s.spend.refunded === '4' });
  await w.chain.finish();
  await until('the day to count only what stayed away', () => purse(jan), { good: (p) => p.day.left === '5' });
  expect((await receipts()).map((one) => [one.fact?.amount, one.refunded])).toEqual([
    ['9', '4'],
    ['9', '9'],
  ]);
});

// Catches: a day that stays used up for everybody, because payments that svc-money can't answer for are told first, round after round.
it('what came back is told however many others nobody can answer for', async () => {
  const [kit, lou] = [await w.person('kit', { dollars: 30 }), await w.person('lou', { dollars: 30 })];
  const back = async (who: Human) => {
    await w.ok(who, MONEY_DAY, { by: money.url, body: { day: '10' } });
    const one = await held(who, { amount: '9' });
    await bank.said({ id: one.id, said: 'not_made', signature: await word(one.payment, 'not_made') });
    await is(one.id, 'returned');
    await w.chain.finish();
    return one.id;
  };
  const told = (who: Human) => until('the day to have room again', () => purse(who), { good: (p) => p.day.left === '10' });
  const id = await back(kit);
  await told(kit);
  const row = (await w.app.sql<{ one: Record<string, unknown> }[]>`SELECT to_jsonb(s) AS one FROM spends s WHERE id = ${id}`)[0]?.one ?? {};
  const names = Object.keys(row).filter((name) => !['id', 'is_signed', 'spend_id', 'back_told', 'created_at'].includes(name));
  // svc-money never heard of these.
  await w.app.sql.unsafe(`INSERT INTO spends (id, spend_id, created_at, ${names.join(', ')})
    SELECT gen_random_uuid(), '0x' || encode(sha256(convert_to('other ' || n, 'UTF8')), 'hex'), created_at - interval '1 day', ${names.join(', ')}
    FROM spends, generate_series(1, 150) n WHERE id = '${id}'`);
  await back(lou);
  await told(lou);
});

// Catches: a dollar promised to a shop and sent somewhere else, and one that is sent though svc-money's yes got lost and its owner was told no.
it('svc-money promises it from the yes on: too little is refused, a lost yes is asked again, and a second payment can’t have the same dollars', async () => {
  const fay = await w.person('fay', { dollars: 10 });
  const [one, two] = [await pays(fay, { amount: '6' }), await pays(fay, { amount: '6' })];
  line.losesAnswer = /takes$/;
  expect(await w.ok(fay, call.SPEND_SIGN, one.press)).toMatchObject({ state: 'sending' });
  expect(await w.no(fay, call.SPEND_SIGN, two.press)).toBe('409 personal_pay.not_enough');
  expect(await w.ok(fay, call.SPEND_SIGN, one.press)).toMatchObject({ amount: '6' });
  await is(one.id, 'held');
  expect(await w.balance(fay)).toBe(usd(4));
  expect(await until('the purse to agree', () => purse(fay), { good: (p) => p.has === '4' })).toMatchObject({ free: '4', promised: '0' });
  expect((await bank.seen({ id: two.id })).spend.state).toBe('to_sign');
});

it('a frozen account pays nobody, what it had paid before is still paid, and what comes back still comes', async () => {
  const gus = await w.person('gus', { dollars: 20 });
  const [before, later] = [await held(gus, { amount: '5' }), await pays(gus, { amount: '5' })];
  w.frozen.add(gus.id);
  expect(await w.no(gus, call.SPEND_SIGN, later.press)).toBe('409 personal_pay.frozen');
  await bank.said({ id: before.id, said: 'not_made', signature: await word(before.payment, 'not_made') });
  await is(before.id, 'returned');
  w.frozen.delete(gus.id);
  w.thawed.set(gus.id, new Date());
  await w.ok(gus, call.SPEND_SIGN, later.press);
  await is(later.id, 'held');

  // Frozen after the yes and before it went: it stays, and says so.
  const third = await pays(gus, { amount: '5' });
  w.freezeAsked = (id) => void (w.app.promises !== null && id === gus.id && asked++ === 1 && w.frozen.add(id));
  let asked = 0;
  await w.ok(gus, call.SPEND_SIGN, third.press);
  await is(third.id, 'missed');
  w.freezeAsked = null;
  await w.rounds(3);
  expect(await w.balance(gus)).toBe(usd(15));
});

it('at a shop’s own till nothing waits: the shop has it in the same step', async () => {
  const [hal, shop] = [await w.person('hal', { dollars: 10 }), privateKeyToAccount(generatePrivateKey())];
  const one = await pays(hal, { way: 'card', partner: shop.address, amount: '3', ours: '0', openFor: 0 });
  await w.ok(hal, call.SPEND_SIGN, one.press);
  await is(one.id, 'paid');
  expect([await w.balance(hal), await at(shop.address), await at(w.app.network.pay)]).toEqual([usd(7), usd(3), await waiting()]);
});
const waiting = async (): Promise<bigint> => {
  const pay = { address: w.app.network.pay, abi: PAY_ONCE_ABI } as const;
  const [inHold, ours] = await Promise.all([
    w.chain.read.readContract({ ...pay, functionName: 'held' }),
    w.chain.read.readContract({ ...pay, functionName: 'ours' }),
  ]);
  return inHold + ours;
};

// Catches: a payment that is forgotten, or goes in twice, when the network takes back the block it went in with.
it('the network takes back its newest blocks: it goes in again, once', async () => {
  const ivy = await w.person('ivy', { dollars: 10 });
  const one = await held(ivy, { amount: '4' });
  await w.chain.replace(1);
  await w.rounds(3);
  await is(one.id, 'held');
  await bank.said({ id: one.id, said: 'made', signature: await word(one.payment, 'made') });
  await is(one.id, 'paid');
  await w.rounds(3);
  expect(await w.balance(ivy)).toBe(usd(6));
  expect(await at(w.app.network.pay)).toBe(await waiting());
});
// What the words that a partner signs look like is the contract's business, so this only holds the two together.
// Catches: "Leaving your wallet" said of a payment that the partner was asked for long ago, as soon as the last blocks don't count yet.
it('with blocks on top it never goes a step back', async () => {
  const hal = await w.person('hal', { dollars: 10 });
  const row = await spendById(w.app.sql, (await held(hal)).id);
  const state = (more: Partial<SpendRow>, on = 1n) => {
    const { head } = w.app;
    if (head === null) throw new Error('the network is there');
    const app = { ...w.app, settings: { ...w.app.settings, PERSONAL_PAY_BLOCKS_ON_TOP: 2 } };
    return stateOfSpend(app, { ...row, seen_block: head.block - on, ...more });
  };
  expect([state({ seen: null }), state({}), state({}, 2n)]).toEqual(['sending', 'sending', 'held']);
  expect([state({ seen: 'paid' }), state({ seen: 'returned' }), state({ seen: 'paid' }, 2n)]).toEqual(['held', 'held', 'paid']);
  expect(state({ seen: 'paid', until: 0n })).toBe('sending');
});

// Catches: our part of every payment sent to an address that nobody has the key of, on a network where somebody should have it.
it('outside practice nobody is offered this until the address for our part is set', async () => {
  const { at } = w.app.network;
  const unset = await Network.open({ ...at, house: null });
  expect([unset.contracts().length, await unset.spendsThere()]).toEqual([1, false]);
  const house = hexOf(partner.address.toLowerCase());
  const own = await Network.open({ ...at, house });
  expect([own.contracts().length, own.pay === w.app.network.pay, await own.spendsThere()]).toEqual([2, false, false]);
});

it('a word fits one contract', () => {
  const data: TypedData = paidTypedData(place(), `0x${'ab'.repeat(32)}`);
  expect(data.domain.verifyingContract.toLowerCase()).toBe(w.app.network.pay.toLowerCase());
});
