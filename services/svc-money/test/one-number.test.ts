import { randomBytes } from 'node:crypto';
import type { Terms } from '@intafaced/money-contract';
import { lowerHex } from '@intafaced/feature-kit';
import { moreCardsAddress, payOnceAddress } from '@intafaced/personal-pay-vault';
import type { Hex } from 'viem';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { Service, USD } from './support/world.js';

/** One number of a wallet goes once, whoever signed what under it, and only the network says what went. Its clock is five minutes behind ours here. */
let s: Service;
beforeAll(async () => {
  s = await Service.start({ behind: 300, env: { MONEY_DAY_MOST: '1000', MONEY_BILLS_MOST: '5000' } });
});
afterAll(() => s?.stop());

let made = 0;
const [BOB, ATTACKER, OWN] = ['b0', 'a7', '0f'].map((one) => `0x${one.repeat(20)}`) as [string, string, string];
const later = (seconds: number): string => new Date((Math.floor(Number(s.network.newest.ms) / 1000) + seconds) * 1000).toISOString();
const payment = (amount: string, more: Partial<Terms> = {}): Terms => ({
  key: `payment:${++made}`,
  amount,
  to: BOB,
  toUser: null,
  nonce: `0x${randomBytes(32).toString('hex')}`,
  validFrom: null,
  diesAt: later(3_600),
  what: { kind: 'person', title: 'Dinner', payee: 'bob' },
  refunds: null,
  ...more,
});
const rich = () => {
  const [me, wallet] = [s.someone(), s.wallet()];
  s.give(wallet, '100000');
  const asks = s.payer(me);
  return {
    me,
    wallet,
    asks,
    used: async () => (await asks.open()).ward.used,
    pay: (terms: Terms, more: { signedAt?: string } = {}) =>
      s.door('people-pay').take({ userId: me, wallet, takes: [{ ...terms, ...more }] }),
    signs: ({ nonce, to, amount, validFrom, diesAt }: Terms, more: { yes?: true } = {}) =>
      s.leaves().ask({ userId: me, send: { from: 'signature', coin: DOLLARS, wallet, nonce, to, amount, validFrom, diesAt, ...more } }),
    sends: (nonce: number, amount: string, more: { to?: string } = {}) =>
      s.leaves().ask({ userId: me, send: { from: 'wallet', coin: DOLLARS, wallet, nonce, to: BOB, amount, ...more } }),
  };
};
const DOLLARS = { chainId: 84_532, token: USD };
const final = async () => {
  await s.pass(200);
  await s.look();
};
const goes = async (wallet: string, terms: Terms) => {
  await s.send(wallet, terms);
  await final();
};

// The first of all: every other one here moves the network's clock on.
// Catches: "nothing can go any more" by our own clock while the token would still take it.
it('names a signature for as long as the network’s clock lets it go, and not ours', async () => {
  const mine = rich();
  const one = payment('900', { diesAt: later(100) });
  expect(Date.parse(one.diesAt)).toBeLessThan(Date.now());
  expect((await mine.signs(one)).no).toBeNull();
  expect((await mine.asks.open()).signed).toHaveLength(1);
  expect(await mine.used()).toBe('900');
});

