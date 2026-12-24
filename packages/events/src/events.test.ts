import { describe, expect, it, vi } from 'vitest';
import { ALL_EVENTS, EVENT_CATALOG } from './catalog.js';
import { MemoryEventBus } from './memory-bus.js';
import {
  EventSchemaDriftError,
  EventSubjectMismatchError,
  EventValidationError,
  EventVersionMismatchError,
  MemorySeenStore,
  acceptEnvelope,
  idempotent,
  validatePayload,
} from './bus.js';
import { createEnvelope, decodeEnvelope, encodeEnvelope, type Envelope } from './envelope.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

describe('event catalog', () => {
  it('has no duplicate subjects', () => {
    const subjects = ALL_EVENTS.map((e) => e.subject);
    expect(new Set(subjects).size).toBe(subjects.length);
  });

  it('rejects float amounts on money events — decimals are strings', () => {
    expect(() =>
      validatePayload('ledgerTxPosted', {
        txId: crypto.randomUUID(),
        module: 'trade',
        reason: 'trade.fill',
        hash: 'abc',
        previousHash: null,
        entries: [
          { accountId: crypto.randomUUID(), assetId: 'USDT', direction: 'debit', amount: 10.5 },
          { accountId: crypto.randomUUID(), assetId: 'USDT', direction: 'credit', amount: '10.5' },
        ],
        postedAt: new Date(TEST_NOW_MS).toISOString(),
      }),
    ).toThrow(EventValidationError);
  });

  it('refuses an unexplained freeze — frozen with a null reason is unactionable', () => {
    expect(() =>
      validatePayload('ledgerFreezeUpdated', {
        frozen: true,
        reason: null,
        actor: 'reconciliation',
        changedAt: new Date(TEST_NOW_MS).toISOString(),
      }),
    ).toThrow(EventValidationError);
  });

  it('accepts a thaw with a null reason', () => {
    expect(() =>
      validatePayload('ledgerFreezeUpdated', {
        frozen: false,
        reason: null,
        actor: 'reconciliation',
        changedAt: new Date(TEST_NOW_MS).toISOString(),
      }),
    ).not.toThrow();
  });

  it('accepts 18-decimal precision', () => {
    const payload = validatePayload('buybackExecuted', {
      runId: crypto.randomUUID(),
      tokensBought: '1234.123456789012345678',
      tokensBurned: '0',
      tokensToRewards: '0',
      revenueWindow: { from: new Date(TEST_NOW_MS).toISOString(), to: new Date(TEST_NOW_MS).toISOString() },
    });
    expect(payload.tokensBought).toBe('1234.123456789012345678');
  });

  it('refuses a leading minus on unsigned money and keeps it on drift and pnl', () => {
    const uid = () => crypto.randomUUID();
    const ts = new Date(TEST_NOW_MS).toISOString();
    const filled = {
      marketId: 'btc-usdt',
      makerOrderId: uid(),
      takerOrderId: uid(),
      price: '64000',
      qty: '0.1',
      sequence: 1,
      ts,
    };
    expect(() => validatePayload('orderFilled', { ...filled, price: '-1' })).toThrow(EventValidationError);
    expect(() => validatePayload('orderFilled', { ...filled, qty: '-0.1' })).toThrow(EventValidationError);

    const settled = {
      fillId: uid(),
      orderId: uid(),
      userId: uid(),
      marketId: 'btc-usdt',
      side: 'buy' as const,
      liquidity: 'taker' as const,
      price: '100',
      qty: '1',
      quoteAmount: '100',
      feeAsset: 'USDT',
      feeAmount: '0.1',
      feeBps: 10,
      sequence: 1,
      ts,
    };
    expect(() => validatePayload('fillSettled', { ...settled, price: '-100' })).toThrow(EventValidationError);
    expect(() => validatePayload('fillSettled', { ...settled, qty: '-1' })).toThrow(EventValidationError);
    expect(() => validatePayload('fillSettled', { ...settled, feeAmount: '-0.1' })).toThrow(EventValidationError);

    const position = {
      positionId: uid(),
      userId: uid(),
      marketId: 'btc-usdt-perp',
      symbol: 'BTC/USDT:USDT',
      status: 'open' as const,
      side: 'long' as const,
      contracts: '1',
      entryPrice: '64000',
      markPrice: '64100',
      notional: '64000',
      leverage: '5',
      collateral: '12800',
      unrealizedPnl: '100',
      realizedPnl: '0',
      liquidationPrice: '50000',
      marginMode: 'cross' as const,
      fundingPaid: '0',
      ts,
    };
    expect(() => validatePayload('positionUpdated', { ...position, entryPrice: '-64000' })).toThrow(EventValidationError);
    expect(() => validatePayload('positionUpdated', { ...position, contracts: '-1' })).toThrow(EventValidationError);
    expect(() => validatePayload('positionUpdated', { ...position, notional: '-64000' })).toThrow(EventValidationError);
    expect(() => validatePayload('positionUpdated', { ...position, collateral: '-12800' })).toThrow(EventValidationError);

    const released = {
      tradeId: uid(),
      sellerId: uid(),
      buyerId: uid(),
      asset: 'BTC',
      amount: '0.1',
      fee: '0.001',
      resolvedBy: 'seller' as const,
      releaseSeconds: 60,
    };
    expect(() => validatePayload('p2pEscrowReleased', { ...released, amount: '-0.1' })).toThrow(EventValidationError);
    expect(() => validatePayload('p2pEscrowReleased', { ...released, fee: '-0.001' })).toThrow(EventValidationError);

    expect(() =>
      validatePayload('ledgerTxPosted', {
        txId: uid(),
        module: 'trade',
        reason: 'trade.fill',
        hash: 'h1',
        previousHash: null,
        entries: [
          { accountId: uid(), assetId: 'USDT', direction: 'debit', amount: '-10.00' },
          { accountId: uid(), assetId: 'USDT', direction: 'credit', amount: '10.00' },
        ],
        postedAt: ts,
      }),
    ).toThrow(EventValidationError);

    expect(() =>
      validatePayload('ledgerReconciliationFailed', {
        accountId: uid(),
        assetId: 'USDT',
        snapshotBalance: '1.00',
        replayBalance: '1.01',
        drift: '-0.01',
        module: 'ledger',
      }),
    ).not.toThrow();

    expect(() =>
      validatePayload('ledgerReconciliationFailed', {
        accountId: uid(),
        assetId: 'USDT',
        snapshotBalance: '-9',
        replayBalance: '-10',
        drift: '1',
        module: 'ledger',
      }),
    ).not.toThrow();

    const loss = validatePayload('positionUpdated', {
      ...position,
      unrealizedPnl: '-137.5',
      realizedPnl: '-10.5',
      fundingPaid: '-0.004',
    });
    expect(loss.unrealizedPnl).toBe('-137.5');
    expect(loss.realizedPnl).toBe('-10.5');
  });

  const uid = () => crypto.randomUUID();
  const ts = () => new Date(TEST_NOW_MS).toISOString();
  it.each([
    ['orderFilled', { marketId: 'btc-usdt', makerOrderId: uid(), takerOrderId: uid(), price: 64000, qty: '0.1', sequence: 1, ts: ts() }],
    [
      'fillSettled',
      {
        fillId: uid(),
        orderId: uid(),
        userId: uid(),
        marketId: 'btc-usdt',
        side: 'buy',
        liquidity: 'taker',
        price: '100',
        qty: '1',
        quoteAmount: '100',
        feeAsset: 'USDT',
        feeAmount: 0.1,
        feeBps: 10,
        sequence: 1,
        ts: ts(),
      },
    ],
    [
      'positionUpdated',
      {
        positionId: uid(),
        userId: uid(),
        marketId: 'btc-usdt-perp',
        symbol: 'BTC/USDT:USDT',
        status: 'open',
        side: 'long',
        contracts: 1.25,
        entryPrice: '64000',
        markPrice: '64100',
        notional: '64000',
        leverage: '5',
        collateral: '12800',
        unrealizedPnl: '100',
        realizedPnl: '0',
        liquidationPrice: '50000',
        marginMode: 'cross',
        fundingPaid: '0',
        ts: ts(),
      },
    ],
    ['agentUsageSettled', { sessionId: uid(), userId: uid(), windowId: 'w1', amount: 0.01, assetId: 'USDT', chargeKey: 'agents.usage:w1' }],
    [
      'agentUsageAlertCrossed',
      {
        alertKey: 'agents.usage_alert:a1:2026-10',
        userId: uid(),
        agentId: uid(),
        month: '2026-10',
        alertAt: '0.01',
        spent: 0.0102,
        assetId: 'USDT',
        email: false,
      },
    ],
    [
      'p2pEscrowLocked',
      {
        tradeId: uid(),
        offerId: uid(),
        sellerId: uid(),
        buyerId: uid(),
        asset: 'BTC',
        amount: 0.1,
        fiatCurrency: 'USD',
        fiatAmount: '6400',
        paymentDeadline: ts(),
      },
    ],
  ] as const)('%s refuses a JS number on a money field', (name, poisoned) => {
    expect(() => validatePayload(name, poisoned)).toThrow(EventValidationError);
  });
});

