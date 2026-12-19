import { describe, expect, it } from 'vitest';
import { parseAmount, ZERO } from '@intafaced/ledger-client';
import type { SubmitRequest, VenueExecution } from '@intafaced/venue-adapter';
import type { VenueOrder } from '@intafaced/venue-contracts';
import type { OmsCancelFn } from './oms-cancel.js';
import { InMemoryEmsOrderStore } from './oms-ems-store.js';
import { InMemoryAlgoPauseStore } from './oms-pause.js';
import {
  InMemoryApprovedAlgoParentStore,
  type ApprovedAlgoParent,
  type ApprovedAlgoParentStore,
  type RetainedAlgoSchedule,
} from './oms-start.js';
import { sliceLiveAlgoParent } from './oms-slice.js';
import { killLiveAlgoParent } from './oms-kill-parent.js';
import type { OmsSubmitFn } from './oms-trade-submit.js';

const SECRET = 'a-execution-oms-kill-parent-test-edge-secret';
const MATCHING_ORDER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OP = '33333333-3333-4333-8333-333333333333';
const ORIGINATOR = '55555555-5555-4555-8555-555555555555';
const now = new Date('2026-08-25T00:00:00.000Z');

function retainedTwap(): RetainedAlgoSchedule {
  return { durationMs: 60_000, sliceIntervalMs: 10_000, slicesPlanned: 6, participationBps: null };
}

function live(
  over: Partial<ApprovedAlgoParent> &
    Pick<ApprovedAlgoParent, 'parentClientOrderId' | 'kind'> & {
      schedule?: RetainedAlgoSchedule;
    },
): ApprovedAlgoParent {
  return {
    status: 'approved',
    startedAt: null,
    residual: { remaining: '10' },
    originator: ORIGINATOR,
    ...over,
    schedule: over.schedule ?? retainedTwap(),
  };
}

function venueOrder(over: Partial<VenueOrder> = {}): VenueOrder {
  return {
    venueId: 'street',
    venueOrderId: 'v-1',
    clientOrderId: 'child-1',
    symbol: 'BTC/USDT',
    side: 'buy',
    type: 'limit',
    price: parseAmount('100'),
    amount: parseAmount('1'),
    filled: ZERO,
    remaining: parseAmount('1'),
    averagePrice: null,
    status: 'canceled',
    feePaid: ZERO,
    feeAsset: 'USDT',
    createdAt: now,
    observedAt: now,
    ...over,
  };
}

class FakeCancel {
  readonly calls: { symbol: string; clientOrderId: string }[] = [];
  constructor(
    private readonly next: VenueOrder | Error,
    readonly id = 'street',
  ) {}
  fn: OmsCancelFn = async (symbol, clientOrderId) => {
    this.calls.push({ symbol, clientOrderId });
    if (this.next instanceof Error) throw this.next;
    return this.next;
  };
}

function seedAck(
  store: InMemoryEmsOrderStore,
  over: {
    clientOrderId?: string;
    parentClientOrderId?: string;
    executionGroupId?: string;
    venueId?: string;
    state?: 'ACKNOWLEDGED' | 'REJECTED' | 'UNWIRED' | 'SUBMIT_UNKNOWN' | 'OUTCOME_UNKNOWN';
  } = {},
) {
  store.record({
    clientOrderId: over.clientOrderId ?? 'child-1',
    parentClientOrderId: over.parentClientOrderId ?? 'parent-twap',
    executionGroupId: over.executionGroupId ?? 'parent-twap',
    childOrderId: over.clientOrderId ?? 'child-1',
    legIndex: 0,
    venueId: over.venueId ?? 'street',
    symbol: 'BTC/USDT',
    side: 'buy',
    execution: null,
    state: over.state ?? 'ACKNOWLEDGED',
    reconciliationKey: null,
  });
}

