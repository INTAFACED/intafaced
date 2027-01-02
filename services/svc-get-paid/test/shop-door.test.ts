import { createHash, createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { freePort } from '@intafaced/feature-test-kit';
import * as call from '@intafaced/get-paid-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { z } from 'zod';
import { until, usd, World, type Human } from './support/world.js';

interface Heard {
  readonly signature: string;
  readonly body: string;
}
/** A web shop's own computer: it hears our messages, and can be told not to. */
class Shop {
  readonly heard: Heard[] = [];
  deaf = false;
  private constructor(
    readonly server: Server,
    readonly site: string,
  ) {}
  static async open(): Promise<Shop> {
    const port = await freePort();
    const shop: Shop = new Shop(createServer(), `http://127.0.0.1:${port}`);
    shop.server.on('request', (req, res) => {
      let body = '';
      req.on('data', (some) => (body += String(some)));
      req.on('end', () => {
        shop.heard.push({ signature: String(req.headers[call.HOOK_SIGNATURE_HEADER]), body });
        res.writeHead(shop.deaf ? 500 : 204).end();
      });
    });
    await new Promise<void>((ready) => shop.server.listen(port, '127.0.0.1', ready));
    return shop;
  }
  get messages(): call.ShopMessage[] {
    return this.heard.map(({ body }) => call.shopMessageSchema.parse(JSON.parse(body)));
  }
}

let w: World;
let shop: Shop;
beforeAll(async () => {
  [w, shop] = await Promise.all([World.create({ town: false }), Shop.open()]);
  w.env.GET_PAID_HOOK_ORIGINS = `https://shop.example, ${shop.site}`;
  await w.start();
});
afterAll(async () => {
  shop.server.close();
  await w.stop();
});

const raw = async (key: string | null, record: ProcedureRecord, { order = '', body }: { order?: string; body?: unknown } = {}) => {
  if (record.transport !== 'http') throw new Error('not an http call');
  const answer = await fetch(`${w.url}${record.path.replace(':order', order)}`, {
    method: record.method,
    headers: { 'content-type': 'application/json', ...(key === null ? {} : { [call.SHOP_KEY_HEADER]: key }) },
    ...(record.method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  return { status: answer.status, json: (await answer.json()) as unknown };
};
type Record_<T> = ProcedureRecord & { readonly output: z.ZodType<T> };
const ok = async <T>(key: string, record: Record_<T>, more: Parameters<typeof raw>[2] = {}): Promise<T> => {
  const { status, json } = await raw(key, record, more);
  if (status !== 200) throw new Error(`${record.name} answered ${status}: ${JSON.stringify(json)}`);
  return record.output.parse(json);
};
const no = async (...asked: Parameters<typeof raw>): Promise<string> => {
  const { status, json } = await raw(...asked);
  return `${status} ${(json as { code?: string }).code ?? ''}`;
};
const connect = async (seller: Human, more: Record<string, unknown> = {}) => {
  const body = { id: randomUUID(), name: 'Corner Shop', site: shop.site, hook: `${shop.site}/hear`, ...more };
  const { shop: made, key } = await w.ok(seller, call.SHOPS_CREATE, { body });
  if (key === null) throw new Error('no key');
  return { made, key, body };
};
const order = (ref: string, more: Record<string, unknown> = {}) => ({
  body: { order: ref, title: `Order ${ref}`, amount: '49.90', minutes: 60, ...more },
});
const told = (ref: string) => shop.messages.filter((m) => m.order.order === ref);

// Catches: an order that is paid twice, called paid while the network could still take it back, or whose shop never hears of it.
it('an order is made once, paid once, and its shop hears “received” first and “paid” only when it is there for good', async () => {
  const [seller, buyer] = await Promise.all([w.person('corner'), w.stranger(100)]);
  const { key, made } = await connect(seller);
  const back = `${shop.site}/thanks?order=1042`;
  const [a, b] = await Promise.all([1, 2].map(() => ok(key, call.SHOP_ORDER_CREATE, order('1042', { back }))));
  expect(a).toMatchObject({ order: '1042', amount: '49.9', state: 'open', received: '0', payment: null, to: made.wallet });
  expect([b?.code, b?.version]).toEqual([a?.code, a?.version]);
  expect(Date.parse(a?.dueAt ?? '') - Date.now()).toBeGreaterThan(59 * 60_000);
  expect(await no(key, call.SHOP_ORDER_CREATE, order('1042', { amount: '4.99', back }))).toBe('409 get_paid.id_used');

  const code = a?.code ?? '';
  const page = await w.ok(null, call.PAGE_READ, { params: { code } });
  expect([page.shop, page.amount, page.backTo]).toEqual(['Corner Shop', '49.9', { shop: 'Corner Shop', url: back }]);

  await w.buy(buyer, code);
  const received = await until('it to arrive', () => ok(key, call.SHOP_ORDER_READ, { order: '1042' }), {
    good: (o) => o.state === 'received',
  });
  expect([received.received, received.paidAt !== null]).toEqual(['49.9', true]);
  await until('the shop to hear of it', () => told('1042').map((m) => m.type), { good: (t) => t.includes('order.received') });
  expect(told('1042').map((m) => m.type)).not.toContain('order.paid');
  await w.finish();
  await until('the shop to hear that it is paid', () => told('1042').map((m) => m.type), { good: (t) => t.at(-1) === 'order.paid' });
  const last = told('1042').at(-1);
  expect(last?.order).toMatchObject({ state: 'paid', received: '49.9', givenBack: '0', amount: '49.9' });
  expect(last?.order.version).toBeGreaterThan(received.version);
  expect(await w.chain.transfers(buyer.wallet.address, seller.wallet.address)).toEqual([usd(49.9)]);
  expect(await no(key, call.SHOP_ORDER_END, { order: '1042' })).toBe('409 get_paid.over');

  // What goes back is signed by the seller alone, and the order says so afterwards.
  const payment = last?.order.payment ?? '';
  const id = randomUUID();
  const { toSign } = await w.ok(seller, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount: '9.9', left: '49.9' } });
  await w.ok(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(seller.wallet, toSign) });
  await until('the shop to hear what went back', () => told('1042').at(-1)?.type, { good: (t) => t === 'order.given_back' });
  expect(told('1042').at(-1)?.order).toMatchObject({ state: 'paid', givenBack: '9.9', payment });
  // Her till doesn't offer it again as a thing she sells.
  expect((await w.ok(seller, call.MORNING_READ)).came).toMatchObject([{ for: 'Order 1042', web: true }]);
  const { orders } = await w.ok(seller, call.SHOP_ORDERS_READ);
  expect(orders).toMatchObject([{ order: '1042', givenBack: '9.9', shop: { id: made.id, name: 'Corner Shop' } }]);
});

// Catches: a signature that a shop can't check, or one that says nothing about when or what.
it('each message is signed for its very words and its own moment, and a shop that didn’t hear it is told the same again', async () => {
  const [seller, buyer] = await Promise.all([w.person('kiosk'), w.stranger(10)]);
  const { key } = await connect(seller);
  const { code } = await ok(key, call.SHOP_ORDER_CREATE, order('77', { amount: '5' }));
  shop.deaf = true;
  await w.buy(buyer, code);
  await until('the first try', () => told('77').length, { good: (n) => n > 0 });
  const [first] = told('77');
  shop.deaf = false;
  await w.app.sql`UPDATE shop_messages SET next_at = now() WHERE heard_at IS NULL`;
  await until('the second try', () => told('77').length, { good: (n) => n > 1 });
  expect(told('77')[1]).toEqual(first);

  const hookKey = createHash('sha256').update(`get-paid:hook:${key}`).digest('hex');
  for (const { signature, body } of shop.heard.filter((h) => h.body.includes('"77"'))) {
    const [, t = '', v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signature) ?? [];
    expect(Math.abs(Date.now() / 1000 - Number(t))).toBeLessThan(120);
    expect(createHmac('sha256', hookKey).update(`${t}.${body}`).digest('hex')).toBe(v1);
  }
  await until('it to be heard', () => w.app.sql`SELECT 1 FROM shop_messages WHERE heard_at IS NULL`, { good: (open) => open.length === 0 });
});

// Catches: a shop that reads, ends or makes something of another one, or a key that still works after its seller ended it.
it('a key opens the orders of its own shop and nothing else, and nothing at all once it is ended', async () => {
  const [seller, other] = await Promise.all([w.person('one'), w.person('two')]);
  const [mine, theirs] = await Promise.all([connect(seller), connect(other)]);
  const made = await ok(mine.key, call.SHOP_ORDER_CREATE, order('A-1'));
  expect(await no(theirs.key, call.SHOP_ORDER_READ, { order: 'A-1' })).toBe('404 get_paid.not_found');
  expect(await no(theirs.key, call.SHOP_ORDER_END, { order: 'A-1' })).toBe('404 get_paid.not_found');
  expect(await no(null, call.SHOP_ORDER_READ, { order: 'A-1' })).toBe('401 get_paid.shop_key_wrong');
  // The same number in another shop is another order.
  const same = await ok(theirs.key, call.SHOP_ORDER_CREATE, order('A-1'));
  expect([same.code === made.code, same.to]).toEqual([false, other.wallet.address.toLowerCase()]);
  expect((await w.ok(other, call.SHOP_ORDERS_READ)).orders).toHaveLength(1);
  expect(await w.no(other, call.SHOP_END, { params: { id: mine.made.id } })).toBe('404 get_paid.not_found');
  expect(JSON.stringify(await w.ok(seller, call.SHOPS_READ))).not.toContain(mine.key);
  expect((await w.app.sql`SELECT 1 FROM shops WHERE key_hash = ${mine.key} OR hook_key = ${mine.key}`).length).toBe(0);
  // Said once. Whoever lost the answer makes another.
  expect((await w.ok(seller, call.SHOPS_CREATE, { body: mine.body })).key).toBeNull();
  await w.ok(seller, call.SHOP_END, { params: { id: mine.made.id } });
  expect(await no(mine.key, call.SHOP_ORDER_READ, { order: 'A-1' })).toBe('401 get_paid.shop_key_wrong');
});

// Catches: an order that can still be paid after the shop has ended it, or one that is ended under the hand of whoever is paying.
it('nobody pays an order that its shop has ended, and none is ended while somebody pays it', async () => {
  const [seller, late, busy] = await Promise.all([w.person('closing'), w.stranger(100), w.stranger(100)]);
  const { key } = await connect(seller);
  const { code } = await ok(key, call.SHOP_ORDER_CREATE, order('B-1'));
  const id = randomUUID();
  const { toSign } = await w.ok(late, call.OPEN_BUYS_CREATE, { params: { code }, body: { id, wallet: late.wallet.address, name: '@sam' } });
  expect((await ok(key, call.SHOP_ORDER_END, { order: 'B-1' })).state).toBe('over');
  expect(await w.no(late, call.OPEN_BUY_SIGN, { params: { id }, body: await w.signed(late.wallet, toSign) })).toBe('409 get_paid.over');
  expect(await w.balance(late)).toBe(usd(100));

  const second = await ok(key, call.SHOP_ORDER_CREATE, order('B-2'));
  await w.buy(busy, second.code);
  expect(await no(key, call.SHOP_ORDER_END, { order: 'B-2' })).toBe('409 get_paid.over');
});

// Catches: a server of ours that calls whatever a stranger names, or a buyer who is sent on to somewhere that isn't the shop.
it('messages go only where our settings say, and whoever has paid goes back to the shop alone', async () => {
  const seller = await w.person('far');
  const tries = (more: Record<string, unknown>) =>
    w.no(seller, call.SHOPS_CREATE, { body: { id: randomUUID(), name: 'Far', site: 'https://shop.example', ...more } });
  expect(await tries({ hook: w.env.GET_PAID_RPC_URL })).toBe('400 get_paid.hook_refused');
  expect(await tries({ hook: 'https://shop.example.evil.example/hear' })).toBe('400 get_paid.hook_refused');
  expect(await tries({ site: 'http://shop.example' })).toBe('400 get_paid.site_wrong');
  expect(await tries({ site: 'https://shop.example/store' })).toBe('400 get_paid.site_wrong');
  const { key } = await connect(seller, { site: 'https://shop.example', hook: 'https://shop.example/hear' });
  expect(await no(key, call.SHOP_ORDER_CREATE, order('1', { back: 'https://evil.example/' }))).toBe('400 get_paid.site_wrong');
});

// Catches: a web shop that fills up the seller's till.
it('orders that wait to be paid keep nobody from selling at the till', async () => {
  const seller = await w.person('busy_shop');
  const { key } = await connect(seller, { hook: undefined });
  for (let i = 0; i < 101; i++) await ok(key, call.SHOP_ORDER_CREATE, order(`C-${i}`));
  expect((await w.offer(seller, { kind: 'sale', title: 'Tea', amount: '2' })).kind).toBe('sale');
});
