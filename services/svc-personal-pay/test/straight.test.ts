import { randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import { MONEY_DAY, MONEY_RECEIPTS } from '@intafaced/money-contract';
import * as call from '@intafaced/personal-pay-contract';
import { spendDoor, type SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import { placeTypedData, type StraightPlace } from '@intafaced/personal-pay-vault';
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOKEN_ABI } from '../src/network.js';
import { USD } from './support/chain.js';
import type { Money } from './support/money.js';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** Somebody's dollars go straight from their own wallet to an address that a partner gave for that one payment. The real svc-money stands beside it. */
let w: World;
let money: Money;
let bank: SpendDoor;
/** Another service of ours, which asks what a transfer to a wallet was. */
let seller: SpendDoor;
/** The pretend partner's key, which anybody can work out: `packages/pretend-rails/src/one-address.mjs`. */
const partner = privateKeyToAccount(keccak256(toHex('intafaced/pretend-partner/gives-addresses')));
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  w.env.PERSONAL_PAY_MONEY_URL = money.url;
  await w.start();
  const door = (service: 'svc-bank' | 'svc-get-paid') => spendDoor({ s2s: undefined, url: w.url, service, secret: money.secret });
  [bank, seller] = [door('svc-bank'), door('svc-get-paid')];
});
afterAll(async () => {
  await w?.stop();
});

const at = (address: string) =>
  w.chain.read.readContract({ address: USD, abi: TOKEN_ABI, functionName: 'balanceOf', args: [hexOf(address.toLowerCase())] });
const now = async () => Number((await w.chain.read.getBlock()).timestamp);
type More = Partial<Parameters<SpendDoor['offer']>[0]> & { readonly lasts?: number; readonly by?: typeof partner };
/** An address that nobody had before, and the offer that goes with it. */
async function offer(who: Human, { lasts = 180, by = partner, ...more }: More = {}) {
  const [id, its] = [randomUUID(), privateKeyToAccount(generatePrivateKey())];
  const until = (await now()) + lasts;
  const place: StraightPlace = {
    ...{ chainId: w.app.network.at.chainId, token: w.app.network.at.token, payment: id, amount: usd(Number(more.amount ?? '2.47')) },
    ...{ from: hexOf(who.wallet.address.toLowerCase()), to: hexOf(its.address.toLowerCase()), until: BigInt(until) },
  };
  const input = {
    ...{
      id,
      userId: who.id,
      way: 'shop' as const,
      payee: 'Warung Ibu Sari',
      title: 'Rp 45.000',
      partner: place.to,
      amount: '2.47',
      ours: '0',
    },
    ...{ agreed: '{"rupiah":"45000","code":"00020101"}', payer: place.from, signWithin: 90 },
    ...{ straight: { until, signature: await signWith(by, placeTypedData(place)) } },
    ...more,
  };
  return { id, its, input };
}
async function pays(who: Human, more: More = {}) {
  const one = await offer(who, more);
  await bank.offer(one.input);
  const { toSign, terms } = await w.ok(who, call.SPEND_WORDS, { at: { id: one.id } });
  const signature = (await w.sign(who, toSign)).signatures[0]?.signature ?? '';
  return { ...one, toSign, terms, press: { at: { id: one.id }, body: { signature } } };
}
const is = (id: string, state: call.Spend['state'], good: (s: call.Spend) => boolean = () => true) =>
  until(`it to be ${state}`, () => bank.seen({ id }), { good: ({ spend }) => spend.state === state && good(spend) });