describe('bus', () => {
  it('validates on publish and refuses a malformed payload', async () => {
    const bus = new MemoryEventBus('svc-identity');
    await expect(
      // @ts-expect-error — deliberately wrong shape
      bus.publish('xpEarned', { userId: 'not-a-uuid', xpDelta: 'lots' }),
    ).rejects.toThrow(EventValidationError);
  });

  it('rejects a corrupted envelope on decode', () => {
    const bytes = new TextEncoder().encode(JSON.stringify({ id: 'nope', subject: 'x' }));
    expect(() => decodeEnvelope(bytes)).toThrow(/Malformed event envelope/);
  });
});

describe('schema drift: the bus refuses rather than strips', () => {
  const fill = (extra: Record<string, unknown> = {}) => ({
    marketId: 'btc-usdt',
    makerOrderId: crypto.randomUUID(),
    takerOrderId: crypto.randomUUID(),
    price: '64000.5',
    qty: '0.25',
    sequence: 41,
    ts: new Date(TEST_NOW_MS).toISOString(),
    ...extra,
  });

  it('refuses the payload instead, naming the dropped field and the producer', () => {
    expect(() => validatePayload('orderFilled', fill({ settlementAccountId: 'acct-1' }), 'svc-matching')).toThrow(EventSchemaDriftError);

    try {
      validatePayload('orderFilled', fill({ settlementAccountId: 'acct-1' }), 'svc-matching');
      expect.unreachable('drift must not pass');
    } catch (err) {
      const drift = err as EventSchemaDriftError;
      expect(drift.dropped).toEqual(['settlementAccountId']);
      expect(drift.message).toContain('svc-matching');
      expect(drift.message).toContain('settlementAccountId');
      expect(drift.message).toContain('intafaced.matching.order.filled');
    }
  });

  it('catches a money-adjacent id dropped from INSIDE an array', () => {
    const entry = { accountId: crypto.randomUUID(), assetId: 'USDT', direction: 'debit' as const, amount: '10.00' };
    const posted = {
      txId: crypto.randomUUID(),
      module: 'trade',
      reason: 'trade.fill',
      hash: 'h1',
      previousHash: null,
      entries: [entry, { ...entry, direction: 'credit' as const, subAccountId: 'sub-7' }],
      postedAt: new Date(TEST_NOW_MS).toISOString(),
    };

    try {
      validatePayload('ledgerTxPosted', posted, 'svc-ledger');
      expect.unreachable('nested drift must not pass');
    } catch (err) {
      expect(err).toBeInstanceOf(EventSchemaDriftError);
      expect((err as EventSchemaDriftError).dropped).toEqual(['entries[1].subAccountId']);
    }
  });

  it('does not fire on anything legitimate', () => {
    expect(() =>
      validatePayload('orderFilled', fill({ makerAccountId: 'house:market-maker', takerAccountId: crypto.randomUUID() })),
    ).not.toThrow();
    expect(() => validatePayload('orderFilled', fill())).not.toThrow();
    expect(() => validatePayload('orderFilled', fill({ makerAccountId: undefined }))).not.toThrow();
    expect(() =>
      validatePayload('orderUpdated', {
        orderId: crypto.randomUUID(),
        userId: crypto.randomUUID(),
        marketId: 'btc-usdt',
        status: 'open',
        side: 'buy',
        type: 'limit',
        qty: '1',
        filledQty: '0',
        price: null,
        clientOrderId: null,
        ts: new Date(TEST_NOW_MS).toISOString(),
      }),
    ).not.toThrow();
    expect(() =>
      validatePayload('xpEarned', {
        userId: crypto.randomUUID(),
        sourceModule: 'p2p',
        action: 'trade.completed',
        xpDelta: 10,
        meta: { tradeId: 'abc', anythingAtAll: { nested: true } },
      }),
    ).not.toThrow();
  });

  it('refuses on the wire too — a consumer never receives a stripped payload', async () => {
    const bus = new MemoryEventBus('svc-matching');
    const handler = vi.fn();
    await bus.subscribe('orderFilled', handler, { durable: 'drift-test' });

    await expect(bus.publish('orderFilled', fill({ settlementAccountId: 'acct-1' }) as never)).rejects.toThrow(EventSchemaDriftError);
    expect(handler).not.toHaveBeenCalled();
  });

  it('detects a version mismatch — which would NOT have caught the orderFilled bug', () => {
    const ahead = createEnvelope({
      subject: EVENT_CATALOG.orderFilled.subject,
      version: EVENT_CATALOG.orderFilled.version + 1,
      producer: 'svc-matching',
      idempotencyKey: 'k1',
      payload: fill(),
    }) as Envelope;

    expect(() => acceptEnvelope('orderFilled', ahead)).toThrow(EventVersionMismatchError);

    const same = createEnvelope({
      subject: EVENT_CATALOG.orderFilled.subject,
      version: EVENT_CATALOG.orderFilled.version,
      producer: 'svc-matching',
      idempotencyKey: 'k2',
      payload: fill({ makerAccountId: 'house:market-maker', settlementAccountId: 'acct-1' }),
    }) as Envelope;

    expect(() => acceptEnvelope('orderFilled', same)).not.toThrow(EventVersionMismatchError);
    expect(() => acceptEnvelope('orderFilled', same)).toThrow(EventSchemaDriftError);
  });

  it('refuses an envelope whose subject is not the one the subscription asked for', () => {
    const env = createEnvelope({
      subject: EVENT_CATALOG.p2pOfferCreated.subject,
      version: 1,
      producer: 'svc-matching',
      idempotencyKey: 'wrong-subject',
      payload: fill(),
    }) as Envelope;

    expect(() => acceptEnvelope('orderFilled', env)).toThrow(EventSubjectMismatchError);
    try {
      acceptEnvelope('orderFilled', env);
      expect.unreachable('subject mismatch must not pass');
    } catch (err) {
      const mismatch = err as EventSubjectMismatchError;
      expect(mismatch.expectedSubject).toBe(EVENT_CATALOG.orderFilled.subject);
      expect(mismatch.envelopeSubject).toBe(EVENT_CATALOG.p2pOfferCreated.subject);
      expect(mismatch.message).toContain('svc-matching');
    }
  });
});

