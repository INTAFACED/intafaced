import { randomUUID } from 'node:crypto';
import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, createWalletClient, http, parseEther, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { NextWallets } from '../src/paid-into.js';
import { Teller } from '../src/tell.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** A seller is paid into a wallet of their own, and no link ever pays one that they have left. */
let w: World;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  await w.start();
});
afterEach(() => w.frozen.clear());
afterAll(() => w.stop());

const transport = () => http(w.chain.url);
/** Exactly what the service handed out, from that wallet, as a wallet app sends it. */
async function sends(account: PrivateKeyAccount, { to, data }: call.ToSend): Promise<void> {
  const coins = createTestClient({ mode: 'anvil', chain: baseSepolia, transport: transport() });
  await coins.setBalance({ address: account.address, value: parseEther('1') });
  const own = createWalletClient({ account, chain: baseSepolia, transport: transport() });
  await own.sendTransaction({ to: to as `0x${string}`, data: data as `0x${string}` });
}
const fresh = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());
const now = (): number => Math.floor(Date.now() / 1000);
/** What the app sends after that wallet has signed. `says`: something else than what is true, as an attacker would have it. */
async function asking(seller: Human, wallet: PrivateKeyAccount, says: { seller?: string; at?: number; signer?: PrivateKeyAccount } = {}) {
  const { network } = await w.ok(seller, call.MORNING_READ);
  const at = says.at ?? now();
  const typedData = call.paidIntoData({ wallet: wallet.address, seller: says.seller ?? seller.handle, at, network });
  const { signatures } = await w.signed(says.signer ?? wallet, [{ id: randomUUID(), typedData }]);
  return { body: { wallet: wallet.address, at, signature: signatures[0]?.signature } };
}
const into = async (seller: Human, wallet: PrivateKeyAccount) => w.ok(seller, call.PAID_INTO_SET, await asking(seller, wallet));
const ours = (seller: Human) => w.ok(seller, call.PAID_INTO_OURS, { body: { id: randomUUID() } });
const paidInto = async (seller: Human) => {
  const { paidInto: now } = await w.ok(seller, call.MORNING_READ);
  if (!now) throw new Error('nothing says where they are paid');
  return now;
};
const at = ({ address }: PrivateKeyAccount): string => address.toLowerCase();
/** What svc-notify would hear of it. `tell`: everything that is to be told now. */
const bus = new MemoryEventBus('svc-get-paid');
const heard = (seller: Human) =>
  bus.published.flatMap(({ payload }) => {
    const one = payload as PayloadOf<'moneyNotice'>;
    return one.userId === seller.id ? [one] : [];
  });
const tell = () => new Teller(w.app, () => Promise.resolve(bus)).tell();
/** The day of this one is over. Whether it counts is for the service to say. */
const dayOver = ({ id }: Human) =>
  w.app.sql`UPDATE paid_into_asks SET counts_at = now(), asked_at = asked_at - interval '1 day' WHERE user_id = ${id} AND ended_at IS NULL`;
/** They were told, and a day went by. */
async function counted(seller: Human, wallet: PrivateKeyAccount) {
  await tell();
  await dayOver(seller);
  return until('the new wallet to count', () => paidInto(seller), { good: (now) => now.wallet === at(wallet) && !now.next });
}
const agrees = async (seller: Human, by: PrivateKeyAccount, ask: call.PaidInto['next'], says: { ask?: string } = {}) => {
  const { network, paidInto: now } = await w.ok(seller, call.MORNING_READ);
  const typedData = call.agreeData({
    ask: says.ask ?? ask?.id ?? '',
    from: now?.wallet ?? '',
    wallet: ask?.wallet ?? '',
    seller: seller.handle,
    network,
  });
  const { signatures } = await w.signed(by, [{ id: randomUUID(), typedData }]);
  return { body: { id: ask?.id, signature: signatures[0]?.signature } };
};
const buysHere = (buyer: Stranger) => ({ body: { id: randomUUID(), wallet: buyer.wallet.address, name: '@late' } });
const pageOf = (code: string) => w.ok(null, call.PAGE_READ, { params: { code } });
const linkOf = async (seller: Human, id: string) => (await w.ok(seller, call.MORNING_READ)).offers.find((o) => o.id === id);
const came = async (seller: Human, code: string): Promise<call.Came> => {
  const [one] = (await w.ok(seller, call.SALE_READ, { params: { code } })).came;
  if (!one) throw new Error('nothing came');
  return one;
};