// Catches: a page that names Bob, or nobody, while somebody else can still take the money.
it('names everybody who can still hand in a number, each with what they can take, whatever was signed or promised after it', async () => {
  const mine = rich();
  const theirs = payment('500', { to: ATTACKER });
  expect((await mine.signs(theirs)).no).toBeNull();
  const bobs = { ...theirs, to: BOB };
  expect((await mine.signs(bobs)).no).toBeNull();
  expect((await mine.pay(bobs)).ok).toBe(true);
  const named = async (all = mine) => (await all.asks.open()).signed.map(({ to, amount }) => ({ to, amount }));
  expect(await named()).toEqual([{ to: ATTACKER, amount: '500' }]);
  expect((await mine.asks.off()).signed.map(({ to }) => to)).toEqual([ATTACKER]);
  // Only one of the two can go, so it counts once.
  expect(await mine.used()).toBe('500');
  await goes(mine.wallet, theirs);
  expect(s.usdc.units(ATTACKER as Hex)).toBe(500_000_000n);
  expect(await mine.used()).toBe('500');
  expect(await named()).toEqual([]);

  const other = rich();
  const long = payment('1000', { to: ATTACKER, diesAt: later(864_000) });
  expect((await other.signs(long)).no).toBeNull();
  expect((await other.signs({ ...long, to: BOB, amount: '0.01', diesAt: later(3_600) })).no).toBeNull();
  const all = (await other.asks.open()).signed;
  expect(all.map(({ to, amount }) => [to, amount])).toEqual(
    expect.arrayContaining([
      [ATTACKER, '1000'],
      [BOB, '0.01'],
    ]),
  );
  expect(all.find(({ to }) => to === ATTACKER)?.diesAt).toBe(long.diesAt);
  // The same person for less says nothing new.
  expect((await other.signs({ ...long, amount: '5' })).no).toBeNull();
  expect(await named(other)).toHaveLength(2);
});

// Catches: "not seen on the network yet" and "can still go" about money that arrived a quarter of an hour ago.
it('names nothing as still going that the newest block shows, counts it all the same, and names it again if that block is taken back', async () => {
  const mine = rich();
  const one = payment('300');
  expect((await mine.signs(one)).no).toBeNull();
  expect((await mine.sends(0, '200')).no).toBeNull();
  const named = async () => {
    const { signed, sending } = await mine.asks.open();
    return [signed.length, sending.length];
  };
  await s.look();
  expect(await named()).toEqual([1, 1]);
  await s.pay(mine.wallet, one);
  s.transfer(mine.wallet, BOB, '200');
  await s.network.blocks(1);
  await s.look();
  expect(await named()).toEqual([0, 0]);
  expect(await mine.used()).toBe('500');
  await s.takeBack(2);
  await s.look();
  expect(await named()).toEqual([1, 1]);
  expect(await mine.used()).toBe('500');
});

// Nothing frees it but the network, because whoever has what was signed can hand it in, whatever one node said. Stricter than before: until now a word of
// ours could free it, and nobody ever said it.
// Catches: a day that lets more go than its limit, and "free again tomorrow" said anew every day about something that still can go.
it('what nobody has seen counts until its number is used, names no day, and the next one under it is what frees the rest', async () => {
  const mine = rich();
  expect((await mine.sends(0, '1000')).no).toBeNull();
  const { sql } = s.running.app;
  await sql`UPDATE sends SET at = at - interval '7 days' WHERE user_id = ${mine.me}`;
  const { ward, sending } = await mine.asks.open();
  expect([ward.used, ward.left, ward.frees]).toEqual(['1000', '0', []]);
  expect(sending).toMatchObject([{ to: BOB, amount: '1000' }]);
  expect(await mine.sends(1, '1')).toMatchObject({ no: 'over_day', again: null });
  // The same number carries only one of them, so a smaller one may go in its place. Until it is there, the dearest of the two counts.
  expect((await mine.sends(0, '5')).no).toBeNull();
  expect(await mine.used()).toBe('1000');
  expect(await mine.sends(1, '1')).toMatchObject({ no: 'over_day' });
  s.transfer(mine.wallet, BOB, '5');
  await final();
  expect(await mine.used()).toBe('5');
  expect((await mine.asks.open()).sending).toEqual([]);
  expect((await mine.sends(1, '995')).no).toBeNull();
});

// Catches: money that stays theirs and uses up their day, because a payment that failed had the same number.
it('counts under a number only what went to whom it was asked for', async () => {
  const mine = rich();
  expect((await mine.sends(0, '10')).no).toBeNull();
  s.transfer(mine.wallet, OWN, '5000');
  await final();
  expect(await mine.used()).toBe('0');
  // To one of two that were asked for.
  expect((await mine.sends(1, '10')).no).toBeNull();
  expect((await mine.sends(1, '30', { to: ATTACKER })).no).toBeNull();
  expect(await mine.used()).toBe('30');
  s.transfer(mine.wallet, BOB, '10');
  await final();
  expect(await mine.used()).toBe('10');
});

