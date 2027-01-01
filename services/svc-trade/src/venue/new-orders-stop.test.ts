import Fastify from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { formatAmount, parseAmount as a } from '@intafaced/ledger-client/money';
import { EXITS_ONLY_HEADER, exitsOnly, registerNewOrdersStop, SqlNewOrdersStop, type NewOrdersStop } from './new-orders-stop.js';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';

let kit: TestVenueDoor;
let stands = false;
const newOrders: NewOrdersStop = { stands: async () => stands };
beforeAll(async () => {
  kit = await TestVenueDoor.start();
});
afterAll(() => kit.stop());

const stopped = { code: 'trade.new_orders_stopped' };
const sent = async (door: ReturnType<TestVenueDoor['door']>, intent: Parameters<TestVenueDoor['prepare']>[1]) => {
  const ready = await kit.prepare(door, intent);
  return door.submit(kit.principal, ready.actionKey, await kit.sign(ready.prepared));
};
const held = async () => (await kit.sim.positions(kit.account)).value.map((p) => `${p.side} ${formatAmount(p.size)}`);
const market = { type: 'market', timeInForce: 'IOC' } as const;

it('stops a new order, also one that was ready before, and lets a close, a cancel and the sale of a coin through', async () => {
  const door = kit.door({ newOrders });
  await sent(door, ethPerp('stop:open', { ...market, price: a('3100') }));
  await sent(door, ethPerp('stop:rests', { price: a('2900') }));
  expect(await held()).toEqual(['long 0.1']);
  const ready = await kit.prepare(door, ethPerp('stop:ready', { price: a('2900') }));

  stands = true;
  const sends = kit.sends;
  await expect(kit.prepare(door, ethPerp('stop:new'))).rejects.toMatchObject(stopped);
  await expect(kit.prepare(door, ethPerp('stop:sell-opens', { side: 'sell', price: a('3100') }))).rejects.toMatchObject(stopped);
  await expect(
    kit.prepare(door, ethPerp('stop:coin-buy', { symbol: 'BTC-USDC', amount: a('0.01'), price: a('30000') })),
  ).rejects.toMatchObject(stopped);
  await expect(door.submit(kit.principal, ready.actionKey, await kit.sign(ready.prepared))).rejects.toMatchObject(stopped);
  expect(kit.sends).toBe(sends);

  await kit.prepare(door, ethPerp('stop:coin-sell', { symbol: 'BTC-USDC', side: 'sell', amount: a('0.01'), price: a('90000') }));
  const taken = await sent(door, { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'stop:rests' });
  expect(taken.outcome).toMatchObject({ accepted: true });
  await sent(door, ethPerp('stop:close', { ...market, side: 'sell', price: a('2900'), reduceOnly: true }));
  const resting = async () => (await kit.sim.openOrders(kit.account)).value.length;
  // As the real exchange, the simulator lists an order that was taken back for a few looks more.
  for (let look = 0; look < 5 && (await resting()) > 0; look += 1);
  expect([await held(), await resting()]).toEqual([[], 0]);
  stands = false;
  await sent(door, ethPerp('stop:again', { price: a('2900') }));
});

it('opens nothing when nobody can say whether it is stopped', async () => {
  const door = kit.door({ newOrders: { stands: () => Promise.reject(new Error('TEST: no database')) } });
  await expect(kit.prepare(door, ethPerp('stop:unknown'))).rejects.toThrow('no database');
});

it('hears the public door for one request, body and all, and for nobody else', async () => {
  const app = Fastify();
  const none = Object.assign(async () => [{ stands: false }], {});
  const stop = new SqlNewOrdersStop(none as never);
  registerNewOrdersStop(app, { stop, secret: 'TEST-secret-of-at-least-thirty-two-letters', s2s: undefined });
  app.post('/asks', async () => ({ stands: await stop.stands() }));
  const ask = async (headers: Record<string, string>) =>
    (await app.inject({ method: 'POST', url: '/asks', headers, payload: { some: 'body' } })).json();
  expect([await ask({ [EXITS_ONLY_HEADER]: '1' }), await ask({}), await exitsOnly(() => stop.stands())]).toEqual([
    { stands: true },
    { stands: false },
    true,
  ]);
  expect((await app.inject({ method: 'POST', url: '/internal/new-orders', payload: { stopped: false, reason: 'x' } })).statusCode).toBe(
    401,
  );
  await app.close();
});