function ack(req: SubmitRequest): VenueExecution {
  return {
    venueId: 'street',
    venueOrderId: 'v-kill-parent-1',
    filledAmount: req.amount,
    averagePrice: req.limitPrice,
    feeAmount: ZERO,
    feeAsset: 'USDT',
    status: 'filled',
    executedAt: new Date('2026-08-25T00:00:00.000Z'),
  };
}

function trackingSubmit(): { calls: SubmitRequest[]; submit: OmsSubmitFn } {
  const calls: SubmitRequest[] = [];
  return {
    calls,
    submit: async (req) => {
      calls.push(req);
      return ack(req);
    },
  };
}

function matchingFetch(status: number, body: unknown): typeof fetch {
  return async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
}

function runningOwnedParent(street: FakeCancel) {
  const parentStore = new InMemoryApprovedAlgoParentStore();
  parentStore.seed(
    live({
      parentClientOrderId: 'parent-twap',
      kind: 'twap',
      status: 'running',
      startedAt: '2026-08-25T00:00:00.000Z',
      executionOwner: OP,
    }),
  );
  const emsStore = new InMemoryEmsOrderStore();
  seedAck(emsStore);
  const pauseStore = new InMemoryAlgoPauseStore();
  return { parentStore, emsStore, pauseStore, street };
}

async function expectPausedParentTakesNoSlice(parentStore: InMemoryApprovedAlgoParentStore, pauseStore: InMemoryAlgoPauseStore) {
  const streetSubmit = trackingSubmit();
  expect(
    await sliceLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      amount: '0.5',
      venueId: 'street',
      symbol: 'BTC/USDT',
      side: 'buy',
      limitPrice: '100',
      parentCap: '100',
      parentStore,
      pauseStore,
      submit: streetSubmit.submit,
    }),
  ).toMatchObject({ ok: false, reason: 'algo_paused' });
  expect(streetSubmit.calls).toEqual([]);
  expect(parentStore.get('parent-twap')?.status).toBe('running');
}

function stubStore(over: Partial<ApprovedAlgoParentStore> = {}): ApprovedAlgoParentStore {
  return {
    get: () => null,
    approve: (parent) => parent,
    start: () => null,
    stop: () => null,
    undeploy: () => null,
    expire: () => null,
    ...over,
  };
}