// Catches: money that goes to the wallet of the app although another was chosen, and a refund that only the app's wallet could send.
it('a seller is paid into their own wallet, which signs the link and the refund', async () => {
  const [seller, buyer, own] = [await w.person('carver'), await w.stranger(500), fresh()];
  expect((await w.ok(seller, call.MORNING_READ)).paidInto).toMatchObject({ own: false, seller: 'carver' });
  expect(await into(seller, own)).toEqual({ wallet: own.address.toLowerCase(), own: true, seller: 'carver' });
  const offer = await w.offer(seller, { title: 'A table', amount: '20' });
  const { network, leader } = await pageOf(offer.code);
  expect([offer.wallet, leader.wallet]).toEqual([own.address.toLowerCase(), own.address.toLowerCase()]);

  const words = { wallet: own.address, code: offer.code, title: offer.title, amount: offer.amount, network };
  const signs = async (wallet: PrivateKeyAccount) => {
    const { signatures } = await w.signed(wallet, [{ id: offer.id, typedData: call.offerData(words) }]);
    return { params: { id: offer.id }, body: { signature: signatures[0]?.signature } };
  };
  expect(await w.no(seller, call.OFFER_SIGN, await signs(seller.wallet))).toBe('400 get_paid.signature_wrong');
  expect(await w.ok(seller, call.OFFER_SIGN, await signs(own))).toMatchObject({ signed: true });

  const id = await w.buy(buyer, offer.code);
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  if (send === null) throw new Error('nothing to send');
  await sends(buyer.wallet, send);
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  await w.finish();
  await w.until('it to be final', buyer, id, (p) => p.payments[0]?.state === 'paid');
  expect([await w.balance({ wallet: own }), await w.balance(seller)]).toEqual([usd(20), 0n]);

  const { id: payment } = await came(seller, offer.code);
  const back = randomUUID();
  const { toSign } = await w.ok(seller, call.BACKS_CREATE, { params: { id: payment }, body: { id: back, amount: '5', left: '20' } });
  expect(toSign.map((t) => String(t.typedData.message['from']).toLowerCase())).toEqual([own.address.toLowerCase()]);
  expect(await w.no(seller, call.BACK_SIGN, { params: { id: back }, body: await w.signed(seller.wallet, toSign) })).toBe(
    '400 get_paid.signature_wrong',
  );
  await w.ok(seller, call.BACK_SIGN, { params: { id: back }, body: await w.signed(own, toSign) });
  await until('the refund', () => came(seller, offer.code), { good: (c) => c.back === '5' });
  expect([await w.balance({ wallet: own }), await w.balance(buyer)]).toEqual([usd(15), usd(485)]);
  // It only signed. Nothing was asked of it that another network under the same name could have taken.
  expect(await w.chain.read.getTransactionCount({ address: own.address })).toBe(0);

  // They have left that wallet twice since. The money of this sale lies there all the same.
  const third = fresh();
  await into(seller, third);
  await counted(seller, third);
  await ours(seller);
  await counted(seller, seller.wallet);
  const more = { params: { id: payment }, body: { id: randomUUID(), amount: '5', left: '15' } };
  const again = (await w.ok(seller, call.BACKS_CREATE, more)).toSign;
  expect(again.map((t) => String(t.typedData.message['from']).toLowerCase())).toEqual([own.address.toLowerCase()]);
});