const there = async (who: Human, more: More = {}) => {
  const one = await pays(who, more);
  await w.ok(who, call.SPEND_SIGN, one.press);
  return { ...one, landed: (await is(one.id, 'held')).spend.transaction?.hash ?? '' };
};
/** Somebody sends dollars that they have. Gives the transaction. */
async function sends(to: string, units: bigint): Promise<string> {
  const from = privateKeyToAccount(generatePrivateKey());
  await w.chain.mint(from.address, units);
  const validBefore = BigInt(await now()) + 600n;
  const terms = { from: hexOf(from.address.toLowerCase()), to: hexOf(to.toLowerCase()), units, validAfter: 0n, validBefore };
  const whole = { ...terms, nonce: keccak256(toHex(randomUUID())) };
  const done = await w.chain.stranger(USD, w.app.network.payCall(whole, await signWith(from, w.app.network.payData(whole))));
  return (done as { transactionHash: string }).transactionHash;
}
const purse = (who: Human) => money.shop.purse({ userId: who.id, wallet: who.wallet.address.toLowerCase() });

describe('before anything leaves', () => {
  // Catches: whoever stands between us and the partner puts an address of their own there, and nothing can call the dollars back from it.
  it('offers no address that a partner we know hasn’t signed for this payment, wallet, amount and end', async () => {
    const [ada, ben] = [await w.person('ada', { dollars: 50 }), await w.person('ben', { dollars: 50 })];
    const good = await offer(ada);
    const stranger = (await offer(ada, { by: privateKeyToAccount(generatePrivateKey()) })).input;
    const other = await offer(ada);
    for (const wrong of [
      stranger,
      ...[{ id: randomUUID() }, { amount: '2.48' }, { partner: ben.wallet.address }, { payer: ben.wallet.address }].map((more) => ({
        ...good.input,
        ...more,
      })),
      { ...good.input, straight: { ...good.input.straight, until: good.input.straight.until + 1 } },
      { ...good.input, straight: other.input.straight },
    ])
      await expect(bank.offer(wrong)).rejects.toThrow('address_unknown');
    await expect(bank.offer({ ...good.input, ours: '0.04' })).rejects.toThrow('amount_wrong');
    const first = await bank.offer(good.input);
    expect(await bank.offer(good.input)).toEqual(first);
    expect(first).toMatchObject({ askBefore: null, spend: { state: 'to_sign', straight: { dollars: 'there', backBy: null } } });
    expect(await w.balance(ada)).toBe(usd(50));
  });

  it('asks the wallet for one transfer of exactly that, which nobody else can sign and which ends before its address does', async () => {
    const [cid, dan] = [await w.person('cid', { dollars: 50 }), await w.person('dan', { dollars: 50 })];
    const one = await pays(cid, { lasts: 40 });
    const [asked] = one.toSign;
    expect(asked?.typedData.primaryType).toBe('TransferWithAuthorization');
    expect(asked?.typedData.message).toMatchObject({ value: '2470000', validBefore: String(one.input.straight.until) });
    expect(String(asked?.typedData.message['to']).toLowerCase()).toBe(one.input.partner);
    expect(one.terms).toMatchObject({ partner: one.input.partner, ours: '0', straight: one.input.straight.signature });
    expect(await w.no(dan, call.SPEND_WORDS, { at: { id: one.id } })).toBe('404 personal_pay.not_found');
    expect(await w.no(dan, call.SPEND_SIGN, one.press)).toBe('404 personal_pay.not_found');
    // Nobody signs in time: then it never can go.
    await w.wait(41n);
    expect(await w.no(cid, call.SPEND_SIGN, one.press)).toBe('409 personal_pay.over');
    await w.chain.finish();
    await is(one.id, 'missed');
    expect([await w.balance(cid), await at(one.input.partner)]).toEqual([usd(50), 0n]);
  });
});

