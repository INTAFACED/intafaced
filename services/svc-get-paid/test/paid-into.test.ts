import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, createWalletClient, http, parseEther, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { until, usd, World, type Human } from './support/world.js';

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
const pageOf = (code: string) => w.ok(null, call.PAGE_READ, { params: { code } });
const linkOf = async (seller: Human, id: string) => (await w.ok(seller, call.MORNING_READ)).offers.find((o) => o.id === id);
const came = async (seller: Human, code: string): Promise<call.Came> => {
  const [one] = (await w.ok(seller, call.SALE_READ, { params: { code } })).came;
  if (!one) throw new Error('nothing came');
  return one;
};

// Catches: money that goes to the wallet of the app although another was chosen, and a refund that only the app's wallet could send.
it('a seller is paid into their own wallet, which signs the link and sends the refund', async () => {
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
  const { send: sent } = await w.ok(seller, call.BACK_SEND, { params: { id: back } });
  if (sent === null) throw new Error('no refund to send');
  await sends(own, sent);
  await until('the refund', () => came(seller, offer.code), { good: (c) => c.back === '5' });
  expect([await w.balance({ wallet: own }), await w.balance(buyer)]).toEqual([usd(15), usd(485)]);

  // They have left that wallet twice since. The money of this sale lies there all the same.
  await into(seller, fresh());
  await w.ok(seller, call.PAID_INTO_OURS);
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

  expect(await pageOf(old.code)).toMatchObject({ shut: 'moved', leader: { wallet: seller.wallet.address.toLowerCase() } });
  expect(await linkOf(seller, old.id)).toMatchObject({ moved: true });
  const buys = { params: { code: old.code }, body: { id: randomUUID(), wallet: late.wallet.address, name: '@late' } };
  expect(await w.no(late, call.OPEN_BUYS_CREATE, buys)).toBe('409 get_paid.shut');
  expect(await w.no(buyer, call.OPEN_BUY_SEND, { params: { id } })).toBe('409 get_paid.over');
  const next = await w.offer(seller, { title: 'A bowl', amount: '20' });
  expect(await pageOf(next.code)).toMatchObject({ shut: null, leader: { wallet: own.address.toLowerCase() } });

  expect(await w.ok(seller, call.PAID_INTO_OURS)).toMatchObject({ own: false, wallet: seller.wallet.address.toLowerCase() });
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