// Catches: a payment that left at a price which nobody told us, called "stopped", and its room in the day given away again.
it('what really moved is what counts and what the receipt says, also for more than was promised', async () => {
  const mine = rich();
  const one = payment('40');
  expect((await mine.pay(one)).ok).toBe(true);
  await s.send(mine.wallet, { ...one, amount: '80' });
  await s.pass(4);
  await s.look();
  expect(await mine.used()).toBe('80');
  await final();
  expect(await mine.used()).toBe('80');
  expect((await mine.asks.receipts())[0]).toMatchObject({ state: 'final', fact: { amount: '80' } });
  // To somebody else it is another payment, and leaves the day just as much. Already while the network could still take it back.
  const other = payment('40');
  expect((await mine.pay(other)).ok).toBe(true);
  await s.send(mine.wallet, { ...other, to: ATTACKER, amount: '700' });
  await s.pass(4);
  await s.look();
  expect(await mine.used()).toBe('780');
  await final();
  expect(await mine.used()).toBe('780');
  expect((await mine.asks.receipts())[0]).toMatchObject({ state: 'released', why: 'stopped', fact: null });
});

// Catches: a payment that was signed while its person had stopped them all, and goes out by itself once they let new ones go.
it('takes nothing that was signed before payments went again', async () => {
  const mine = rich();
  const before = new Date().toISOString();
  expect((await mine.pay(payment('1'), { signedAt: before })).ok).toBe(true);
  await mine.asks.off();
  await mine.asks.on();
  expect(await mine.pay(payment('2'), { signedAt: before })).toEqual({ ok: false, code: 'money.off' });
  expect((await mine.pay(payment('3'), { signedAt: new Date(Date.now() + 1_000).toISOString() })).ok).toBe(true);
  // To press it once more moves nothing.
  await s.running.app.sql`UPDATE payers SET on_since = on_since - interval '1 minute' WHERE user_id = ${mine.me}`;
  const after = new Date(Date.now() - 30_000).toISOString();
  await mine.asks.on();
  expect((await mine.pay(payment('4'), { signedAt: after })).ok).toBe(true);
});