// Catches: a second transfer, "Paid" said because the dollars got there, and dollars of ours in a payment that has none.
it('goes there once, however often it is pressed, and is paid only by the partner’s word', async () => {
  const eve = await w.person('eve', { dollars: 50 });
  const one = await pays(eve);
  await Promise.all([1, 2, 3].map(() => w.ok(eve, call.SPEND_SIGN, one.press)));
  const landed = await is(one.id, 'held');
  await w.rounds(3);
  expect([await w.balance(eve), await at(one.input.partner), await at(w.app.network.pay)]).toEqual([usd(47.53), usd(2.47), 0n]);
  expect(landed.spend).toMatchObject({ final: false, straight: { dollars: 'there' }, moved: [{ way: 'out' }] });
  // Its contract words count for nothing here, and nothing of ours can give it back.
  const signature = `0x${'11'.repeat(65)}`;
  await expect(bank.said({ id: one.id, said: 'made', signature })).rejects.toThrow('not_waiting');
  await expect(bank.refund({ id: one.id, refund: randomUUID(), amount: '1' })).rejects.toThrow('not_refundable');
  await bank.told({ id: one.id, told: 'paid' });
  await bank.told({ id: one.id, told: 'paid' });
  await is(one.id, 'paid');
  await expect(bank.told({ id: one.id, told: 'kept' })).rejects.toThrow('not_waiting');
  const [receipt] = (await w.ok(eve, MONEY_RECEIPTS, { by: money.url })).receipts;
  expect([receipt?.what.payee, receipt?.fact?.amount]).toEqual(['Warung Ibu Sari', '2.47']);
});

// Catches: "your dollars are back" said because somebody says so, and a day that stays used up by dollars that came back.
it('on their way back is said until when, and back only once the network shows exactly that much in the same wallet', async () => {
  const fay = await w.person('fay', { dollars: 30 });
  await w.ok(fay, MONEY_DAY, { by: money.url, body: { day: '10' } });
  const [one, other] = [await there(fay, { amount: '4' }), await there(fay, { amount: '4' })];
  const backBy = new Date((Math.floor(Date.now() / 1000) + 86_400) * 1000).toISOString();
  await bank.told({ id: one.id, told: 'returning', backBy });
  expect((await is(one.id, 'held')).spend.straight).toEqual({ dollars: 'returning', backBy });
  await expect(bank.told({ id: one.id, told: 'paid' })).rejects.toThrow('not_waiting');
  const [less, back] = [await sends(fay.wallet.address, usd(3.99)), await sends(fay.wallet.address, usd(4))];
  // It names one that brought less, one to somebody else, one that isn't there, and the one that took the dollars away.
  for (const wrong of [less, await sends(partner.address, usd(4)), `0x${'ab'.repeat(32)}`, one.landed]) {
    const now = await there(fay, { amount: '0.01' });
    await bank.told({ id: now.id, told: 'returned', transaction: wrong });
    await w.rounds(2);
    expect((await bank.seen({ id: now.id })).spend).toMatchObject({ state: 'held', straight: { dollars: 'returning' } });
  }
  const [wallet, elsewhere] = [fay.wallet.address, partner.address];
  // From the address of her payment it is hers coming back before anybody has said so, and in any other transaction only once the partner has named it.
  expect(await seller.returns({ wallet, from: one.input.partner, transaction: less })).toEqual({ theirs: true });
  expect(await seller.returns({ wallet, from: elsewhere, transaction: back })).toEqual({ theirs: false });
  await bank.told({ id: one.id, told: 'returned', transaction: back });
  expect(await seller.returns({ wallet, from: elsewhere, transaction: back })).toEqual({ theirs: true });
  expect(await seller.returns({ wallet: elsewhere, from: one.input.partner, transaction: back })).toEqual({ theirs: false });
  await expect(bank.returns({ wallet, from: elsewhere, transaction: back })).rejects.toThrow('service_only');
  const said = await is(one.id, 'returned');
  expect(said.spend.moved).toEqual([
    { hash: one.landed, way: 'out' },
    { hash: back, way: 'back' },
  ]);
  await expect(bank.told({ id: other.id, told: 'returned', transaction: back })).rejects.toThrow('id_used');
  await w.chain.finish();
  await until('that to be for good', () => bank.seen({ id: one.id }), { good: ({ spend }) => spend.final });
  await until('the day to have room again', () => purse(fay), { good: (p) => p.day.left === '5.96' });
});

