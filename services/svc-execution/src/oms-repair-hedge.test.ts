import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import { parseAmount, ZERO } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { SealedHouseTenantRegistry } from '@intafaced/execution-house-tenant';
import type { VenueExecution } from '@intafaced/venue-adapter';
import { InMemoryEmsOrderStore } from './oms-ems-store.js';
import { repairFailedHedgeChild } from './oms-repair-hedge.js';
import { createExecutionRouter } from './router.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-execution-oms-repair-hedge-test-edge-secret';
const OP = '33333333-3333-4333-8333-333333333333';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-execution' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: OP,
    userId: OP,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:read', 'admin:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

function hmacSigned(p: Principal = principal()) {
  return { ...signed(p), service: 'svc-execution' as const };
}

function execution(over: Partial<VenueExecution> = {}): VenueExecution {
  return {
    venueId: 'street',
    venueOrderId: 'v-1',
    filledAmount: parseAmount('1'),
    averagePrice: parseAmount('100'),
    feeAmount: ZERO,
    feeAsset: 'USDT',
    status: 'filled',
    executedAt: new Date('2026-08-25T00:00:00.000Z'),
    ...over,
  };
}

function seed(
  store: InMemoryEmsOrderStore,
  over: {
    clientOrderId?: string;
    parentClientOrderId?: string;
    venueId?: string;
    state?: 'ACKNOWLEDGED' | 'REJECTED' | 'UNWIRED' | 'SUBMIT_UNKNOWN' | 'OUTCOME_UNKNOWN';
    execution?: VenueExecution | null;
  } = {},
) {
  store.record({
    clientOrderId: over.clientOrderId ?? 'hedge-1',
    parentClientOrderId: over.parentClientOrderId ?? 'parent-1',
    executionGroupId: 'mm-1',
    childOrderId: over.clientOrderId ?? 'hedge-1',
    legIndex: 0,
    venueId: over.venueId ?? 'street',
    symbol: 'BTC/USDT',
    side: 'sell',
    execution: over.execution === undefined ? execution() : over.execution,
    state: over.state ?? 'ACKNOWLEDGED',
    reconciliationKey: null,
  });
}

describe('repairFailedHedgeChild', () => {
  it('repairs a REJECTED hedge child and leaves residual on the parent', () => {
    const store = new InMemoryEmsOrderStore();
    seed(store, {
      clientOrderId: 'filled-1',
      execution: execution({ filledAmount: parseAmount('2'), venueOrderId: 'v-fill' }),
    });
    seed(store, { clientOrderId: 'hedge-fail', state: 'REJECTED', execution: null });
    const result = repairFailedHedgeChild({
      parentClientOrderId: 'parent-1',
      clientOrderId: 'hedge-fail',
      emsStore: store,
    });
    expect(result).toEqual({
      ok: true,
      repaired: true,
      parent: { parentClientOrderId: 'parent-1' },
      child: { clientOrderId: 'hedge-fail', venueId: 'street', outcome: 'repaired', reason: 'REJECTED' },
      residual: { filled: '2', remaining: null },
    });
  });

  it('counts a fill on a stopped child and does not invent a zero leftover', () => {
    const store = new InMemoryEmsOrderStore();
    seed(store, {
      clientOrderId: 'filled-live',
      execution: execution({ filledAmount: parseAmount('3'), venueOrderId: 'v-live' }),
    });
    seed(store, {
      clientOrderId: 'hedge-rejected',
      state: 'REJECTED',
      execution: execution({ filledAmount: parseAmount('1.5'), venueOrderId: 'v-rej' }),
    });
    seed(store, {
      clientOrderId: 'hedge-unwired',
      state: 'UNWIRED',
      execution: execution({ filledAmount: parseAmount('2'), venueOrderId: 'v-unw' }),
    });
    seed(store, {
      clientOrderId: 'hedge-status-rejected',
      execution: execution({ filledAmount: parseAmount('0.25'), status: 'rejected', venueOrderId: 'v-st' }),
    });
    const result = repairFailedHedgeChild({
      parentClientOrderId: 'parent-1',
      clientOrderId: 'hedge-rejected',
      emsStore: store,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.residual).toEqual({ filled: '6.75', remaining: null });
  });

  it('counts a partial fill and leaves remaining null', () => {
    const store = new InMemoryEmsOrderStore();
    seed(store, {
      clientOrderId: 'hedge-rejected',
      state: 'REJECTED',
      execution: execution({ filledAmount: parseAmount('0.5'), venueOrderId: 'v-rej' }),
    });
    seed(store, {
      clientOrderId: 'child-partial',
      execution: execution({ filledAmount: parseAmount('1.25'), status: 'partial', venueOrderId: 'v-part' }),
    });
    const result = repairFailedHedgeChild({
      parentClientOrderId: 'parent-1',
      clientOrderId: 'hedge-rejected',
      emsStore: store,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.residual).toEqual({ filled: '1.75', remaining: null });
  });
});

describe('execution.oms.repairHedge tRPC', () => {
  it('repairs a failed hedge child through the injected store', async () => {
    const store = new InMemoryEmsOrderStore();
    seed(store, { clientOrderId: 'hedge-fail', state: 'REJECTED', execution: null });
    const caller = createExecutionRouter(
      new SealedHouseTenantRegistry(),
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      store,
    ).createCaller(hmacSigned());
    const out = await caller.execution.oms.repairHedge({
      parentClientOrderId: 'parent-1',
      clientOrderId: 'hedge-fail',
    });
    expect(out).toMatchObject({
      ok: true,
      repaired: true,
      parent: { parentClientOrderId: 'parent-1' },
      child: { clientOrderId: 'hedge-fail', outcome: 'repaired' },
      residual: { filled: null, remaining: null },
    });
  });
});