const guest = (came: string) => {
  const wallet = s.wallet();
  s.give(wallet, came);
  return wallet;
};
// Catches: a refund that finished while nobody looked and is then missing from the receipt, or there twice, or frees or eats room that isn't there.
it('a partial refund that nobody saw finish before a restart is on the receipt once, and exactly the rest can still go back', async () => {
  const [shop, buyer] = [rich(), rich()];
  const paid = payment('30', { to: shop.wallet, toUser: shop.me, what: { kind: 'purchase', title: 'Shoes', payee: 'Shop' } });
  const door = s.door('get-paid');
  expect((await door.take({ userId: buyer.me, wallet: buyer.wallet, takes: [paid] })).ok).toBe(true);
  await goes(buyer.wallet, paid);
  const back = (amount: string) =>
    payment(amount, { to: buyer.wallet, toUser: buyer.me, refunds: paid.key, what: { kind: 'refund', title: 'Shoes', payee: null } });
  const says = ({ nonce, to, amount, diesAt }: Terms) =>
    door.givesBack({ userId: shop.me, wallet: shop.wallet, nonce, to, amount, diesAt, came: { from: buyer.wallet, nonce: paid.nonce } });
  const takes = (terms: Terms) => door.take({ userId: shop.me, wallet: shop.wallet, takes: [terms] });
  const tooMuch = { ok: false, code: 'money.refund_too_much' };
  // The two places that know what is left: what the shop announces, and what it promises. A no writes nothing down.
  const noneBeyond = async (amount: string) => {
    expect(await says(back(amount))).toEqual(tooMuch);
    expect(await takes(back(amount))).toEqual(tooMuch);
  };
  const receipt = async () => {
    const all = await buyer.asks.receipts();
    expect(all).toHaveLength(1);
    return all[0];
  };

  const part = back('12.5');
  expect(await says(part)).toEqual({ ok: true });
  expect((await takes(part)).ok).toBe(true);
  await s.send(shop.wallet, part);
  // The network finishes it. Nothing here looks: in this suite the watch has a round only when it is told to.
  await s.network.pass(200);
  expect(s.usdc.units(buyer.wallet as Hex)).toBe(99_982_500_000n);
  await s.again();
  expect(await receipt()).toMatchObject({ refunded: '0', refundedBy: [] });
  await noneBeyond('17.51');

  // The new one catches up from what was written down, and hears the same again: by itself, from the shop, and after one more restart.
  const caughtUp = async () => {
    await s.look();
    const now = await receipt();
    expect(now).toMatchObject({ fact: { amount: '30' }, refunded: '12.5', refundedBy: [{ amount: '12.5' }] });
    expect(now?.refundedBy).toHaveLength(1);
    await noneBeyond('17.51');
    return now;
  };
  const first = await caughtUp();
  expect(await says(part)).toEqual({ ok: true });
  expect(await takes(part)).toMatchObject({ ok: true, promises: [{ state: 'final', fact: { amount: '12.5' } }] });
  expect(await caughtUp()).toEqual(first);
  await s.again();
  expect(await caughtUp()).toEqual(first);

  // A draft that nobody asked for makes room for the next one, so the rest is there in full, and once.
  const [draft, rest] = [back('17.5'), back('17.5')];
  expect(await says(draft)).toEqual({ ok: true });
  expect(await says(rest)).toEqual({ ok: true });
  expect((await takes(rest)).ok).toBe(true);
  await noneBeyond('0.01');
  // What is only promised is on no receipt yet.
  expect(await receipt()).toEqual(first);
  await goes(shop.wallet, rest);
  expect(await receipt()).toMatchObject({ refunded: '30', refundedBy: [{ amount: '12.5' }, { amount: '17.5' }] });
  expect(s.usdc.units(buyer.wallet as Hex)).toBe(100_000_000_000n);
});

// Catches: somebody who pays a friend above their limit, because the friend once paid them.
it('what a friend paid frees nothing, whoever says that it goes back', async () => {
  const [alice, bob] = [rich(), rich()];
  const paid = payment('1000', { to: alice.wallet, toUser: alice.me });
  expect((await bob.pay(paid)).ok).toBe(true);
  await goes(bob.wallet, paid);
  await alice.asks.day('100');
  expect((await alice.signs(payment('100'))).no).toBeNull();
  const back = payment('1000', { to: bob.wallet });
  const { nonce, to, amount, diesAt } = back;
  const says = { userId: alice.me, wallet: alice.wallet, nonce, to, amount, diesAt, came: { from: bob.wallet, nonce: paid.nonce } };
  expect((await alice.signs(back)).no).toBe('over_day');
  expect(await s.door('get-paid').givesBack(says)).toEqual({ ok: false, code: 'money.refund_unknown' });
  await expect(s.door('people-pay').givesBack(says)).rejects.toThrow('money.service_only');
  expect((await alice.signs(back)).no).toBe('over_day');
  expect(await alice.used()).toBe('100');
});