// Catches: money that still goes to a wallet its seller has left, by a link that is open, or by a payment that was signed and lies there.
it('after a change the old links say so and take nothing, and changing back opens them again', async () => {
  const [seller, buyer, late, own] = [await w.person('potter'), await w.stranger(100), await w.stranger(100), fresh()];
  const old = await w.offer(seller, { title: 'A bowl', amount: '20' });
  const id = await w.buy(buyer, old.code);
  await into(seller, own);
  await counted(seller, own);

  expect(await pageOf(old.code)).toMatchObject({ shut: 'moved', leader: { wallet: seller.wallet.address.toLowerCase() } });
  expect(await linkOf(seller, old.id)).toMatchObject({ moved: true });
  const buys = { params: { code: old.code }, body: { id: randomUUID(), wallet: late.wallet.address, name: '@late' } };
  expect(await w.no(late, call.OPEN_BUYS_CREATE, buys)).toBe('409 get_paid.shut');
  expect(await w.no(buyer, call.OPEN_BUY_SEND, { params: { id } })).toBe('409 get_paid.over');
  const next = await w.offer(seller, { title: 'A bowl', amount: '20' });
  expect(await pageOf(next.code)).toMatchObject({ shut: null, leader: { wallet: own.address.toLowerCase() } });

  await ours(seller);
  expect(await counted(seller, seller.wallet)).toMatchObject({ own: false });
  expect((await linkOf(seller, old.id))?.moved).toBeUndefined();
  expect(await pageOf(next.code)).toMatchObject({ shut: 'moved' });
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  if (send === null) throw new Error('nothing to send');
  await sends(buyer.wallet, send);
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  expect([await w.balance(seller), await w.balance({ wallet: own })]).toEqual([usd(20), 0n]);
});

// Catches: a wallet that somebody else holds, or nobody, put in as the seller's.
it('only a wallet that signs for this seller, now, is taken, and a frozen account changes nothing', async () => {
  const [seller, other, own] = [await w.person('weaver'), await w.person('stranger'), fresh()];
  const no = async (wallet: PrivateKeyAccount, says?: Parameters<typeof asking>[2]) =>
    w.no(seller, call.PAID_INTO_SET, await asking(seller, wallet, says));
  expect(await no(own, { signer: fresh() })).toBe('400 get_paid.signature_wrong');
  expect(await no(own, { seller: 'stranger' })).toBe('400 get_paid.signature_wrong');
  expect(await no(own, { at: now() - 3_600 })).toBe('409 get_paid.over');
  expect(await no(other.wallet)).toBe('409 get_paid.wallet_theirs');
  w.frozen.add(seller.id);
  expect(await no(own)).toBe('409 get_paid.frozen');
  expect(await w.no(seller, call.PAID_INTO_OURS)).toBe('409 get_paid.frozen');
  w.frozen.clear();
  expect((await w.ok(seller, call.MORNING_READ)).paidInto).toMatchObject({ own: false });
  // The wallet of the app is theirs already, so choosing it is going back to it.
  expect(await into(seller, seller.wallet)).toMatchObject({ own: false });
});

