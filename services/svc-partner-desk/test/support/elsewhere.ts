import { randomBytes } from 'node:crypto';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { PARTNER_DESK_PLACED_ELSEWHERE, type DeskView, type OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import { actionHash, l1TypedData, splitSignature, type MsgpackValue } from '@intafaced/venue-hyperliquid';
import { call, signTyped, type Person } from './client.js';
import type { World } from './world.js';

/** What the service is started with, so that svc-trade can speak to it. A new one for each run. */
export const SECRET = randomBytes(32).toString('hex');

/** Signed by the same function as svc-trade's own call, or by whoever else says that they are a service. */
export function asService<T>(
  world: World,
  path: string,
  body: unknown,
  { service = 'svc-trade', secret = SECRET }: { service?: 'svc-trade' | 'svc-pay'; secret?: string } = {},
): Promise<T> {
  const sign = serviceCallSigner({ service, audience: 'svc-partner-desk', legacySecret: secret, s2s: undefined });
  const url = new URL(path, world.serviceUrl);
  return call<T>(
    world.serviceUrl,
    'POST',
    path,
    body,
    sign(JSON.stringify(body), { method: 'POST', url, contentType: 'application/json' }),
  );
}

export const tell = (world: World, orders: OrdersPlacedElsewhere) =>
  asService<{ recorded: number; known: number }>(world, PARTNER_DESK_PLACED_ELSEWHERE.path, orders);

let cloids = 0;
/** Straight to the exchange, with the split in it: what INTAFACED's own desk does. Several orders share one signature and one number. */
export async function sendElsewhere(
  world: World,
  { member, desk, leader }: { member: Person; desk: DeskView; leader: Person },
  { fee = 50, count = 1 } = {},
): Promise<OrdersPlacedElsewhere> {
  const nonce = await world.venueTime();
  const made = Array.from({ length: count }, () => `0x${(cloids += 1).toString(16).padStart(32, '0')}`);
  const told: OrdersPlacedElsewhere['orders'] = [];
  for (const [n, cloid] of made.entries()) {
    const action: Record<string, MsgpackValue> = {
      type: 'order',
      orders: [{ a: 1, b: true, p: '50000', s: '0.02', r: false, t: { limit: { tif: 'Ioc' } }, c: cloid }],
      grouping: 'na',
      builder: { b: world.builder, f: fee, s: [{ b: leader.address, s: 50_000 }] },
    };
    const typed = l1TypedData(actionHash(action, null, BigInt(nonce + n), null));
    const answer = await call<{ response: { data: { statuses: { filled?: { oid: number } }[] } } }>(world.venueUrl, 'POST', '/exchange', {
      action,
      nonce: nonce + n,
      signature: splitSignature(await signTyped(member.wallet, typed)),
    });
    const oid = answer.response.data.statuses[0]?.filled?.oid;
    if (oid === undefined) throw new Error(`sent elsewhere: ${JSON.stringify(answer)}`);
    told.push({
      cloid,
      venueOrderId: String(oid),
      coin: 'BTC',
      side: 'buy',
      size: '0.02',
      limitPrice: '50000',
      tif: 'Ioc',
      reduceOnly: false,
      outcome: 'accepted',
    });
  }
  return {
    network: 'hyperliquid-testnet',
    member: member.address,
    account: member.address,
    deskId: desk.id,
    termsVersion: 1,
    feeTenthsBp: fee,
    nonce: String(nonce),
    preparedAt: new Date(nonce).toISOString(),
    expiresAt: new Date(nonce + 60_000).toISOString(),
    orders: told,
  };
}
