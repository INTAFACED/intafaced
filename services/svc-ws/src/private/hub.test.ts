import { describe, expect, it } from 'vitest';
import { PrivateOrderHub, type PrivateFillUpdate, type PrivateOrderUpdate, type PrivatePositionUpdate } from './hub.js';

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

const position = (userId: string, positionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'): PrivatePositionUpdate => ({
  positionId,
  userId,
  marketId: 'btc-usdt-perp',
  symbol: 'BTC/USDT:USDT',
  status: 'open',
  side: 'long',
  contracts: '2',
  entryPrice: '60000',
  markPrice: '60100',
  notional: '120200',
  leverage: '10',
  collateral: '12020',
  unrealizedPnl: '200',
  realizedPnl: '0',
  liquidationPrice: '54000',
  marginMode: 'cross',
  fundingPaid: '0',
  ts: '2026-07-31T00:00:00.000Z',
});

describe('PrivateOrderHub', () => {
  it('does not apply an older order seed row after a live publish during the seed await', async () => {
    let release!: (rows: readonly PrivateOrderUpdate[]) => void;
    const pending = new Promise<readonly PrivateOrderUpdate[]>((resolve) => {
      release = resolve;
    });
    const hub = new PrivateOrderHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 10,
      maxConnectionsPerUser: 10,
      seedOrders: () => pending,
    });
    const alice = sink();
    hub.attach('user-a', alice);

    const live = { ...update('user-a'), status: 'filled', filledQty: '1' };
    hub.publish(live);

    const otherId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    release([update('user-a'), update('user-a', otherId)]);
    await pending;

    const frames = alice.sent.map((raw) => JSON.parse(raw) as { orderId: string; status: string; filledQty: string });
    expect(frames.filter((frame) => frame.orderId === live.orderId)).toEqual([
      expect.objectContaining({ orderId: live.orderId, status: 'filled', filledQty: '1' }),
    ]);
    expect(frames).toContainEqual(expect.objectContaining({ orderId: otherId, status: 'open', filledQty: '0' }));
  });

  it('does not apply an older position seed row after a live publish during the seed await', async () => {
    let release!: (rows: readonly PrivatePositionUpdate[]) => void;
    const pending = new Promise<readonly PrivatePositionUpdate[]>((resolve) => {
      release = resolve;
    });
    const hub = new PrivateOrderHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 10,
      maxConnectionsPerUser: 10,
      seedPositions: () => pending,
    });
    const alice = sink();
    hub.attach('user-a', alice);

    const live = { ...position('user-a'), status: 'closed' as const, contracts: '0' };
    hub.publishPosition(live);

    const otherId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    release([position('user-a'), position('user-a', otherId)]);
    await pending;

    const frames = alice.sent.map((raw) => JSON.parse(raw) as { positionId: string; status: string; contracts: string });
    expect(frames.filter((frame) => frame.positionId === live.positionId)).toEqual([
      expect.objectContaining({ positionId: live.positionId, status: 'closed', contracts: '0' }),
    ]);
    expect(frames).toContainEqual(expect.objectContaining({ positionId: otherId, status: 'open', contracts: '2' }));
  });

  it('still writes the cold order seed when the live row is held until snapshot', async () => {
    let release!: (rows: readonly PrivateOrderUpdate[]) => void;
    const pending = new Promise<readonly PrivateOrderUpdate[]>((resolve) => {
      release = resolve;
    });
    const hub = new PrivateOrderHub({
      highWaterBytes: 1_000_000,
      maxLagTicks: 5,
      maxConnections: 10,
      maxConnectionsPerUser: 10,
      seedOrders: () => pending,
    });
    const alice = sink();
    hub.attach('user-a', alice, 'orders', { holdUntilSnapshot: true });

    const live = { ...update('user-a'), status: 'filled', filledQty: '1' };
    hub.publish(live);
    expect(alice.sent).toEqual([]);

    release([update('user-a')]);
    await pending;

    expect(alice.sent.map((raw) => JSON.parse(raw))).toEqual([
      expect.objectContaining({ orderId: live.orderId, status: 'open', filledQty: '0' }),
    ]);
    hub.releaseSnapshot(alice);
    expect(alice.sent.map((raw) => JSON.parse(raw))).toEqual([
      expect.objectContaining({ orderId: live.orderId, status: 'open', filledQty: '0' }),
      expect.objectContaining({ orderId: live.orderId, status: 'filled', filledQty: '1' }),
    ]);
  });

  it('applies the high-water lag check to live frames queued before hydration', () => {
    const hub = new PrivateOrderHub({ highWaterBytes: 10, maxLagTicks: 2, maxConnections: 10, maxConnectionsPerUser: 10 });
    const lagging = {
      sent: [] as string[],
      get bufferedBytes() {
        return 100;
      },
      send(frame: string) {
        this.sent.push(frame);
      },
      closed: null as { code: number; reason: string } | null,
      close(code: number, reason: string) {
        this.closed = { code, reason };
      },
    };
    const healthy = sink();
    hub.attach('user-a', lagging, 'orders', { holdUntilSnapshot: true });
    hub.attach('user-a', healthy, 'orders');

    hub.publish(update('user-a'));
    hub.publish(update('user-a', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'));

    expect(lagging.closed?.code).toBe(1013);
    expect(lagging.closed?.reason).toMatch(/slow consumer/i);
    hub.releaseSnapshot(lagging);
    expect(lagging.sent).toHaveLength(0);
    expect(hub.connections).toBe(1);
    expect(healthy.sent).toHaveLength(2);
  });

  it('does not leave a stuck open-orders read blocked on an unbounded pending queue', () => {
    const hub = new PrivateOrderHub({ highWaterBytes: 10, maxLagTicks: 2, maxConnections: 10, maxConnectionsPerUser: 10 });
    const alice = sink();
    hub.attach('user-a', alice, 'orders', { holdUntilSnapshot: true });

    hub.publish(update('user-a'));
    expect(alice.closed).toBeNull();
    expect(alice.sent).toHaveLength(0);

    hub.sweepLag();
    expect(alice.closed).toBeNull();
    hub.sweepLag();

    expect(alice.closed?.code).toBe(1013);
    expect(hub.connections).toBe(0);
    hub.releaseSnapshot(alice);
    expect(alice.sent).toHaveLength(0);
  });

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
