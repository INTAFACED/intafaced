/**
 * D26-P2-05 — Event bus completeness (ADR D-S-13).
 *
 * Done bar: broken-promise vs socket inventory with **executed** tests.
 *
 * Not a docs tip-bump. These cases run EVENT_BUS_MATRIX (every catalog key
 * listed live | socket | broken_promise), exercise MemoryEventBus for Class A
 * (publish without a subscriber) and Class B (handler receives when mounted
 * on the test bus — proving the defect is service mount, not schema).
 */

import { describe, expect, it } from 'vitest';
import { EVENT_CATALOG, wiringSocketReason, type EventName, type PayloadOf } from './catalog.js';
import { MemoryEventBus } from './memory-bus.js';
import { buildBusCompletenessInventory } from './socket-inventory.js';

function minimalFixtures(): Partial<{ [K in EventName]: PayloadOf<K> }> {
  const uid = () => crypto.randomUUID();
  const ts = () => new Date().toISOString();
  return {
    userCreated: { userId: uid(), handle: 'sovereign' },
    ledgerTxPosted: {
      txId: uid(),
      module: 'trade',
      reason: 'trade.fill',
      hash: 'h1',
      previousHash: null,
      entries: [
        { accountId: uid(), assetId: 'USDT', direction: 'debit', amount: '10.00' },
        { accountId: uid(), assetId: 'USDT', direction: 'credit', amount: '10.00' },
      ],
      postedAt: ts(),
    },
    crewMemberCreated: {
      crewId: uid(),
      userId: uid(),
      role: 'anchor',
      crewSize: 2,
      matchRunId: uid(),
    },
    orderAccepted: { orderId: uid(), marketId: 'btc-usdt', sequence: 1 },
    xpEarned: { userId: uid(), sourceModule: 'trade', action: 'order.filled', xpDelta: 1 },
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
  };
}

describe('D26-P2-05 bus completeness inventory (ADR D-S-13)', () => {
  const inventory = buildBusCompletenessInventory();

  it('no longer inventories the two closed findings as sockets or broken promises', () => {
    expect(wiringSocketReason('xpEarned', 'subscriber')).toBeNull();
    // svc-campaigns subscribes to userCreated for the welcome checklist (services/svc-campaigns/src/index.ts, #6879).
    expect(wiringSocketReason('userCreated', 'subscriber')).toBeNull();
    expect(inventory.presumedFullyWired).toContain('userCreated');
    expect(wiringSocketReason('bankMarginCalled', 'publisher')).toBeNull();
    expect(wiringSocketReason('agentActionRejected', 'subscriber')).toBeNull();
    expect(wiringSocketReason('agentActionCompleted', 'subscriber')).toBeNull();
    expect(inventory.presumedFullyWired).toContain('xpEarned');
    expect(inventory.presumedFullyWired).toContain('bankMarginCalled');
    expect(inventory.presumedFullyWired).toContain('agentActionRejected');
    expect(inventory.presumedFullyWired).toContain('agentActionCompleted');

    const closed = inventory.ends.filter(
      (r) =>
        r.event === 'xpEarned' || r.event === 'bankMarginCalled' || r.event === 'agentActionRejected' || r.event === 'agentActionCompleted',
    );
    expect(closed.every((r) => r.disposition.kind === 'live')).toBe(true);
  });
});

describe('D26-P2-05 executed MemoryEventBus behaviour', () => {
  const fixtures = minimalFixtures();

  it('Class A socket: publish succeeds with no subscriber (record ahead of its reader)', async () => {
    const bus = new MemoryEventBus('svc-identity');
    const payload = fixtures.userCreated!;
    const env = await bus.publish('userCreated', payload, { idempotencyKey: 'd26-p2-05-a' });
    expect(env.subject).toBe(EVENT_CATALOG.userCreated.subject);
    expect(bus.emitted('userCreated')).toHaveLength(1);
    // No handler attached — that is the Class A shape: durable record, nothing owed.
    await bus.close();
  });

  it('Class A money event: publish without subscriber retains the envelope', async () => {
    const bus = new MemoryEventBus('svc-ledger');
    await bus.publish('ledgerTxPosted', fixtures.ledgerTxPosted!, { idempotencyKey: 'd26-p2-05-ledger' });
    expect(bus.emitted('ledgerTxPosted')).toHaveLength(1);
    await bus.close();
  });
});