it('money goes back only to who paid it, for no longer than was said, and its room is free again when it never went', async () => {
  const shop = rich();
  const [buyer, paid] = [guest('300'), payment('300', { to: shop.wallet, toUser: shop.me })];
  await shop.asks.day('10');
  const door = s.door('get-paid');
  const says = (terms: Terms, came = { from: buyer, nonce: paid.nonce }, whose: Pick<typeof shop, 'me' | 'wallet'> = shop) =>
    door.givesBack({
      userId: whose.me,
      wallet: whose.wallet,
      nonce: terms.nonce,
      to: terms.to,
      amount: terms.amount,
      diesAt: terms.diesAt,
      came,
    });
  const back = payment('300', { to: buyer, diesAt: later(2_000), what: { kind: 'refund', title: 'Back', payee: null } });
  const unknown = { ok: false, code: 'money.refund_unknown' };
  expect(await says(back)).toEqual(unknown);
  await s.send(buyer, paid);
  await s.pass(4);
  expect(await says(back, { from: buyer, nonce: payment('1').nonce })).toEqual(unknown);
  expect(await says({ ...back, to: ATTACKER })).toEqual(unknown);
  expect(await says(back, undefined, rich())).toEqual(unknown);
  // Until nothing can take back what came, it counts like any payment, and isn't promised.
  expect(await says(back)).toEqual({ ok: true });
  expect((await shop.signs(back)).no).toBe('over_day');
  const takes = (terms: Terms) => door.take({ userId: shop.me, wallet: shop.wallet, takes: [terms] });
  expect(await takes(back)).toEqual({ ok: false, code: 'money.refund_early' });
  await final();
  expect((await shop.signs(back)).no).toBeNull();
  const again = { ...back, key: `${back.key}:2` };
  expect((await takes(again)).ok).toBe(true);
  expect(await shop.used()).toBe('0');
  // The same number with other words is something else, and one that lives longer than was said is a payment.
  expect(await says({ ...back, amount: '299' })).toEqual(unknown);
  expect((await shop.signs({ ...back, diesAt: later(9_000) })).no).toBe('over_day');
  const second = payment('300', { to: buyer });
  expect(await says(second)).toEqual({ ok: false, code: 'money.refund_too_much' });
  await s.pass(2_200);
  await final();
  expect(await says(second)).toEqual({ ok: true });
  await goes(shop.wallet, second);
  expect(await shop.used()).toBe('0');
  expect(await says(payment('0.01', { to: buyer }))).toEqual({ ok: false, code: 'money.refund_too_much' });
  s.see(false);
  await expect(says(payment('1', { to: buyer }))).rejects.toThrow('money.unseen');
  s.see(true);
});

// Catches: money that leaves beside the limit as a refund of a purchase that the network took back.
it('gives nothing back of what was taken back, and then counts in full, also once it is gone', async () => {
  const shop = rich();
  const sale = async (amount: string) => {
    const [buyer, paid] = [guest(amount), payment(amount, { to: shop.wallet, toUser: shop.me })];
    await s.send(buyer, paid);
    await s.pass(4);
    const back = payment(amount, { to: buyer });
    const { nonce, to, diesAt } = back;
    const says = { userId: shop.me, wallet: shop.wallet, nonce, to, amount, diesAt, came: { from: buyer, nonce: paid.nonce } };
    expect(await s.door('get-paid').givesBack(says)).toEqual({ ok: true });
    return back;
  };
  const stays = await sale('900');
  expect((await shop.signs(stays)).no).toBeNull();
  expect(await shop.used()).toBe('900');
  await final();
  expect(await shop.used()).toBe('0');
  const gone = await sale('900');
  expect((await shop.signs(gone)).no).toBeNull();
  await s.takeBack(4);
  expect(await shop.used()).toBe('900');
  await goes(shop.wallet, gone);
  expect(s.usdc.units(gone.to as Hex)).toBe(1_800_000_000n);
  await final();
  expect(await shop.used()).toBe('900');
  expect((await shop.signs(payment('101'))).no).toBe('over_day');
});

