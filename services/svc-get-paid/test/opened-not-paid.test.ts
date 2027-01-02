import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, createWalletClient, http, parseEther, type PrivateKeyAccount } from 'viem';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { usd, World, type Human, type Stranger } from './support/world.js';

/** Anybody can open a link and never pay. However often that happens, whoever really pays is seen, and can. */
let w: World;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  await w.start();
});
afterAll(() => w.stop());

const transport = () => http(w.chain.url);
async function sends(account: PrivateKeyAccount, { to, data }: call.ToSend): Promise<void> {
  const coins = createTestClient({ mode: 'anvil', chain: baseSepolia, transport: transport() });
  await coins.setBalance({ address: account.address, value: parseEther('1') });
  const own = createWalletClient({ account, chain: baseSepolia, transport: transport() });
  await own.sendTransaction({ to: to as `0x${string}`, data: data as `0x${string}` });
}
/** Signed by this buyer and sent from their wallet. */
async function pays(buyer: Stranger, code: string): Promise<string> {
  const id = await w.buy(buyer, code);
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  if (send === null) throw new Error('nothing to send');
  await sends(buyer.wallet, send);
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  return id;
}
let floods = 0;
/** So many browsers have opened this link a moment later and signed nothing. The same rows as `buy` writes. */
async function opened(code: string, many: number): Promise<void> {
  const { sql, head } = w.app;
  const batch = `flood-${++floods}-`;
  const until = (head?.time ?? 0n) + 3_600n;
  await sql`
    WITH o AS (SELECT * FROM offers WHERE code = ${code}), m AS (
      INSERT INTO members (id, given, offer_id, buyer, wallet, name, door, request_hash, created_at)
      SELECT gen_random_uuid(), gen_random_uuid(), o.id, ${batch} || i, '0x' || lpad(to_hex(${floods * 1_000_000} + i), 40, '0'), '@flood', ${batch} || i, '', now() + interval '1 second'
      FROM o, generate_series(1, ${many}::int) i RETURNING *)
    INSERT INTO payments (id, kind, member_id, offer_id, owner, n, from_wallet, to_wallet, units, valid_after, valid_before, waits, own_send, nonce, request_hash)
    SELECT gen_random_uuid(), 'pay', m.id, o.id, o.owner, 1, m.wallet, o.to_wallet, o.units, 0, ${until}, false, true, '0x' || md5(m.door) || md5(m.id::text), '' FROM m, o`;
}
const counterOf = async (owner: Human, id: string) => {
  const { json } = await w.says('svc-bank', call.COUNTER_READ, { owner: owner.id, ids: [id] });
  return call.COUNTER_READ.output.parse(json).sales[0];
};

// Catches: a seller who can't find what was paid, or reads no total, because others opened the same link and left.
it('thousands who open a link and leave hide no payment, no sale and no total', async () => {
  const [seller, buyer, second] = [await w.person('florist'), await w.stranger(100), await w.stranger(100)];
  const link = await w.offer(seller, { title: 'Roses', amount: '20' });
  const till = { owner: seller.id, id: randomUUID(), title: 'Tulips', amount: '4.50', shop: 'Corner' };
  const sale = call.counterSaleSchema.parse((await w.says('svc-bank', call.COUNTER_SELL, till)).json);
  // Opened before it was paid, and by then somebody else has.
  const late = randomUUID();
  const asks = { params: { code: sale.code }, body: { id: late, wallet: second.wallet.address, name: '@late' } };
  const { toSign } = await w.ok(second, call.OPEN_BUYS_CREATE, asks);
  await pays(buyer, link.code);
  await pays(buyer, sale.code);
  await opened(link.code, 5_100);
  await opened(sale.code, 5_100);

  const morning = await w.ok(seller, call.MORNING_READ);
  expect([morning.arrived, morning.came.length, morning.ahead !== null]).toEqual(['24.5', 2, true]);
  expect(morning.offers.find((o) => o.id === link.id)).toMatchObject({ got: '20', members: 1 });
  expect((await w.ok(seller, call.SALE_READ, { params: { code: link.code } })).came).toHaveLength(1);
  expect(await counterOf(seller, till.id)).toMatchObject({ payment: expect.any(String) });
  expect(await w.no(second, call.OPEN_BUY_SIGN, { params: { id: late }, body: await w.signed(second.wallet, toSign) })).toBe(
    '409 get_paid.over',
  );
  expect(await w.balance(seller)).toBe(usd(24.5));
});

// Catches: a payment that is looked for only after everything that somebody has opened and left.
it('a payment that somebody has signed has its turn before those that were only opened', async () => {
  const [seller, buyer] = [await w.person('gardener'), await w.stranger(100)];
  const link = await w.offer(seller, { amount: '20' });
  await opened(link.code, 3_000);
  const id = await w.buy(buyer, link.code);
  await w.rounds(2);
  const [turns] = await w.app.sql<{ signed: number; opened: number }[]>`
    SELECT (count(*) FILTER (WHERE signature IS NOT NULL AND looked_at IS NOT NULL))::int AS signed,
      (count(*) FILTER (WHERE signature IS NULL AND looked_at IS NULL))::int AS opened FROM payments p JOIN offers o ON o.id = p.offer_id WHERE o.code = ${link.code}`;
  expect(turns?.signed).toBe(1);
  // The others have theirs too, some in each round.
  expect(turns?.opened).toBeGreaterThan(0);
  expect(turns?.opened).toBeLessThan(3_000);
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  expect(send).not.toBeNull();
});