describe('§10 consumer idempotency', () => {
  it('processes a redelivered envelope exactly once', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const store = new MemorySeenStore();
    const handler = vi.fn();
    await bus.subscribe('xpEarned', idempotent(handler, store, 'rank-recalc'), { durable: 'rank-recalc' });

    const payload = { userId: crypto.randomUUID(), sourceModule: 'academy', action: 'cert.earned', xpDelta: 500 };
    await bus.publish('xpEarned', payload, { idempotencyKey: 'cert-99' });
    await bus.publish('xpEarned', payload, { idempotencyKey: 'cert-99' });
    await bus.publish('xpEarned', payload, { idempotencyKey: 'cert-100' });

    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('re-runs a redelivered envelope whose handler threw — a failure is not a completion', async () => {
    const store = new MemorySeenStore();
    let attempts = 0;
    const wrapped = idempotent(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('transient: downstream was down');
      },
      store,
      'rank-recalc',
    );

    const payload = { userId: crypto.randomUUID(), sourceModule: 'academy', action: 'cert.earned', xpDelta: 500 };
    const envelope = { subject: 'xpEarned', idempotencyKey: 'cert-retry-1' } as never;

    await expect(wrapped(payload as never, envelope)).rejects.toThrow('transient');

    await wrapped(payload as never, envelope);
    expect(attempts).toBe(2);

    await wrapped(payload as never, envelope);
    expect(attempts).toBe(2);
  });

  it('a mark left behind without a success does not return without running the handler', async () => {
    const store = new MemorySeenStore();
    const scope = 'fill-settle';
    const envelope = { subject: 'xpEarned', idempotencyKey: 'fill-crash-1' } as never;
    await store.checkAndSet(`${scope}:xpEarned:fill-crash-1`);

    let runs = 0;
    const wrapped = idempotent(
      async () => {
        runs += 1;
      },
      store,
      scope,
    );

    const outcome = await Promise.resolve(wrapped({} as never, envelope)).then(
      () => 'returned' as const,
      () => 'threw' as const,
    );

    expect(outcome === 'threw' || runs === 1).toBe(true);

    let open!: () => void;
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    let unblock!: () => void;
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const racing = idempotent(
      async () => {
        open();
        await blocked;
      },
      store,
      scope,
    );
    const live = { subject: 'xpEarned', idempotencyKey: 'fill-live-1' } as never;
    const first = racing({} as never, live);
    await opened;
    await expect(racing({} as never, live)).rejects.toThrow();
    unblock();
    await first;
  });

  it('does not acknowledge a duplicate from another wrapper while the first delivery later fails', async () => {
    const store = new MemorySeenStore();
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    let fail!: () => void;
    const waiting = new Promise<void>((resolve) => {
      fail = resolve;
    });
    const firstHandler = vi.fn(async () => {
      started();
      await waiting;
      throw new Error('first failed');
    });
    const retryHandler = vi.fn(async () => undefined);
    const first = idempotent(firstHandler, store, 'rank-recalc');
    const duplicate = idempotent(retryHandler, store, 'rank-recalc');
    const envelope = { subject: 'xpEarned', idempotencyKey: 'concurrent-failure' } as never;
    const pending = first({} as never, envelope);
    const rejected = expect(pending).rejects.toThrow('first failed');
    await ready;
    await expect(duplicate({} as never, envelope)).rejects.toThrow('delivery still in flight');
    expect(retryHandler).not.toHaveBeenCalled();
    fail();
    await rejected;
    await duplicate({} as never, envelope);
    await duplicate({} as never, envelope);
    expect(retryHandler).toHaveBeenCalledTimes(1);
  });

  it('retries a failed commit without requiring a release method', async () => {
    const seen = new Set<string>();
    let commits = 0;
    const store = {
      checkAndSet: async (key: string) => seen.has(key),
      commit: async (key: string) => {
        if (++commits === 1) throw new Error('store unavailable');
        seen.add(key);
      },
    };
    const handler = vi.fn(async () => undefined);
    const wrapped = idempotent(handler, store, 'rank-recalc');
    const envelope = { subject: 'xpEarned', idempotencyKey: 'commit-failure' } as never;
    await expect(wrapped({} as never, envelope)).rejects.toThrow('store unavailable');
    await wrapped({} as never, envelope);
    await wrapped({} as never, envelope);
    expect(handler).toHaveBeenCalledTimes(2);
    expect(commits).toBe(2);
  });

  it('JetStream pump naks in-flight and failed deliveries, then acks success and its redelivery', async () => {
    const payload = { userId: crypto.randomUUID(), sourceModule: 'academy', action: 'cert.earned', xpDelta: 500 };
    const data = encodeEnvelope(
      createEnvelope({
        subject: EVENT_CATALOG.xpEarned.subject,
        version: 1,
        producer: 'svc-academy',
        idempotencyKey: 'pump-failure',
        payload,
      }),
    );
    const messages = Array.from({ length: 4 }, () => ({ data, ack: vi.fn(), nak: vi.fn(), info: { redeliveryCount: 1 } }));
    let next = 0;
    const consumer = {
      consume: async () => {
        const message = messages[next++]!;
        return Object.assign(
          (async function* () {
            yield message;
          })(),
          { stop: vi.fn() },
        );
      },
    };
    const connection = {
      jetstream: () => ({ consumers: { get: async () => consumer } }),
      jetstreamManager: async () => ({ consumers: { add: async (_stream: string, config: unknown) => ({ config }) } }),
      drain: vi.fn(async () => undefined),
    };
    vi.resetModules();
    vi.doMock('nats', async () => ({ ...(await vi.importActual<typeof import('nats')>('nats')), connect: async () => connection }));
    let unblock!: () => void;
    const blocked = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const { JetStreamEventBus } = await import('./jetstream-bus.js');
    const bus = await JetStreamEventBus.connect({ servers: 'nats://unused', producer: 'svc-identity' });
    try {
      const store = new MemorySeenStore();
      const failure = idempotent(
        async () => {
          started();
          await blocked;
          throw new Error('downstream failed');
        },
        store,
        'rank-recalc',
      );
      const handler = vi.fn(async () => undefined);
      const retry = idempotent(handler, store, 'rank-recalc');
      await bus.subscribe('xpEarned', failure, { durable: 'first' });
      await ready;
      await bus.subscribe('xpEarned', retry, { durable: 'concurrent' });
      await vi.waitFor(() => expect(messages[1]!.nak).toHaveBeenCalledOnce());
      expect(messages[1]!.ack).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();
      unblock();
      await vi.waitFor(() => expect(messages[0]!.nak).toHaveBeenCalledOnce());
      expect(messages[0]!.ack).not.toHaveBeenCalled();
      await bus.subscribe('xpEarned', retry, { durable: 'retry' });
      await vi.waitFor(() => expect(messages[2]!.ack).toHaveBeenCalledOnce());
      await bus.subscribe('xpEarned', retry, { durable: 'completed' });
      await vi.waitFor(() => expect(messages[3]!.ack).toHaveBeenCalledOnce());
      expect(handler).toHaveBeenCalledOnce();
      expect(messages[2]!.nak).not.toHaveBeenCalled();
      expect(messages[3]!.nak).not.toHaveBeenCalled();
    } finally {
      unblock();
      await bus.close();
      vi.doUnmock('nats');
      vi.resetModules();
    }
  });

  it('scopes dedupe per consumer, so two consumers each see the event', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const store = new MemorySeenStore();
    const a = vi.fn();
    const b = vi.fn();
    await bus.subscribe('xpEarned', idempotent(a, store, 'rank-recalc'), { durable: 'rank-recalc' });
    await bus.subscribe('xpEarned', idempotent(b, store, 'xp-analytics'), { durable: 'xp-analytics' });

    await bus.publish(
      'xpEarned',
      { userId: crypto.randomUUID(), sourceModule: 'trade', action: 'order.filled', xpDelta: 5 },
      { idempotencyKey: 'fill-1' },
    );

    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
  });
});