// Catches: more than the limit in one block, because a small promise under a number makes the large signature under it forgotten.
it('a promise counts for the dearest that was signed under its number, for whoever it was', async () => {
  const mine = rich();
  const theirs = payment('1000', { to: ATTACKER, diesAt: later(864_000) });
  expect((await mine.signs(theirs)).no).toBeNull();
  const small = (): Terms => payment('1', { nonce: theirs.nonce });
  const both = { userId: mine.me, wallet: mine.wallet, takes: [small(), payment('999')] };
  expect(await s.door('people-pay').take(both)).toMatchObject({ ok: false, code: 'money.over_day' });
  // By itself it adds nothing: one of the two can go.
  expect((await mine.pay(small())).ok).toBe(true);
  expect(await mine.used()).toBe('1000');
  expect(await mine.pay(payment('0.01'))).toMatchObject({ ok: false, code: 'money.over_day' });
  await goes(mine.wallet, theirs);
  expect(await mine.used()).toBe('1000');

  const lowered = rich();
  const high = payment('900', { to: ATTACKER });
  expect((await lowered.signs(high)).no).toBeNull();
  await lowered.asks.day('500');
  expect(await lowered.pay(payment('100', { nonce: high.nonce }))).toMatchObject({ ok: false, code: 'money.over_day' });
});

// Catches: a refund that never gets an answer, because the purchase lies months back and every block since then is searched for it.
it('looks for what came where the shop saw it, and believes nothing because of that', async () => {
  const shop = rich();
  const [buyer, paid] = [guest('50'), payment('50', { to: shop.wallet, toUser: shop.me })];
  await s.pay(buyer, paid);
  const block = Number(s.network.newest.number);
  await s.pass(60);
  const says = (seen?: number) => {
    const { nonce, to, amount, diesAt } = payment('10', { to: buyer });
    const came = { from: buyer, nonce: paid.nonce, ...(seen !== undefined && { block: seen }) };
    return s.door('get-paid').givesBack({ userId: shop.me, wallet: shop.wallet, nonce, to, amount, diesAt, came });
  };
  // A wrong place is no reason for a no, and none at all neither.
  for (const seen of [block + 3, block + 1_000_000, undefined]) expect(await says(seen)).toEqual({ ok: true });
  const isSearch = (asked: string) => asked.includes('fromBlock') && !asked.includes(`"fromBlock":"0x${block.toString(16)}"`);
  s.provider.aim = ({ method, params }) => (method === 'eth_getLogs' && isSearch(JSON.stringify(params)) ? { fault: 'error' } : undefined);
  await expect(says()).rejects.toThrow('money.unseen');
  expect(await says(block)).toEqual({ ok: true });
  s.provider.aim = null;
});

// Catches: the money of before a payment beside a number from after it, so that the same dollar looks free for a moment.
it('asks a second time when the next block came while it read one', async () => {
  const { network } = s.running.app;
  let asked = 0;
  const [first, second] = await network.asOfNewest(async ({ number }) => {
    if (++asked === 1) await s.network.blocks(1);
    return [number, asked];
  });
  expect(second).toBe(2);
  expect(BigInt(first ?? 0)).toBeLessThan((await network.newest()).number);
  await network.asOfNewest(async () => void asked++);
  expect(asked).toBe(3);
});

