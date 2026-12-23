import { describe, expect, it } from 'vitest';
import { PrivateOrderHub, type PrivateFillUpdate, type PrivateOrderUpdate } from './hub.js';

function sink() {
  const sent: string[] = [];
  let closed: { code: number; reason: string } | null = null;
  return {
    sent,
    get bufferedBytes() {
      return 0;
    },
    send(frame: string) {
      sent.push(frame);
    },
    close(code: number, reason: string) {
      closed = { code, reason };
    },
    get closed() {
      return closed;
    },
  };
}

const update = (userId: string, orderId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'): PrivateOrderUpdate => ({
  orderId,
  userId,
  marketId: 'btc-usdt',
  status: 'open',
  side: 'buy',
  type: 'limit',
  qty: '1',
  filledQty: '0',
  price: '100',
  clientOrderId: null,
  ts: '2026-07-30T00:00:00.000Z',
});

describe('PrivateOrderHub', () => {
  // Catches: NATS JetStream at-least-once redelivery of fillSettled causing PrivateOrderHub.publishFill to fan out duplicate fill frames with the same fillId (TLC counterexample from WsReconnectGapReplay).
  it('deduplicates redelivered private fill events by fillId per user', () => {
    const hub = new PrivateOrderHub({ highWaterBytes: 1_000_000, maxLagTicks: 5, maxConnections: 10, maxConnectionsPerUser: 10 });
    const alice = sink();
    const bob = sink();
    hub.attach('user-a', alice, 'fills');
    hub.attach('user-b', bob, 'fills');

    const fill = (userId: string, fillId: string, sequence: number): PrivateFillUpdate => ({
      fillId,
      orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId,
      marketId: 'btc-usdt',
      side: 'buy',
      liquidity: 'taker',
      price: '100',
      qty: '1',
      quoteAmount: '100',
      feeAsset: 'USDT',
      feeAmount: '0.1',
      feeBps: 10,
      sequence,
      ts: '2026-12-13T03:00:00.000Z',
    });

    hub.publishFill(fill('user-a', 'fill-1', 1));
    hub.publishFill(fill('user-a', 'fill-1', 1));
    hub.publishFill(fill('user-a', 'fill-2', 2));
    hub.publishFill(fill('user-b', 'fill-1', 1));

    const aliceFrames = alice.sent.map((raw) => JSON.parse(raw) as { fillId: string; sequence: number });
    const bobFrames = bob.sent.map((raw) => JSON.parse(raw) as { fillId: string; sequence: number });
    expect(aliceFrames.map((f) => [f.fillId, f.sequence])).toEqual([
      ['fill-1', 1],
      ['fill-2', 2],
    ]);
    expect(bobFrames.map((f) => [f.fillId, f.sequence])).toEqual([['fill-1', 1]]);
  });

  // Catches: live order update arriving while holdUntilSnapshot is pending fails to mark liveDuringSeed, letting a slower seedOrders resolve overwrite the newer live state on the wire (TLC counterexample from WsReconnectGapReplay).
  it('does not overwrite a live order published during holdUntilSnapshot with a stale seedOrders snapshot', async () => {
    let resolveSeed!: (orders: PrivateOrderUpdate[]) => void;
    const seedPromise = new Promise<PrivateOrderUpdate[]>((resolve) => {
      resolveSeed = resolve;
    });
    const hub = new PrivateOrderHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 10,
      maxConnectionsPerUser: 10,
      seedOrders: () => seedPromise,
    });
    const alice = sink();
    const orderId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    hub.attach('user-a', alice, 'orders', { holdUntilSnapshot: true });

    hub.publish({ ...update('user-a', orderId), status: 'filled', filledQty: '1' });
    hub.releaseSnapshot(alice);

    resolveSeed([{ ...update('user-a', orderId), status: 'open', filledQty: '0' }]);
    await Promise.resolve();
    await Promise.resolve();

    const frames = alice.sent.map((raw) => JSON.parse(raw) as { orderId: string; status: string });
    expect(frames.map((f) => [f.orderId, f.status])).toEqual([[orderId, 'filled']]);
  });
});
