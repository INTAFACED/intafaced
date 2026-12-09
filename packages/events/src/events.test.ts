import { describe, expect, it, vi } from 'vitest';
import { EVENT_CATALOG } from './catalog.js';
import { EventValidationError, MemorySeenStore, idempotent, validatePayload } from './bus.js';
import { createEnvelope, encodeEnvelope } from './envelope.js';
import type { EventName, PayloadOf } from './catalog.js';

describe('event catalog', () => {
  it('refuses a leading minus on unsigned money and keeps it on drift and pnl', () => {
    const uid = () => crypto.randomUUID();
    const ts = new Date().toISOString();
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
      validatePayload('stakeCreated', {
        stakeId: uid(),
        userId: uid(),
        amount: '-100.00',
        tier: 'flex',
        unlocksAt: null,
      }),
    ).toThrow(EventValidationError);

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

    // A treasury account may sit below zero, so its drift page carries negative balances.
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
});

describe('§10 consumer idempotency', () => {
  it('a mark left behind without a success does not return without running the handler', async () => {
    const store = new MemorySeenStore();
    const scope = 'fill-settle';
    const envelope = { subject: 'xpEarned', idempotencyKey: 'fill-crash-1' } as never;
    // Crash after checkAndSet: the seen-key is marked and the handler never succeeded.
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

    // A normal return is an ack. That is only legal when this delivery ran the handler, or when it throws so the pump naks.
    expect(outcome === 'threw' || runs === 1).toBe(true);

    // An ack-wait redelivery must not return while the first attempt can still throw.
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

  it('keeps failing a handler that always throws, so it can exhaust max_deliver', async () => {
    const store = new MemorySeenStore();
    let attempts = 0;
    const wrapped = idempotent(
      async () => {
        attempts += 1;
        throw new Error('permanent: user does not exist');
      },
      store,
      'rank-recalc',
    );
    const envelope = { subject: 'xpEarned', idempotencyKey: 'cert-park-1' } as never;

    for (let i = 0; i < 5; i++) {
      await expect(wrapped({} as never, envelope)).rejects.toThrow('permanent');
    }

    // Every delivery reached the handler; none was silently acked on its behalf.
    expect(attempts).toBe(5);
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
});

/**
 * CATALOG GROWTH — every event must accept a legal fixture and refuse a number
 * where money is a decimal string.
 *
 * Before this block, ~23 of 32 catalog entries had no `validatePayload` call
 * anywhere in this package's suite. A schema edit on an untested event could
 * ship green. The fixtures are the minimum legal shape, not product examples.
 */
function catalogFixtures(): { [K in EventName]: PayloadOf<K> } {
  const uid = () => crypto.randomUUID();
  const ts = () => new Date().toISOString();
  const addr = '0x' + 'a'.repeat(40);
  const bytes32 = '0x' + 'b'.repeat(64);
  const entry = (direction: 'debit' | 'credit') => ({
    accountId: uid(),
    assetId: 'USDT',
    direction,
    amount: '10.00',
  });

  return {
    xpEarned: { userId: uid(), sourceModule: 'trade', action: 'order.filled', xpDelta: 1 },
    rankUpdated: { userId: uid(), rank: 2, previousRank: 1, xp: '100' },
    userCreated: { userId: uid(), handle: 'sovereign' },
    kycApproved: { userId: uid(), tier: 'basic', jurisdiction: 'SG' },
    referralCreated: { userId: uid(), referrerId: uid(), attachedAt: ts() },
    kycSubmitted: { userId: uid(), caseId: uid(), version: 1, previousCaseId: null, submittedAt: ts() },
    kycRejected: { userId: uid(), caseId: uid(), version: 2, reasonCode: 'doc_blurry', rejectedAt: ts() },
    kycInfoRequested: { userId: uid(), caseId: uid(), version: 2, reasonCode: 'need_address', requestedAt: ts() },
    securityFactorChanged: { userId: uid(), change: 'totp_replaced', changedAt: ts(), noticeKey: 'factor-changed:u:1' },
    deathNoticeCreated: { userId: uid(), noticeId: uid(), at: ts() },
    deathNoticeConfirmed: { userId: uid(), noticeId: uid(), at: ts() },
    selfFreezeApplied: { userId: uid(), freezeId: uid(), since: ts() },
    supportAccountFrozen: { userId: uid(), freezeId: uid(), since: ts() },
    staffAccountFrozen: { userId: uid(), freezeId: uid(), since: ts() },
    staffCreated: {
      staffId: 'staff-1',
      actorId: 'staff-0',
      cause: 'approval',
      approvalId: 'appr-1',
      changedFields: ['status', 'roleIds'],
      version: '1',
      at: ts(),
    },
    staffUpdated: {
      staffId: 'staff-1',
      actorId: 'staff-0',
      cause: 'approval',
      approvalId: 'appr-2',
      changedFields: ['roleIds'],
      version: '2',
      at: ts(),
    },
    staffDeleted: {
      staffId: 'staff-1',
      actorId: 'staff-0',
      cause: 'approval',
      approvalId: 'appr-3',
      changedFields: [],
      version: '3',
      at: ts(),
    },
    ledgerTxPosted: {
      txId: uid(),
      module: 'trade',
      reason: 'trade.fill',
      hash: 'h1',
      previousHash: null,
      entries: [entry('debit'), entry('credit')],
      postedAt: ts(),
    },
    ledgerReconciliationFailed: {
      accountId: uid(),
      assetId: 'USDT',
      snapshotBalance: '1.00',
      replayBalance: '0.99',
      drift: '0.01',
      module: 'ledger',
    },
    ledgerReconciliationRunFailed: {
      errorCode: '57014',
      phase: 'proof',
      consecutiveIncomplete: 1,
      runId: null,
    },
    ledgerFreezeUpdated: {
      frozen: true,
      reason: 'reconciliation drift',
      actor: 'reconciliation',
      changedAt: ts(),
    },
    coreOpsAlertRuleUpdated: {
      ruleId: uid(),
      version: 1,
      change: 'created',
      actor: uid(),
      changedAt: ts(),
    },
    coreOpsAlertOpened: {
      ruleId: uid(),
      instance: 'a'.repeat(64),
      epoch: 0,
      state: 'firing',
      openedAt: ts(),
    },
    coreOpsAlertResolved: {
      ruleId: uid(),
      instance: 'a'.repeat(64),
      epoch: 0,
      resolvedAt: ts(),
    },
    coreOpsAlertPolicyUpdated: { version: 1, actor: uid(), changedAt: ts() },
    coreOpsAlertGroupOpened: { groupId: 'g1', chainId: null, labels: ['team:ops'], openedAt: ts() },
    coreOpsAlertGroupUpdated: { groupId: 'g1', action: 'acknowledged', sequence: 1, actor: uid(), changedAt: ts() },
    coreOpsAlertGroupResolved: { groupId: 'g1', sequence: 1, actor: 'auto', resolvedAt: ts() },
    coreOpsReconciliationAlertOpened: {
      alertId: uid(),
      sequence: 1,
      controlId: uid(),
      runId: uid(),
      assetId: 'ETH',
      periodStart: ts(),
      periodEnd: ts(),
      cause: 'fail',
      team: 'finance',
      openedAt: ts(),
    },
    coreOpsReconciliationAlertUpdated: {
      alertId: uid(),
      sequence: 2,
      transition: 'acknowledged',
      state: 'acknowledged',
      actor: uid(),
      changedAt: ts(),
    },
    coreOpsReconciliationAlertResolved: {
      alertId: uid(),
      sequence: 3,
      resolution: 'auto',
      correctiveTxIds: [],
      passingRunId: uid(),
      actor: 'auto',
      resolvedAt: ts(),
    },
    coreOpsReconciliationAlertAccepted: {
      alertId: uid(),
      sequence: 4,
      requestedBy: uid(),
      approvedBy: uid(),
      evidenceHash: 'b'.repeat(64),
      noteHash: 'c'.repeat(64),
      acceptedAt: ts(),
    },
    coreOpsComplianceCaseCreated: {
      caseId: 'case-1',
      inboxId: 'inbox-1',
      kind: 'manual',
      subjectId: 'subject-1',
      createdAt: ts(),
    },
    coreOpsComplianceInboxUpdated: {
      inboxId: 'inbox-1',
      version: 1,
      change: 'defined',
      actor: 'operator-1',
      changedAt: ts(),
    },
    coreOpsRestoreStarted: {
      restoreNo: 'restore-1',
      actor: 'operator-1',
      cutOff: ts(),
      startedAt: ts(),
    },
    coreOpsRestoreCompleted: {
      restoreNo: 'restore-1',
      actor: 'operator-1',
      approverId: 'operator-2',
      completedAt: ts(),
    },
    coreOpsRestoreFailed: {
      restoreNo: 'restore-1',
      actor: 'operator-1',
      step: 'validate',
      code: 'ops.restore_watermarks_disagree',
      failedAt: ts(),
    },
    payCustodyAuditCreated: {
      entryKey: 'pay:withdrawal:requested:TEST-1',
      category: 'withdrawal',
      action: 'withdrawal.requested',
      actor: { type: 'user', id: 'user-1' },
      subjectUserId: 'user-1',
      clientContext: { ip: null, userAgent: null, apiKeyId: null },
      requestId: 'req-1',
      occurredAt: ts(),
    },
    payDepositCreditPosted: {
      depositId: uid(),
      userId: uid(),
      assetId: 'USDT',
      networkId: 'ethereum',
      amount: '100',
      txHash: `0x${'ab'.repeat(32)}`,
      ledgerTxId: uid(),
      creditedAt: ts(),
    },
    payWithdrawalStatusUpdated: {
      withdrawalId: uid(),
      userId: uid(),
      seq: 3,
      attempt: 0,
      from: 'held',
      to: 'broadcast',
      failureCode: null,
      occurredAt: ts(),
    },
    stakeCreated: {
      stakeId: uid(),
      userId: uid(),
      amount: '100.00',
      tier: 'flex',
      unlocksAt: null,
    },
    buybackExecuted: {
      runId: uid(),
      tokensBought: '1',
      tokensBurned: '0.5',
      tokensToRewards: '0.5',
      revenueWindow: { from: ts(), to: ts() },
    },
    bankMarginCalled: {
      loanId: uid(),
      userId: uid(),
      sequence: 1,
      ltvBps: 8000,
      cureCollateralAmount: '0.1',
      collateralAssetId: 'BTC',
      calledAt: ts(),
      graceExpiresAt: ts(),
    },
    blueprintCreated: {
      blueprintId: uid(),
      userId: uid(),
      engineVersion: '1',
      visibility: 'private',
    },
    blueprintDeleted: { blueprintId: uid(), userId: uid(), erasedAt: ts() },
    crewMemberCreated: {
      crewId: uid(),
      userId: uid(),
      role: 'anchor',
      crewSize: 2,
      matchRunId: uid(),
    },
    orderAccepted: { orderId: uid(), marketId: 'btc-usdt', sequence: 1 },
    orderFilled: {
      marketId: 'btc-usdt',
      makerOrderId: uid(),
      takerOrderId: uid(),
      price: '64000',
      qty: '0.1',
      sequence: 1,
      ts: ts(),
    },
    orderCancelled: { orderId: uid(), marketId: 'btc-usdt', remainingQty: '0.1', sequence: 1 },
    orderTriggered: {
      orderId: uid(),
      marketId: 'btc-usdt',
      sequence: 2,
      triggerBy: 'last',
      stopPrice: '60000',
      referencePrice: '59990',
      ts: ts(),
    },
    spreadFilled: {
      spreadId: 'btc-cal-dec-mar',
      makerOrderId: uid(),
      takerOrderId: uid(),
      makerAccountId: uid(),
      takerAccountId: uid(),
      takerSide: 'buy',
      price: '-25.5',
      qty: '1',
      sequence: 1,
      ts: ts(),
      legs: [
        { symbol: 'BTC/USDT-251226', takerSide: 'buy', qty: '1', price: '64000' },
        { symbol: 'BTC/USDT-260327', takerSide: 'sell', qty: '1', price: '64025.5' },
      ],
    },
    orderUpdated: {
      orderId: uid(),
      userId: uid(),
      marketId: 'btc-usdt',
      status: 'open',
      side: 'buy',
      type: 'limit',
      qty: '1',
      filledQty: '0',
      price: '100',
      clientOrderId: null,
      ts: ts(),
    },
    fillSettled: {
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
      feeAmount: '0.1',
      feeBps: 10,
      sequence: 1,
      ts: ts(),
    },
    positionUpdated: {
      positionId: uid(),
      userId: uid(),
      marketId: 'btc-usdt-perp',
      symbol: 'BTC/USDT:USDT',
      status: 'open',
      side: 'long',
      contracts: '1',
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
    venueBalanceChanged: {
      changeId: 'deposit:test-venue-sim:0x1111111111111111111111111111111111111111:-:84532:0xabc:0:USDC',
      userId: uid(),
      venueId: 'test-venue-sim',
      owner: '0x1111111111111111111111111111111111111111',
      subAccount: null,
      asset: 'USDC',
      source: 'deposit',
      sourceId: '84532:0xabc:0',
      change: '25',
      total: '1025',
      ts: ts(),
    },
    protocolAccountCreated: {
      chainId: 1,
      account: addr,
      owner: addr,
      userSalt: bytes32,
      txHash: bytes32,
    },
    protocolSessionKeyCreated: {
      chainId: 1,
      account: addr,
      sessionKey: addr,
      specHash: bytes32,
      validAfter: 0,
      validUntil: 9_999_999_999,
      spendLimitWei: '1000000000000000000',
      targets: [addr],
      selectors: ['0x12345678'],
      txHash: bytes32,
    },
    protocolSessionKeyCancelled: {
      chainId: 1,
      account: addr,
      sessionKey: addr,
      revokedBy: addr,
      txHash: bytes32,
    },
    agentActionCompleted: {
      sessionId: uid(),
      userId: uid(),
      agentId: 'a1',
      sequence: 0,
      kind: 'completion',
      task: 'chat',
      tool: null,
      inputTokens: 1,
      outputTokens: 1,
    },
    agentActionRejected: {
      sessionId: uid(),
      userId: uid(),
      agentId: 'a1',
      sequence: 0,
      refusalCode: 'agents.tool_not_declared',
      tool: null,
      task: null,
    },
    agentUsageSettled: {
      sessionId: uid(),
      userId: uid(),
      windowId: 'w1',
      amount: '0.01',
      assetId: 'USDT',
      chargeKey: 'agents.usage:w1',
    },
    agentUsageAlertCrossed: {
      alertKey: 'agents.usage_alert:a1:2026-10',
      userId: uid(),
      agentId: uid(),
      month: '2026-10',
      alertAt: '0.01',
      spent: '0.0102',
      assetId: 'USDT',
      email: false,
    },
    agentAlertFired: {
      alertKey: 'agents.alert:r1:2026-11-15T14:00:00.000Z',
      alertId: uid(),
      userId: uid(),
      ruleName: 'TEST refusals',
      measure: 'refusal_rate',
      value: '25',
      threshold: '0',
      windowStart: '2026-11-15T14:00:00.000Z',
      windowEnd: '2026-11-15T15:00:00.000Z',
    },
    agentApprovalRequested: {
      requestId: uid(),
      userId: uid(),
      agentId: uid(),
      sessionId: uid(),
      tool: 'support.ticket.comment',
      expiresAt: '2026-11-05T21:00:00.000Z',
    },
    agentRunCompleted: {
      runId: uid(),
      userId: uid(),
      sessionId: uid(),
      agentId: 'navigator',
      notice: 'email',
      finishedAt: '2026-11-14T09:00:00.000Z',
    },
    personalRequestCreated: {
      requestId: uid(),
      payerUserId: uid(),
      payeeHandle: 'ada',
      amount: '12.5',
      assetId: 'USDT',
      note: 'lunch',
      expiresAt: '2026-10-18T00:00:00.000Z',
      sequence: 1,
    },
    personalRequestSettled: {
      requestId: uid(),
      payeeUserId: uid(),
      payerHandle: 'bob',
      amount: '12.5',
      assetId: 'USDT',
      ledgerTxId: uid(),
    },
    personalTransferPosted: {
      transferId: 'send:u1:1',
      senderUserId: uid(),
      recipientUserId: uid(),
      amount: '12.5',
      assetId: 'USDT',
      ledgerTxId: uid(),
      postedAt: ts(),
    },
    personalRefundPosted: {
      refundId: 'r1',
      origTransferId: 'send:u1:1',
      refunderUserId: uid(),
      refundeeUserId: uid(),
      amount: '12.5',
      assetId: 'USDT',
      ledgerTxId: uid(),
      postedAt: ts(),
    },
    personalDisputeUpdated: {
      disputeId: 'dispute:u1:a1',
      activityId: 'a1',
      userId: uid(),
      counterpartyUserId: null,
      status: 'opened',
      sequence: 1,
      changedAt: ts(),
    },
    bankScheduledReminder: {
      noticeId: uid(),
      userId: uid(),
      scheduleId: uid(),
      occurrence: 3,
      dueAt: ts(),
      amount: '25',
      assetId: 'USDT',
      leadHours: 24,
    },
    bankScheduledFailed: {
      noticeId: uid(),
      userId: uid(),
      scheduleId: uid(),
      occurrence: 0,
      amount: '25',
      assetId: 'USDT',
      reasonCode: 'ledger.insufficient_funds',
      failedAt: ts(),
    },
    bankCardCashbackEarned: {
      authorizationId: uid(),
      cardId: uid(),
      userId: uid(),
      spend: '4',
      cashback: '0.04',
      assetId: 'USDC',
      tier: 'none',
      rateBps: 100,
      earnedAt: ts(),
    },
    p2pOfferCreated: {
      offerId: uid(),
      makerId: uid(),
      side: 'sell',
      asset: 'BTC',
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: '64000',
      minAmount: '0.01',
      maxAmount: '1',
    },
    p2pEscrowLocked: {
      tradeId: uid(),
      offerId: uid(),
      sellerId: uid(),
      buyerId: uid(),
      asset: 'BTC',
      amount: '0.1',
      fiatCurrency: 'USD',
      fiatAmount: '6400',
      paymentDeadline: ts(),
    },
    p2pEscrowReleased: {
      tradeId: uid(),
      sellerId: uid(),
      buyerId: uid(),
      asset: 'BTC',
      amount: '0.1',
      fee: '0.001',
      resolvedBy: 'seller',
      releaseSeconds: 60,
    },
    p2pEscrowRefunded: {
      tradeId: uid(),
      sellerId: uid(),
      buyerId: uid(),
      asset: 'BTC',
      amount: '0.1',
      resolvedBy: 'timeout',
      reason: 'payment deadline',
    },
    p2pTradeDisputed: {
      tradeId: uid(),
      disputeId: uid(),
      openedBy: uid(),
      reason: 'no payment',
      moderatorDeadline: ts(),
    },
    p2pDisputeResolved: {
      disputeId: uid(),
      tradeId: uid(),
      moderatorId: 'system:p2p-backstop',
      resolution: 'refund',
      automatic: true,
    },
    p2pTradeExpired: {
      tradeId: uid(),
      from: 'awaiting_payment',
      outcome: 'refunded',
    },
    p2pTradeFiatSent: { tradeId: uid(), buyerId: uid(), sellerId: uid(), markedAt: ts() },
    p2pTradeReminderSent: { tradeId: uid(), n: 1, buyerId: uid(), sellerId: uid(), remindedAt: ts() },
    p2pOfferPaused: { instrumentId: uid(), makerId: uid(), methodId: 'sepa', offerIds: [uid()], reason: 'method_removed', pausedAt: ts() },
    academyDiscussionPostDeleted: { eventId: uid(), authorId: uid(), courseTitle: 'TEST course', posts: 1, reason: 'TEST off-topic' },
    p2pTraderPosted: {
      offerId: uid(),
      traderId: uid(),
      followerId: uid(),
      side: 'sell',
      asset: 'USDT',
      fiatCurrency: 'EUR',
      postedAt: ts(),
    },
    p2pRemarkCaseOpened: { caseId: uid(), tradeId: uid(), reportedId: uid(), reporterRole: 'seller', openedAt: ts() },
    p2pChatMessageSent: { tradeId: uid(), messageId: uid(), senderId: uid(), recipientId: uid(), sentAt: ts() },
    p2pDisputeEscalated: {
      disputeId: uid(),
      tradeId: uid(),
      buyerId: uid(),
      sellerId: uid(),
      escalatedBy: uid(),
      escalatedAt: ts(),
    },
    p2pQuoteExpired: { quoteId: uid(), userId: uid(), expiredAt: ts() },
    copySkipped: { followId: 'follow-1', followerId: uid(), leaderId: uid(), leaderFillId: uid(), reason: 'paused', skippedAt: ts() },
    copyFailed: { followId: 'follow-1', followerId: uid(), leaderId: uid(), leaderFillId: uid(), reason: 'order_rejected', failedAt: ts() },
    copyStopped: { followId: 'follow-1', followerId: uid(), leaderId: uid(), reason: 'follower', closeOnly: true, stoppedAt: ts() },
    recurringBuySuspended: { ruleId: 'rule-1', userId: uid(), slot: 2, asset: 'USDC', amount: '20', free: '10', suspendedAt: ts() },
    venueDelistingScheduled: {
      venueId: 'test-venue-sim',
      symbol: 'BTC-USDC',
      delistsAt: ts(),
      scheduledAt: ts(),
      noticeKey: 'venue-delisting:test-venue-sim:BTC-USDC:2026-12-01T00:00:00.000Z',
    },
    venueRiskAlerted: {
      alertKey: `risk:u:test-venue-sim:0x1111111111111111111111111111111111111111:BTC-PERP:1`,
      userId: uid(),
      symbol: 'BTC-PERP',
      kind: 'margin_call',
      asset: 'USDC',
      level: '50',
      marginWithResult: '10.5',
      marginRatio: '57.2',
      asked: '1.5',
      raisedAt: ts(),
    },
    venueMarginUseWarned: {
      alertKey: `margin-use:u:test-venue-sim:0x1111111111111111111111111111111111111111:-:80:0`,
      userId: uid(),
      owner: '0x1111111111111111111111111111111111111111',
      subAccount: null,
      level: '80',
      marginUse: '83.96',
      marginUsed: '250',
      accountValue: '297.75',
      asset: 'USDC',
      test: true,
      raisedAt: ts(),
    },
    venueProfitLockReady: {
      offerKey: `profit-lock:u:test-venue-sim:0x1111111111111111111111111111111111111111:2026-11-23T00:00:00.000Z`,
      userId: uid(),
      asset: 'USDC',
      profit: '250.5',
      target: '200',
      share: '50',
      amount: '125.25',
      coldWallet: '0x2222222222222222222222222222222222222222',
      weekFrom: ts(),
      raisedAt: ts(),
    },
    supportTicketResolved: {
      ticketId: uid(),
      userId: uid(),
      resolvedAt: ts(),
    },
    quantOrderFilled: {
      eventId: 'quant.fill:alert-1:run-1:0',
      userId: uid(),
      strategyId: 'strategy-1',
      strategyVersion: 1,
      runId: 'run-1',
      alertId: 'alert-1',
      mode: 'paper',
      symbol: 'BTC/USDT',
      side: 'buy',
      qty: '0.01',
      price: '100.5',
      filledAt: ts(),
      message: 'TEST bought 0.01 BTC/USDT at 100.5',
      channels: ['email'],
    },
    projectionUpdated: {
      marketId: 'IFC-USD',
      sequence: 1,
      fromSequence: 0,
      bids: [['100', '5']],
      asks: [['101', '2']],
    },
  };
}

describe('catalog fixtures — every event is exercised, money stays a string', () => {
  const fixtures = catalogFixtures();

  it.each(Object.keys(EVENT_CATALOG) as EventName[])('%s accepts its fixture', (name) => {
    expect(() => validatePayload(name, fixtures[name])).not.toThrow();
  });

  it.each([
    ['ledgerTxPosted', (p: PayloadOf<'ledgerTxPosted'>) => ({ ...p, entries: [{ ...p.entries[0]!, amount: 10 }, p.entries[1]!] })],
    ['stakeCreated', (p: PayloadOf<'stakeCreated'>) => ({ ...p, amount: 100 })],
    ['orderFilled', (p: PayloadOf<'orderFilled'>) => ({ ...p, price: 64000 })],
    ['fillSettled', (p: PayloadOf<'fillSettled'>) => ({ ...p, feeAmount: 0.1 })],
    ['positionUpdated', (p: PayloadOf<'positionUpdated'>) => ({ ...p, contracts: 1.25 })],
    ['agentUsageSettled', (p: PayloadOf<'agentUsageSettled'>) => ({ ...p, amount: 0.01 })],
    ['agentUsageAlertCrossed', (p: PayloadOf<'agentUsageAlertCrossed'>) => ({ ...p, spent: 0.0102 })],
    ['p2pEscrowLocked', (p: PayloadOf<'p2pEscrowLocked'>) => ({ ...p, amount: 0.1 })],
    ['bankMarginCalled', (p: PayloadOf<'bankMarginCalled'>) => ({ ...p, cureCollateralAmount: 0.1 })],
  ] as const)('%s refuses a JS number on a money field', (name, poison) => {
    // @ts-expect-error — deliberate number on a decimal-string field
    expect(() => validatePayload(name, poison(fixtures[name]))).toThrow(EventValidationError);
  });
});