// The separate receipt tests prove the card's two transfers. Here the real promises and limits
// have to accept exactly the merchant's return of those dollars, never another payment.
it('returning a verified wallet card purchase does not spend a shop’s daily allowance', async () => {
  const [shop, buyer] = [rich(), rich()];
  const contract = lowerHex(payOnceAddress(USD));
  const paid = payment('4.1', { key: 'spend:one:0', to: contract, what: { kind: 'purchase', title: 'Lunch', payee: 'Shop' } });
  expect((await buyer.pay(paid)).ok).toBe(true);
  await goes(buyer.wallet, paid);
  await shop.asks.day('1');
  const back = payment('4.1', { to: buyer.wallet, what: { kind: 'refund', title: 'Lunch', payee: null } });
  const { nonce, to, amount, diesAt } = back;
  const says = { userId: shop.me, wallet: shop.wallet, nonce, to, amount, diesAt, came: { from: buyer.wallet, nonce: paid.nonce } };
  expect((await shop.signs(back)).no).toBe('over_day');
  const { network } = s.running.app;
  const block = (await network.head()).final;
  const proof = vi.spyOn(network, 'brought').mockResolvedValue({ to: lowerHex(shop.wallet), units: 4_100_000n, block, viaCard: contract });
  try {
    const door = s.door('get-paid');
    expect(await door.givesBack({ ...says, to: rich().wallet })).toEqual({ ok: false, code: 'money.refund_unknown' });
    expect(await door.givesBack(says)).toEqual({ ok: true });
    expect((await shop.signs(back)).no).toBeNull();
    expect(await shop.used()).toBe('0');
    expect(await door.givesBack({ ...says, nonce: payment('1').nonce })).toEqual({ ok: false, code: 'money.refund_too_much' });
    expect((await door.take({ userId: shop.me, wallet: shop.wallet, takes: [back] })).ok).toBe(true);
    expect((await buyer.asks.receipts())[0]?.refunded).toBe('0');
    await goes(shop.wallet, back);
    const [purchase] = await buyer.asks.receipts();
    expect(purchase).toMatchObject({ refunded: '4.1', refundedBy: [{ amount: '4.1' }] });
    const tx = purchase?.refundedBy[0]?.id.split(':')[1] ?? '';
    expect((await buyer.asks.whatFor(tx)).refundOf).toEqual([purchase]);
    expect((await rich().asks.whatFor(tx)).refundOf).toEqual([]);
  } finally {
    proof.mockRestore();
  }
});

// Catches: whoever holds somebody's card signing their own dollars away under that payment's number, past their own limit for a day.
it('a payment promised out of the card owner’s wallet covers only that payment, and nothing else that its holder signs under the number', async () => {
  const [owner, holder] = [rich(), rich()];
  const sale = payment('40', { to: payOnceAddress(USD).toLowerCase(), by: holder.wallet });
  expect((await owner.pay(sale)).ok).toBe(true);
  expect((await holder.signs(sale)).no).toBeNull();
  expect([await owner.used(), await holder.used()]).toEqual(['40', '0']);
  for (const other of [{ to: ATTACKER }, { amount: '900' }]) expect((await holder.signs({ ...sale, ...other })).no).toBeNull();
  expect([await owner.used(), await holder.used()]).toEqual(['40', '900']);
  expect((await holder.asks.open()).signed.map(({ to, amount }) => [to, amount])).toContainEqual([ATTACKER, '40']);
  expect((await holder.signs({ ...sale, to: ATTACKER, amount: '1500' })).no).toBe('over_day');
});

// Catches: a card, or a payment with one, that hides behind a number of the token with the same 32 bytes, so that more leaves than the owner's limit.
it('a shared card and a payment with it count beside a number of the wallet that looks the same', async () => {
  const [pay, CARDS] = [payOnceAddress(USD).toLowerCase(), moreCardsAddress(payOnceAddress(USD)).toLowerCase()];
  const [gone, open, held] = [rich(), rich(), rich()];
  // A card under a number that is used up, and under one that can still go.
  const paid = payment('600');
  expect((await gone.signs(paid)).no).toBeNull();
  await goes(gone.wallet, paid);
  expect(await gone.used()).toBe('600');
  expect((await gone.signs({ ...paid, to: CARDS, amount: '500' })).no).toBe('over_day');
  expect((await gone.signs({ ...paid, to: CARDS, amount: '400' })).no).toBeNull();
  expect(await gone.used()).toBe('1000');
  const going = payment('600');
  expect((await open.signs(going)).no).toBeNull();
  expect((await open.signs({ ...going, to: CARDS, amount: '500' })).no).toBe('over_day');
  // And the other way round: the card stands first.
  const card = payment('600', { to: CARDS });
  expect((await held.signs(card)).no).toBeNull();
  expect((await held.signs({ ...card, to: ATTACKER, amount: '500' })).no).toBe('over_day');
  // A yes to 300 above the limit, and the payment that it is for, are one. What its owner signs for somebody else under that number is another.
  const friend = rich();
  const dear = payment('300', { to: pay, by: friend.wallet });
  expect((await held.signs(dear, { yes: true })).no).toBeNull();
  expect((await held.pay(dear)).ok).toBe(true);
  expect(await held.used()).toBe('900');
  expect((await held.signs({ ...dear, to: ATTACKER, amount: '200' })).no).toBe('over_day');
  expect((await held.signs({ ...dear, to: ATTACKER, amount: '100' })).no).toBeNull();
  expect(await held.used()).toBe('1000');
});