// Catches: a cashier or a web shop that goes on taking money for the wallet of before.
it('a cashier’s sale goes to the new wallet, and the key of a web shop from before takes no order', async () => {
  const [seller, own] = [await w.person('grocer'), fresh()];
  const shop = { id: randomUUID(), name: 'Corner Shop', site: 'https://shop.example' };
  const { key } = await w.ok(seller, call.SHOPS_CREATE, { body: shop });
  await into(seller, own);
  await counted(seller, own);
  const sale = { owner: seller.id, id: randomUUID(), title: 'Flat white', amount: '4.50', shop: 'Corner Café' };
  const sold = call.counterSaleSchema.parse((await w.says('svc-bank', call.COUNTER_SELL, sale)).json);
  expect((await pageOf(sold.code)).leader.wallet).toBe(own.address.toLowerCase());

  if (call.SHOP_ORDER_CREATE.transport !== 'http') throw new Error('not an http call');
  const answer = await fetch(`${w.url}${call.SHOP_ORDER_CREATE.path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [call.SHOP_KEY_HEADER]: key ?? '' },
    body: JSON.stringify({ order: '1001', title: 'Order 1001', amount: '20', minutes: 60 }),
  });
  expect([answer.status, await answer.json()]).toMatchObject([412, { code: 'get_paid.no_wallet' }]);
});

// Catches: somebody else who is signed in as the seller and has the next sale by pressing twice, and a seller who hears of it when it is too late.
it('another wallet counts a day later: until then links pay the old one, and the seller hears of it at once', async () => {
  const [seller, buyer, own] = [await w.person('baker'), await w.stranger(100), fresh()];
  const old = await w.offer(seller, { title: 'Bread', amount: '5' });
  const body = await asking(seller, own);
  const now = await w.ok(seller, call.PAID_INTO_SET, body);
  expect(now).toMatchObject({ wallet: at(seller.wallet), own: false, next: { wallet: at(own), own: true } });
  const wait = Date.parse(now.next?.counts ?? '') - Date.parse(now.next?.askedAt ?? '');
  expect(wait).toBe(86_400_000);
  // The answer got lost and they press again, and somebody asks for the same wallet on the phone.
  expect(await w.ok(seller, call.PAID_INTO_SET, body)).toEqual(now);
  expect(await w.ok(seller, call.PAID_INTO_SET, await asking(seller, own, { at: Math.floor(Date.now() / 1000) - 5 }))).toEqual(now);
  await tell();
  await tell();
  expect(heard(seller)).toMatchObject([{ kind: 'paid_into_asked', holdsFrom: now.next?.counts, amount: null }]);

  // Both the link that is out there and one that is made meanwhile.
  const fresher = await w.offer(seller, { title: 'Rolls', amount: '5' });
  await w.rounds();
  for (const { code } of [old, fresher]) expect(await pageOf(code)).toMatchObject({ shut: null, leader: { wallet: at(seller.wallet) } });
  const id = await w.buy(buyer, old.code);
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  if (send === null) throw new Error('nothing to send');
  await sends(buyer.wallet, send);
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  expect([await w.balance(seller), await w.balance({ wallet: own })]).toEqual([usd(5), 0n]);

  await counted(seller, own);
  expect(await pageOf(fresher.code)).toMatchObject({ shut: 'moved' });
  await tell();
  expect(heard(seller).map(({ kind }) => kind)).toEqual(['paid_into_asked', 'paid_into_counts']);
  // The very same press once more, a day later. It asks for nothing new.
  await ours(seller);
  await w.ok(seller, call.PAID_INTO_STOP, { body: { id: (await paidInto(seller)).next?.id } });
  expect(await w.ok(seller, call.PAID_INTO_SET, body)).toEqual({ wallet: at(own), own: true, seller: 'baker' });
});

// Catches: a wallet that counts although nobody could have stopped it, because the message never got away.
it('counts only once its seller was told, and whoever is told late has the whole day', async () => {
  const [seller, own] = [await w.person('smith'), fresh()];
  await w.offer(seller);
  await into(seller, own);
  await expect(new Teller(w.app, () => Promise.reject(new Error('no events'))).tell()).rejects.toThrow('no events');
  await dayOver(seller);
  await w.rounds(5);
  expect(await paidInto(seller)).toMatchObject({ wallet: at(seller.wallet), next: { wallet: at(own) } });
  await tell();
  await w.rounds(5);
  const { next } = await paidInto(seller);
  expect(Date.parse(next?.counts ?? '') - Date.now()).toBeGreaterThan(23 * 3_600_000);
  expect(heard(seller)).toMatchObject([{ kind: 'paid_into_asked', holdsFrom: next?.counts }]);
});

// Catches: a late stop that takes away what its seller asked for after it, and one that somebody else presses.
it('one press stops it, also from a frozen account, and only the one it names', async () => {
  const [seller, other, own, second] = [await w.person('tailor'), await w.person('thief'), fresh(), fresh()];
  await w.offer(seller);
  const body = await asking(seller, own);
  const { next: first } = await w.ok(seller, call.PAID_INTO_SET, body);
  const stop = (who: Human, id = first?.id) => w.ok(who, call.PAID_INTO_STOP, { body: { id } });
  await tell();
  // What Home asks: the seller's own change, and nothing of it for anybody else.
  expect((await w.ok(seller, call.PAID_INTO_READ)).next).toMatchObject({ id: first?.id, wallet: at(own) });
  expect((await w.ok(other, call.PAID_INTO_READ)).next).toBeUndefined();
  expect(await w.no(null, call.PAID_INTO_READ)).toMatch(/^401 /);
  expect(await w.no(other, call.PAID_INTO_STOP, { body: { id: first?.id } })).toBe('404 get_paid.not_found');
  w.frozen.add(seller.id);
  expect((await stop(seller)).next).toBeUndefined();
  w.frozen.clear();
  // Again, because the answer got lost. And the change itself, whose answer came late as well.
  expect((await stop(seller)).next).toBeUndefined();
  expect((await w.ok(seller, call.PAID_INTO_SET, body)).next).toBeUndefined();
  const { next: newer } = await into(seller, second);
  expect((await stop(seller)).next).toEqual(newer);
});

// Catches: a stop that loses against the clock and says it won.
it('a stop in the last second: whoever is first has it, and what is said is what is true', async () => {
  const [seller, own] = [await w.person('cooper'), fresh()];
  await w.offer(seller);
  for (let i = 0; i < 12; i++) {
    const [was, wallet] = [(await paidInto(seller)).wallet, fresh()];
    const { next } = await into(seller, wallet);
    await tell();
    await dayOver(seller);
    const stop = () => w.ask(seller, call.PAID_INTO_STOP, { body: { id: next?.id } });
    const counts = () => new NextWallets(w.app).round();
    // Side by side, with the one or the other a little ahead.
    const [, { status }] =
      i % 2 === 0 ? await Promise.all([counts(), stop()]) : await counts().then(async () => [null, await stop()] as const);
    await w.rounds();
    const after = await paidInto(seller);
    expect([after.wallet, after.next]).toEqual([status === 200 ? was : at(wallet), undefined]);
    expect([200, 409]).toContain(status);
  }
  const { next } = await into(seller, own);
  await counted(seller, own);
  expect(await w.no(seller, call.PAID_INTO_STOP, { body: { id: next?.id } })).toBe('409 get_paid.over');
});

// Catches: a yes of the old wallet that somebody takes for another change, or that somebody else gives.
it('the old wallet can agree, and then it counts at once', async () => {
  const [seller, own, next] = [await w.person('joiner'), fresh(), fresh()];
  expect(await into(seller, own)).toEqual({ wallet: at(own), own: true, seller: 'joiner' });
  const offer = await w.offer(seller);
  // One wallet asked for in the same second is the same press. Each of these three has a second of its own, however long the steps between them take.
  const first = now();
  const asks = async (at: number) => w.ok(seller, call.PAID_INTO_SET, await asking(seller, next, { at }));
  const { next: stopped } = await asks(first);
  const early = await agrees(seller, own, stopped);
  await w.ok(seller, call.PAID_INTO_STOP, { body: { id: stopped?.id } });
  expect(await w.no(seller, call.PAID_INTO_AGREE, early)).toBe('409 get_paid.over');

  const { next: open } = await asks(first - 1);
  const no = async (one: ReturnType<typeof agrees>) => w.no(seller, call.PAID_INTO_AGREE, await one);
  // The yes to the one before, the new wallet's own, and somebody else's.
  expect(await w.no(seller, call.PAID_INTO_AGREE, { body: { ...early.body, id: open?.id } })).toBe('400 get_paid.signature_wrong');
  expect(await no(agrees(seller, next, open))).toBe('400 get_paid.signature_wrong');
  w.frozen.add(seller.id);
  expect(await no(agrees(seller, own, open))).toBe('409 get_paid.frozen');
  w.frozen.clear();
  // It was asked for before the freeze, so it is over, whoever agrees now.
  expect(await no(agrees(seller, own, open))).toBe('409 get_paid.over');
  const { next: last } = await asks(first - 2);
  const yes = await agrees(seller, own, last);
  const both = await Promise.all([w.ok(seller, call.PAID_INTO_AGREE, yes), w.ok(seller, call.PAID_INTO_AGREE, yes)]);
  for (const done of both) expect(done).toEqual({ wallet: at(next), own: true, seller: 'joiner' });
  expect(await pageOf(offer.code)).toMatchObject({ shut: 'moved' });
  await tell();
  expect(heard(seller).filter(({ kind }) => kind === 'paid_into_counts')).toHaveLength(2);
});

// Catches: a wallet asked for by whoever got in, which counts after the account was frozen because of them.
it('what was asked for before or in a freeze never counts, and nobody knowing is no yes', async () => {
  const [seller, own] = [await w.person('miller'), fresh()];
  await w.offer(seller);
  await into(seller, own);
  await tell();
  w.silent = true;
  await dayOver(seller);
  await w.rounds(5);
  w.silent = false;
  w.frozen.add(seller.id);
  await until('it to be over', () => paidInto(seller), { good: (is) => !is.next });
  expect(await paidInto(seller)).toMatchObject({ wallet: at(seller.wallet), own: false });
  w.frozen.clear();
  await w.rounds(3);
  expect(await paidInto(seller)).toEqual({ wallet: at(seller.wallet), own: false, seller: 'miller' });
});

// Catches: two browsers that each believe theirs is the one, and a first link that is made while the wallet changes under it.
it('of two wallets asked for at once one is left, and a first link pays the wallet that is true by then', async () => {
  const [seller, one, two] = [await w.person('dyer'), fresh(), fresh()];
  const [link] = await Promise.all([
    w.ask(seller, call.OFFERS_CREATE, { body: { id: randomUUID(), title: 'Red', amount: '5', kind: 'once' } }),
    into(seller, one),
  ]);
  const is = await paidInto(seller);
  if (link.status === 200 && !(await linkOf(seller, call.offerSchema.parse(link.json).id))?.moved)
    expect(call.offerSchema.parse(link.json).wallet).toBe(is.wallet);
  await w.offer(seller);
  const asked = await Promise.all([into(seller, fresh()), into(seller, two)]);
  const { next } = await paidInto(seller);
  expect(asked.map((a) => a.next?.id)).toContain(next?.id);
  const open = await w.app.sql`SELECT 1 FROM paid_into_asks WHERE user_id = ${seller.id} AND ended_at IS NULL`;
  expect(open).toHaveLength(1);
});

// Catches: a seller who has lost the old wallet and goes on being paid into it, and a payment that was signed and still goes there.
it('paused links take nothing until the seller says so, also what was signed a moment before', async () => {
  const [seller, buyer, late] = [await w.person('glazier'), await w.stranger(100), await w.stranger(100)];
  const offer = await w.offer(seller, { title: 'A window', amount: '20' });
  const id = await w.buy(buyer, offer.code);
  const open = randomUUID();
  const made = { params: { code: offer.code }, body: { ...buysHere(late).body, id: open } };
  const { toSign } = await w.ok(late, call.OPEN_BUYS_CREATE, made);
  const pause = (paused: boolean) => w.ok(seller, call.LINKS_PAUSE, { body: { paused } });
  // Whoever froze their account can still do it.
  w.frozen.add(seller.id);
  const { pausedAt } = await pause(true);
  expect(pausedAt).toBeDefined();
  expect((await pause(true)).pausedAt).toBe(pausedAt);
  w.frozen.clear();
  expect(await pageOf(offer.code)).toMatchObject({ shut: 'paused' });
  expect(await w.no(late, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, ...buysHere(late) })).toBe('409 get_paid.shut');
  expect(await w.no(late, call.OPEN_BUY_SIGN, { params: { id: open }, body: await w.signed(late.wallet, toSign) })).toBe(
    '409 get_paid.over',
  );
  expect(await w.no(buyer, call.OPEN_BUY_SEND, { params: { id } })).toBe('409 get_paid.over');
  await tell();
  expect(heard(seller).map(({ kind }) => kind)).toEqual(['links_paused']);

  expect((await pause(false)).pausedAt).toBeUndefined();
  expect(await pageOf(offer.code)).toMatchObject({ shut: null });
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  if (send === null) throw new Error('nothing to send');
  await sends(buyer.wallet, send);
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  expect(await w.balance(seller)).toBe(usd(20));
});