// Catches: a payment that the partner reverses days later and that goes on reading "Paid".
it('paid and then sent back: it says so, and the receipt too', async () => {
  const gus = await w.person('gus', { dollars: 20 });
  const one = await there(gus, { amount: '5' });
  await bank.told({ id: one.id, told: 'paid' });
  await is(one.id, 'paid');
  await w.chain.finish();
  await w.rounds(3);
  expect((await bank.seen({ id: one.id })).spend).toMatchObject({ state: 'paid', final: false });
  await bank.told({ id: one.id, told: 'returned', transaction: await sends(gus.wallet.address, usd(5)) });
  await is(one.id, 'returned');
  const receipts = async () => (await w.ok(gus, MONEY_RECEIPTS, { by: money.url })).receipts;
  await until('the receipt to say it', receipts, { good: ([first]) => first?.refunded === '5' });
});

// Catches: a refund that reads "on its way" for good because nobody of us can send it, one that counts twice, and one that counts before it is there.
it('what the shop gives back comes from the partner, in parts, each once, and counts once the network shows it', async () => {
  const jo = await w.person('jo', { dollars: 30 });
  await w.ok(jo, MONEY_DAY, { by: money.url, body: { day: '10' } });
  const one = await there(jo, { amount: '6' });
  const [first, second] = [randomUUID(), randomUUID()];
  const part = (refund: string, amount: string, transaction: string) => ({ id: one.id, refund, reason: refund, amount, transaction });
  const two = await sends(jo.wallet.address, usd(2));
  await expect(bank.refund(part(first, '2', two))).rejects.toThrow('not_refundable');
  await bank.told({ id: one.id, told: 'paid' });
  await is(one.id, 'paid');
  // It names one that isn't there, and one that brought less. It is on its way until it names the right one.
  for (const wrong of [`0x${'cd'.repeat(32)}`, await sends(jo.wallet.address, usd(1.99))]) {
    expect((await bank.refund(part(first, '2', wrong))).refund.state).toBe('sending');
    await w.rounds(2);
    expect((await bank.seen({ id: one.id })).spend).toMatchObject({ refunded: '0', refunds: [{ state: 'sending' }] });
  }
  expect((await bank.refund(part(first, '2', two))).toSign).toBeNull();
  const arrived = () => bank.refund(part(first, '2', two));
  await until('the first part to be there', arrived, { good: ({ refund }) => refund.state === 'arrived' });
  // The same transaction is no second refund, nor the return of another payment, and no more comes back than was paid.
  await expect(bank.refund(part(second, '2', two))).rejects.toThrow('id_used');
  await expect(bank.refund({ ...part(second, '2', two), reason: first })).rejects.toThrow('not_refundable');
  const other = await there(jo, { amount: '2' });
  await expect(bank.told({ id: other.id, told: 'returned', transaction: two })).rejects.toThrow('id_used');
  await expect(bank.refund(part(second, '4.01', await sends(jo.wallet.address, usd(4.01))))).rejects.toThrow('amount_wrong');
  const rest = part(second, '4', await sends(jo.wallet.address, usd(4)));
  await bank.refund(rest);
  const end = await is(one.id, 'paid', (s) => s.refunded === '6');
  expect(end.spend.moved?.map(({ way }) => way)).toEqual(['out', 'back', 'back']);
  await w.chain.finish();
  await until('the day to have room again', () => purse(jo), { good: (p) => p.day.left === '8' });
  const receipts = async () => (await w.ok(jo, MONEY_RECEIPTS, { by: money.url })).receipts;
  await until('the receipt to say it', receipts, { good: (all) => all.some((r) => r.refunded === '6') });
});