describe('killLiveAlgoParent', () => {
  it('refused matching cancel still cancels street children and pauses the running parent', async () => {
    const street = new FakeCancel(venueOrder());
    const { parentStore, emsStore, pauseStore } = runningOwnedParent(street);
    const out = await killLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      operatorId: OP,
      parentStore,
      pauseStore,
      emsStore,
      cancelByVenue: { street: street.fn },
      matchingUrl: '',
      internalServiceSecret: SECRET,
      matchingChildren: [{ marketId: 'BTC-USDT', orderId: MATCHING_ORDER }],
    });
    expect(out).toMatchObject({ ok: false, reason: 'matching_unconfigured' });
    expect(street.calls).toEqual([{ symbol: 'BTC/USDT', clientOrderId: 'child-1' }]);
    expect(pauseStore.isPaused({ parentClientOrderId: 'parent-twap' })).toBe(true);
    await expectPausedParentTakesNoSlice(parentStore, pauseStore);
  });

  it('unconfirmed matching cancel keeps the street fill and pauses the running parent', async () => {
    const street = new FakeCancel(
      venueOrder({
        filled: parseAmount('1.25'),
        remaining: parseAmount('0.75'),
        status: 'canceled',
      }),
    );
    const { parentStore, emsStore, pauseStore } = runningOwnedParent(street);
    const out = await killLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      operatorId: OP,
      parentStore,
      pauseStore,
      emsStore,
      cancelByVenue: { street: street.fn },
      matchingUrl: 'http://matching.test',
      internalServiceSecret: SECRET,
      matchingChildren: [{ marketId: 'BTC-USDT', orderId: MATCHING_ORDER }],
      fetch: matchingFetch(404, { cancelled: false }),
    });
    expect(out).toMatchObject({ ok: true, killed: false });
    if (!out.ok) return;
    expect(out.residual).toEqual({ filled: '1.25', remaining: '0.75' });
    expect(out.residual).not.toEqual({ filled: '0', remaining: null });
    expect(typeof out.residual.filled).toBe('string');
    expect(typeof out.residual.remaining).toBe('string');
    expect(street.calls).toEqual([{ symbol: 'BTC/USDT', clientOrderId: 'child-1' }]);
    expect(out.children).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ clientOrderId: MATCHING_ORDER, outcome: 'unknown', reason: 'matching_unknown' }),
        { clientOrderId: 'child-1', venueId: 'street', outcome: 'stopped', status: 'canceled' },
      ]),
    );
    expect(pauseStore.isPaused({ parentClientOrderId: 'parent-twap' })).toBe(true);
    await expectPausedParentTakesNoSlice(parentStore, pauseStore);
  });

  it('unconfirmed matching cancel leaves an unknown street fill unknown', async () => {
    const street = new FakeCancel(new Error('venue 503'));
    const { parentStore, emsStore, pauseStore } = runningOwnedParent(street);
    const out = await killLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      operatorId: OP,
      parentStore,
      pauseStore,
      emsStore,
      cancelByVenue: { street: street.fn },
      matchingUrl: 'http://matching.test',
      internalServiceSecret: SECRET,
      matchingChildren: [{ marketId: 'BTC-USDT', orderId: MATCHING_ORDER }],
      fetch: matchingFetch(404, { cancelled: false }),
    });
    expect(out).toMatchObject({ ok: true, killed: false });
    if (!out.ok) return;
    expect(out.residual.remaining).toBeNull();
    expect(out.residual.filled).toBeNull();
    expect(out.residual.filled).not.toBe('0');
    expect(typeof out.residual.filled).not.toBe('number');
    expect(street.calls).toEqual([{ symbol: 'BTC/USDT', clientOrderId: 'child-1' }]);
    expect(pauseStore.isPaused({ parentClientOrderId: 'parent-twap' })).toBe(true);
    await expectPausedParentTakesNoSlice(parentStore, pauseStore);
  });

  it('confirmed matching kill still cancels street children and pauses', async () => {
    const street = new FakeCancel(
      venueOrder({
        filled: parseAmount('1.25'),
        remaining: parseAmount('0.75'),
        status: 'canceled',
      }),
    );
    const { parentStore, emsStore, pauseStore } = runningOwnedParent(street);
    const out = await killLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      operatorId: OP,
      parentStore,
      pauseStore,
      emsStore,
      cancelByVenue: { street: street.fn },
      matchingUrl: 'http://matching.test',
      internalServiceSecret: SECRET,
      matchingChildren: [{ marketId: 'BTC-USDT', orderId: MATCHING_ORDER }],
      fetch: matchingFetch(200, { cancelled: true, sequence: 7 }),
    });
    expect(out).toMatchObject({
      ok: true,
      killed: true,
      residual: { filled: '1.25', remaining: '0.75' },
    });
    expect(street.calls).toEqual([{ symbol: 'BTC/USDT', clientOrderId: 'child-1' }]);
    expect(pauseStore.isPaused({ parentClientOrderId: 'parent-twap' })).toBe(true);
    expect(parentStore.get('parent-twap')?.status).toBe('stopped');
  });

  it('keeps a successful matching delete in the result beside the street child', async () => {
    const street = new FakeCancel(
      venueOrder({
        filled: parseAmount('1.25'),
        remaining: parseAmount('0.75'),
        status: 'canceled',
      }),
    );
    const { parentStore, emsStore, pauseStore } = runningOwnedParent(street);
    const out = await killLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      operatorId: OP,
      parentStore,
      pauseStore,
      emsStore,
      cancelByVenue: { street: street.fn },
      matchingUrl: 'http://matching.test',
      internalServiceSecret: SECRET,
      matchingChildren: [{ marketId: 'BTC-USDT', orderId: MATCHING_ORDER }],
      fetch: matchingFetch(200, { cancelled: true, sequence: 7 }),
    });
    expect(out).toMatchObject({
      ok: true,
      killed: true,
      residual: { filled: '1.25', remaining: '0.75' },
    });
    if (!out.ok) return;
    expect(typeof out.residual.filled).toBe('string');
    expect(typeof out.residual.remaining).toBe('string');
    expect(out.children).toEqual([
      { clientOrderId: MATCHING_ORDER, venueId: 'BTC-USDT', outcome: 'stopped', status: 'canceled' },
      { clientOrderId: 'child-1', venueId: 'street', outcome: 'stopped', status: 'canceled' },
    ]);
  });

  it('pauses the parent when book orders are gone and an EMS child is unknown', async () => {
    const street = new FakeCancel(new Error('venue 503'));
    const { parentStore, emsStore, pauseStore } = runningOwnedParent(street);
    const out = await killLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      operatorId: OP,
      parentStore,
      pauseStore,
      emsStore,
      cancelByVenue: { street: street.fn },
      matchingUrl: 'http://matching.test',
      internalServiceSecret: SECRET,
      matchingChildren: [{ marketId: 'BTC-USDT', orderId: MATCHING_ORDER }],
      fetch: matchingFetch(200, { cancelled: true, sequence: 7 }),
    });
    expect(out).toMatchObject({ ok: true, killed: false, residual: { filled: '0', remaining: null } });
    if (!out.ok) return;
    expect(typeof out.residual.filled).toBe('string');
    expect(out.children).toEqual([
      { clientOrderId: MATCHING_ORDER, venueId: 'BTC-USDT', outcome: 'stopped', status: 'canceled' },
      { clientOrderId: 'child-1', venueId: 'street', outcome: 'unknown', reason: 'cancel_failed' },
    ]);
    expect(pauseStore.isPaused({ parentClientOrderId: 'parent-twap' })).toBe(true);
    expect(parentStore.get('parent-twap')?.status).toBe('running');
    await expectPausedParentTakesNoSlice(parentStore, pauseStore);
  });

  it('returns the canceled children when kill comes back null after the parent is paused', async () => {
    const street = new FakeCancel(venueOrder());
    const emsStore = new InMemoryEmsOrderStore();
    seedAck(emsStore);
    const pauseStore = new InMemoryAlgoPauseStore();
    const parentStore = stubStore({
      get: () =>
        live({
          parentClientOrderId: 'parent-twap',
          kind: 'twap',
          status: 'running',
          startedAt: '2026-08-25T00:00:00.000Z',
        }),
      kill: () => null,
    });
    const out = await killLiveAlgoParent({
      parentClientOrderId: 'parent-twap',
      operatorId: OP,
      parentStore,
      pauseStore,
      emsStore,
      cancelByVenue: { street: street.fn },
      matchingUrl: 'http://matching.test',
      internalServiceSecret: SECRET,
      matchingChildren: [{ marketId: 'BTC-USDT', orderId: MATCHING_ORDER }],
      fetch: matchingFetch(200, { cancelled: true, sequence: 7 }),
    });
    expect(pauseStore.isPaused({ parentClientOrderId: 'parent-twap' })).toBe(true);
    expect(street.calls).toEqual([{ symbol: 'BTC/USDT', clientOrderId: 'child-1' }]);
    expect(out).toMatchObject({
      ok: false,
      reason: 'not_live',
      detail: 'parent parent-twap could not be stopped',
      children: [
        { clientOrderId: MATCHING_ORDER, venueId: 'BTC-USDT', outcome: 'stopped', status: 'canceled' },
        { clientOrderId: 'child-1', venueId: 'street', outcome: 'stopped', status: 'canceled' },
      ],
    });
    if (out.ok || out.reason !== 'not_live') return;
    expect(out.children).toEqual([
      { clientOrderId: MATCHING_ORDER, venueId: 'BTC-USDT', outcome: 'stopped', status: 'canceled' },
      { clientOrderId: 'child-1', venueId: 'street', outcome: 'stopped', status: 'canceled' },
    ]);
  });
});