// Catches: one wallet that keeps an invoice from being paid for as long as it likes, for nothing.
it('a wallet that approves the same invoice again and again and never sends it gets no fourth turn that day, and another one can pay', async () => {
  const [seller, idle, buyer] = [await w.person('printer'), await w.stranger(100), await w.stranger(100)];
  const bill = await w.offer(seller, {
    kind: 'invoice',
    title: 'Cards',
    amount: '20',
    to: 'Studio',
    lines: [{ words: 'Cards', count: 1, each: '20' }],
    dueAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  });
  for (let i = 0; i < 3; i++) {
    await w.buy(idle, bill.code);
    expect(await w.ok(null, call.PAGE_READ, { params: { code: bill.code } })).toMatchObject({ shut: 'busy' });
    await w.wait(700n);
    await w.finish();
  }
  const id = randomUUID();
  const { toSign } = await w.ok(idle, call.OPEN_BUYS_CREATE, {
    params: { code: bill.code },
    body: { id, wallet: idle.wallet.address, name: '@idle' },
  });
  expect(await w.no(idle, call.OPEN_BUY_SIGN, { params: { id }, body: await w.signed(idle.wallet, toSign) })).toBe('409 get_paid.over');
  await pays(buyer, bill.code);
  expect(await w.balance(seller)).toBe(usd(20));
});

// Catches: "$20 was sent" said to somebody whose wallet never sent it, until the last block is there for good.
it('what its own wallet didn’t send in time is never said to be sent, also where that wallet was asked and said no', async () => {
  const [seller, closed, refused] = [await w.person('florist'), await w.stranger(100), await w.stranger(100)];
  const link = await w.offer(seller, { amount: '20' });
  const ids = [await w.buy(closed, link.code), await w.buy(refused, link.code)] as const;
  expect((await w.ok(refused, call.OPEN_BUY_SEND, { params: { id: ids[1] } })).send).not.toBeNull();
  await w.wait(700n);
  for (const [who, id] of [
    [closed, ids[0]],
    [refused, ids[1]],
  ] as const) {
    const now = await w.ok(who, call.OPEN_BUY_READ, { params: { id } });
    expect(now).toMatchObject({ state: 'over', payments: [{ state: 'stopping', why: null, final: false }] });
  }
  expect(await w.balance(seller)).toBe(0n);
});

// Catches: a web shop that takes no order for days because somebody filled a thousand baskets, and an order that is over while its guest pays.
it('a web shop with a thousand unpaid orders still takes the next one: the oldest that nobody is paying makes room', async () => {
  const [seller, guest] = [await w.person('bookshop'), await w.stranger(100)];
  const { shop, key } = await w.ok(seller, call.SHOPS_CREATE, {
    body: { id: randomUUID(), name: 'Books', site: 'https://shop.example' },
  });
  const order = async (ref: string): Promise<{ status: number; order: call.ShopOrder | null }> => {
    if (call.SHOP_ORDER_CREATE.transport !== 'http') throw new Error('not an http call');
    const answer = await fetch(`${w.url}${call.SHOP_ORDER_CREATE.path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [call.SHOP_KEY_HEADER]: key ?? '' },
      body: JSON.stringify({ order: ref, title: `Order ${ref}`, amount: '20', minutes: 4_000 }),
    });
    const json: unknown = await answer.json();
    return { status: answer.status, order: answer.status === 200 ? call.shopOrderSchema.parse(json) : null };
  };
  const paying = await order('first');
  const id = await w.buy(guest, paying.order?.code ?? '');
  const { sql } = w.app;
  // The same rows as `createOrder` writes.
  await sql`
    WITH k AS (SELECT * FROM shops WHERE given = ${shop.id}), o AS (
      INSERT INTO offers (id, given, owner, code, kind, title, units, to_wallet, due_at, shop, request_hash)
      SELECT gen_random_uuid(), gen_random_uuid(), k.owner, 'basket' || lpad(i::text, 10, '0'), 'sale', 'Basket', 20000000, k.to_wallet, now() + interval '2 days', k.name, ''
      FROM k, generate_series(1, 999) i RETURNING *)
    INSERT INTO shop_orders (offer_id, shop_id, ref, request_hash) SELECT o.id, k.id, o.code, '' FROM o, k`;
  // All of them are a few minutes old, so somebody may still be at each.
  expect((await order('too-soon')).status).toBe(429);
  await sql`UPDATE offers SET created_at = created_at - interval '20 minutes' WHERE owner = ${seller.id}`;
  const next = await Promise.all([order('next'), order('one-more')]);
  expect(next.map(({ status, order: made }) => [status, made?.state])).toEqual([
    [200, 'open'],
    [200, 'open'],
  ]);
  const [{ n } = { n: 0 }] = await sql<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM offers WHERE owner = ${seller.id} AND code LIKE 'basket%' AND state = 'ended'`;
  expect(n).toBe(2);
  // The oldest of all is being paid, so it stays and is paid.
  const { send } = await w.ok(guest, call.OPEN_BUY_SEND, { params: { id } });
  if (send === null) throw new Error('nothing to send');
  await sends(guest.wallet, send);
  await w.until('it to arrive', guest, id, (p) => p.payments[0]?.state === 'arrived');
});