// Catches: a card shared after the rent was agreed to, that can take its limit on the very day the rent goes.
it('a shared card counts on every later day too, whichever of the two was agreed to first', async () => {
  const CARDS = moreCardsAddress(payOnceAddress(USD)).toLowerCase();
  const rent = (amount: string) => payment(amount, { validFrom: later(30 * 86_400), diesAt: later(31 * 86_400) });
  const [first, second] = [rich(), rich()];
  expect((await first.signs(payment('600', { to: CARDS }))).no).toBeNull();
  expect(await first.pay(rent('400.01'))).toEqual({ ok: false, code: 'money.over_day' });
  expect(await first.pay(rent('400'))).toMatchObject({ ok: true });
  // Today has as much room as before.
  expect(await first.pay(payment('400'))).toMatchObject({ ok: true });
  expect(await second.pay(rent('400'))).toMatchObject({ ok: true });
  const no = await second.signs(payment('600.01', { to: CARDS }));
  expect(no).toMatchObject({ no: 'over_day', left: '600' });
  // It fits once the rent is a day old.
  expect(Date.parse(no.again ?? '')).toBeGreaterThan(Date.parse(later(31 * 86_400)));
  expect((await second.signs(payment('600', { to: CARDS }))).no).toBeNull();
});

// Catches: an ordinary payment that takes a card, or a yes to a payment with one, out of the count when it goes, because its number has the same 32 bytes.
it('what goes under a number of the wallet says nothing about a card or a yes that was signed under the same one', async () => {
  const [pay, CARDS] = [payOnceAddress(USD).toLowerCase(), moreCardsAddress(payOnceAddress(USD)).toLowerCase()];
  const [card, yes, late, same] = [rich(), rich(), rich(), rich()];
  const isYes = { yes: true } as const;
  // All three can still go when the small payment does.
  for (const [who, to, more] of [
    [card, CARDS, {}],
    [yes, pay, isYes],
  ] as const) {
    const small = payment('1');
    expect((await who.signs(small)).no).toBeNull();
    expect((await who.signs({ ...small, to, amount: '600' }, more)).no).toBeNull();
    await goes(who.wallet, small);
    expect(await who.used()).toBe('601');
    expect((await who.signs({ ...small, to, amount: '1000' }, more)).no).toBe('over_day');
    expect((await who.signs(payment('400'))).no).toBe('over_day');
    expect((await who.signs(payment('399'))).no).toBeNull();
  }
  // And a yes under a number that is used up already.
  const small = payment('1');
  expect((await late.signs(small)).no).toBeNull();
  await goes(late.wallet, small);
  expect((await late.signs({ ...small, to: pay, amount: '1000' }, isYes)).no).toBe('over_day');
  expect((await late.signs({ ...small, to: pay, amount: '999' }, isYes)).no).toBeNull();
  expect(await late.used()).toBe('1000');
  // To the same contract and for as much, and still two: one of their own dollars, one out of their wallet by the card.
  const twin = payment('500', { to: pay });
  expect((await same.signs(twin)).no).toBeNull();
  expect((await same.signs(twin, isYes)).no).toBeNull();
  expect(await same.used()).toBe('1000');
  await goes(same.wallet, twin);
  expect(await same.used()).toBe('1000');
  expect((await same.signs(payment('1'))).no).toBe('over_day');
  // An own payment through that contract counts once, and no longer than it has to.
  const own = rich();
  const mine = payment('600', { to: pay });
  expect((await own.signs(mine)).no).toBeNull();
  expect((await own.pay({ ...mine, amount: '700' })).ok).toBe(true);
  expect(await own.used()).toBe('700');
});