// Catches: a sale that was taken back after the shop had given a part of it back. The partner brings only the rest, and it reads "on its way" for good.
it('paid, given back in part and then sent back: what is left is all of it, also where that part is heard of last', async () => {
  const lea = await w.person('lea', { dollars: 30 });
  await w.ok(lea, MONEY_DAY, { by: money.url, body: { day: '20' } });
  const receipts = async () => (await w.ok(lea, MONEY_RECEIPTS, { by: money.url })).receipts;
  for (const isLate of [false, true]) {
    const one = await there(lea, { amount: '6' });
    await bank.told({ id: one.id, told: 'paid' });
    await is(one.id, 'paid');
    const refund = randomUUID();
    const [part, rest] = [await sends(lea.wallet.address, usd(3)), await sends(lea.wallet.address, usd(3))];
    const gives = (transaction: string) => bank.refund({ id: one.id, refund, reason: refund, amount: '3', transaction });
    const back = () => bank.told({ id: one.id, told: 'returned', transaction: rest });
    if (!isLate) {
      await gives(part);
      await is(one.id, 'paid', (s) => s.refunded === '3');
    }
    await back();
    if (isLate) {
      // Until the part is known, three dollars aren't the six that were paid.
      await w.rounds(2);
      expect((await bank.seen({ id: one.id })).spend).toMatchObject({ state: 'held', straight: { dollars: 'returning' } });
      // One transaction is never both.
      await expect(gives(rest)).rejects.toThrow('id_used');
      await gives(part);
    }
    const end = await is(one.id, 'returned', (s) => s.refunded === '3');
    expect(end.spend.moved).toHaveLength(3);
    await back();
    await w.chain.finish();
    await until('that to be for good', () => bank.seen({ id: one.id }), { good: ({ spend }) => spend.final });
    await expect(
      bank.refund({ id: one.id, refund: randomUUID(), amount: '3', transaction: await sends(lea.wallet.address, usd(3)) }),
    ).rejects.toThrow('not_refundable');
  }
  await until('the day to have room again', () => purse(lea), { good: (p) => p.day.left === '20' });
  await until('the receipts to say it', receipts, { good: (all) => all.filter((r) => r.refunded === '6').length === 2 });
});

it('kept there in the payer’s name is no payment and nothing that came back, and it is the last word', async () => {
  const hal = await w.person('hal', { dollars: 20 });
  const one = await there(hal, { amount: '5' });
  await bank.told({ id: one.id, told: 'kept' });
  await w.chain.finish();
  const end = await is(one.id, 'held', (s) => s.final);
  expect(end.spend).toMatchObject({ straight: { dollars: 'kept', backBy: null }, moved: [{ way: 'out' }] });
  await expect(bank.told({ id: one.id, told: 'paid' })).rejects.toThrow('not_waiting');
  // Only that service may say any of this, and only of one that goes straight.
  await expect(
    spendDoor({ s2s: undefined, url: w.url, service: 'svc-pay', secret: money.secret }).told({ id: one.id, told: 'kept' }),
  ).rejects.toThrow('service_only');
  await expect(bank.told({ id: randomUUID(), told: 'paid' })).rejects.toThrow('not_found');
});

it('the network takes back the block it went in with: it goes there again, once', async () => {
  const ivy = await w.person('ivy', { dollars: 10 });
  const one = await there(ivy, { amount: '4' });
  await w.chain.replace(1);
  await w.rounds(3);
  await is(one.id, 'held');
  expect([await w.balance(ivy), await at(one.input.partner)]).toEqual([usd(6), usd(4)]);
});

it('a wallet that somebody brought pays there as well, and only while it is connected', async () => {
  const own = await w.person('kai', { dollars: 0 });
  const meta = { ...own, wallet: privateKeyToAccount(generatePrivateKey()) };
  const from = meta.wallet.address;
  await w.chain.mint(from, usd(20));
  const offered = await offer(meta, { amount: '6' });
  await bank.offer(offered.input);
  const ask = { at: { id: offered.id }, body: { from } };
  expect(await w.no(own, call.SPEND_WORDS, ask)).toBe('404 personal_pay.not_your_wallet');
  w.brought.set(own.id, [{ address: from, status: 'live', connectedAt: '2027-01-01T01:00:00.000Z' }]);
  const { toSign } = await w.ok(own, call.SPEND_WORDS, ask);
  const signature = (await w.sign(meta, toSign)).signatures[0]?.signature ?? '';
  await w.ok(own, call.SPEND_SIGN, { at: { id: offered.id }, body: { signature } });
  await is(offered.id, 'held');
  expect([await at(from), await at(offered.input.partner)]).toEqual([usd(14), usd(6)]);
});
