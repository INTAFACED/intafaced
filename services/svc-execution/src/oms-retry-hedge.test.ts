import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount, ZERO } from '@intafaced/ledger-client';
import type { VenueExecution } from '@intafaced/venue-adapter';
import { InMemoryEmsOrderStore } from './oms-ems-store.js';
import { commandOutcome } from './oms-execute.js';
import { retryFailedHedgeChild } from './oms-retry-hedge.js';
import { InMemoryApprovedAlgoParentStore, type ApprovedAlgoParent, type RetainedAlgoSchedule } from './oms-start.js';

const OP = '33333333-3333-4333-8333-333333333333';
const ORIGINATOR = '55555555-5555-4555-8555-555555555555';

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function live(over: Partial<ApprovedAlgoParent> & Pick<ApprovedAlgoParent, 'parentClientOrderId' | 'kind'>): ApprovedAlgoParent {
  return {
    status: 'approved',
    startedAt: null,
    residual: { remaining: '10' },
    originator: ORIGINATOR,
    ...over,
    schedule: over.schedule ?? retainedTwap(),
  };
}

function execution(over: Partial<VenueExecution> = {}): VenueExecution {
  return {
    venueId: 'street',
    venueOrderId: 'v-1',
    filledAmount: parseAmount('0.5'),
    averagePrice: parseAmount('100'),
    feeAmount: ZERO,
    feeAsset: 'USDT',
    status: 'filled',
    executedAt: new Date('2026-08-25T00:00:00.000Z'),
    ...over,
  };
}

function seedChild(
  store: InMemoryEmsOrderStore,
  over: {
    clientOrderId?: string;
    parentClientOrderId?: string;
    venueId?: string;
    state?: 'ACKNOWLEDGED' | 'REJECTED' | 'UNWIRED' | 'SUBMIT_UNKNOWN' | 'OUTCOME_UNKNOWN';
    execution?: VenueExecution | null;
    commandOutcome?: ReturnType<typeof commandOutcome>;
  } = {},
) {
  const clientOrderId = over.clientOrderId ?? 'hedge-1';
  store.record({
    clientOrderId,
    parentClientOrderId: over.parentClientOrderId ?? 'parent-twap',
    executionGroupId: 'parent-twap',
    childOrderId: clientOrderId,
    legIndex: 0,
    venueId: over.venueId ?? 'street',
    symbol: 'BTC/USDT',
    side: 'sell',
    execution: over.execution === undefined ? execution() : over.execution,
    state: over.state ?? 'ACKNOWLEDGED',
    commandOutcome: over.commandOutcome,
    reconciliationKey: null,
  });
}

describe('retryFailedHedgeChild', () => {
  it('retries one listed failed child on a live parent using the stored venue — no invented fill', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(live({ parentClientOrderId: 'parent-twap', kind: 'twap', executionOwner: OP }));
    const emsStore = new InMemoryEmsOrderStore();
    seedChild(emsStore, {
      clientOrderId: 'filled-1',
      execution: execution({ filledAmount: parseAmount('2'), venueOrderId: 'v-fill' }),
    });
    seedChild(emsStore, { clientOrderId: 'hedge-fail', state: 'REJECTED', execution: null, venueId: 'street' });
    const out = retryFailedHedgeChild({
      parentClientOrderId: 'parent-twap',
      clientOrderId: 'hedge-fail',
      parentStore,
      emsStore,
    });
    expect(out).toEqual({
      ok: true,
      retried: true,
      parent: { parentClientOrderId: 'parent-twap', kind: 'twap', status: 'approved' },
      child: { clientOrderId: 'hedge-fail', venueId: 'street', outcome: 'retried', reason: 'REJECTED' },
      residual: { filled: '2', remaining: formatAmount(parseAmount('10')) },
    });
    expect(emsStore.get('hedge-fail')).toMatchObject({ state: 'REJECTED', execution: null, venueId: 'street' });
  });

  it('unknown sibling keeps the parent leftover and the known fill', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(live({ parentClientOrderId: 'parent-twap', kind: 'twap' }));
    const emsStore = new InMemoryEmsOrderStore();
    seedChild(emsStore, { clientOrderId: 'filled-1', execution: execution({ filledAmount: parseAmount('1') }) });
    seedChild(emsStore, { clientOrderId: 'hedge-fail', state: 'UNWIRED', execution: null });
    seedChild(emsStore, { clientOrderId: 'child-unknown', state: 'OUTCOME_UNKNOWN', execution: null });
    const out = retryFailedHedgeChild({
      parentClientOrderId: 'parent-twap',
      clientOrderId: 'hedge-fail',
      parentStore,
      emsStore,
    });
    expect(out).toMatchObject({
      ok: true,
      retried: true,
      residual: { filled: '1', remaining: formatAmount(parseAmount('10')) },
      child: { venueId: 'street' },
    });
  });

  it('formats a non-canonical retained leftover as the ledger decimal', () => {
    const parentStore = new InMemoryApprovedAlgoParentStore();
    parentStore.seed(
      live({
        parentClientOrderId: 'parent-twap',
        kind: 'twap',
        residual: { remaining: '10.00' },
      }),
    );
    const emsStore = new InMemoryEmsOrderStore();
    seedChild(emsStore, {
      clientOrderId: 'filled-1',
      execution: execution({ filledAmount: parseAmount('2') }),
    });
    seedChild(emsStore, { clientOrderId: 'hedge-fail', state: 'REJECTED', execution: null });
    const out = retryFailedHedgeChild({
      parentClientOrderId: 'parent-twap',
      clientOrderId: 'hedge-fail',
      parentStore,
      emsStore,
    });
    expect(out).toMatchObject({
      ok: true,
      residual: { filled: '2', remaining: '10' },
    });
  });

  it('blank, missing, or unparsable parent leftover stays null', () => {
    const leftovers: Array<ApprovedAlgoParent['residual']> = [
      undefined,
      null,
      { remaining: '' },
      { remaining: '   ' },
      { remaining: 'not-a-qty' },
    ];
    for (const residual of leftovers) {
      const parentStore = new InMemoryApprovedAlgoParentStore();
      parentStore.seed(live({ parentClientOrderId: 'parent-twap', kind: 'twap', residual }));
      const emsStore = new InMemoryEmsOrderStore();
      seedChild(emsStore, {
        clientOrderId: 'filled-1',
        execution: execution({ filledAmount: parseAmount('2') }),
      });
      seedChild(emsStore, { clientOrderId: 'hedge-fail', state: 'REJECTED', execution: null });
      const out = retryFailedHedgeChild({
        parentClientOrderId: 'parent-twap',
        clientOrderId: 'hedge-fail',
        parentStore,
        emsStore,
      });
      expect(out).toMatchObject({ ok: true, residual: { filled: '2', remaining: null } });
    }
  });
});
