import { afterAll, describe, expect, it, vi } from 'vitest';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { InMemoryEmsOrderStore } from './oms-ems-store.js';
import { runTcaRun, type TcaBenchmarkResult } from './oms-tca.js';

const recipeCalls = vi.hoisted(() => [] as string[]);
const recorded = vi.hoisted(
  () =>
    (real: Record<string, unknown>, only?: ReadonlySet<string>): Record<string, unknown> =>
      Object.fromEntries(
        Object.entries(real).map(([name, value]) => {
          if (typeof value !== 'function' || (only && !only.has(name))) return [name, value];
          const fn = value as (...args: unknown[]) => unknown;
          return [
            name,
            function (this: unknown, ...args: unknown[]) {
              recipeCalls.push(name);
              return new.target ? Reflect.construct(fn, args, new.target) : fn.apply(this, args);
            },
          ];
        }),
      ),
);
vi.mock('@intafaced/ledger-client/recipes', async (importOriginal) => recorded(await importOriginal<Record<string, unknown>>()));
vi.mock('@intafaced/ledger-client', async (importOriginal) => {
  const recipes = await vi.importActual<Record<string, unknown>>('@intafaced/ledger-client/recipes');
  return recorded(await importOriginal<Record<string, unknown>>(), new Set(Object.keys(recipes)));
});

const postSpy = vi.spyOn(MemoryLedger.prototype, 'post');
afterAll(() => {
  expect(postSpy).not.toHaveBeenCalled();
  expect(recipeCalls).toEqual([]);
  postSpy.mockRestore();
});

function recordFill(
  store: InMemoryEmsOrderStore,
  over: { clientOrderId?: string; parent?: string; price?: string; amount?: string; fee?: string; feeAsset?: string } = {},
) {
  store.record({
    clientOrderId: over.clientOrderId ?? 'child-1',
    parentClientOrderId: over.parent ?? 'parent-1',
    executionGroupId: 'group-1',
    childOrderId: 'child-1',
    venueId: 'street',
    symbol: 'BTC/USDT',
    side: 'buy',
    execution: {
      venueId: 'street',
      venueOrderId: 'v-1',
      filledAmount: parseAmount(over.amount ?? '1'),
      averagePrice: parseAmount(over.price ?? '101'),
      feeAmount: parseAmount(over.fee ?? '0.1'),
      feeAsset: over.feeAsset ?? 'USDT',
      status: 'filled',
      executedAt: new Date('2026-08-24T12:00:00.000Z'),
    },
    state: 'ACKNOWLEDGED',
    recordedAtMs: 1,
  });
}

function bench(run: { benchmarks: readonly TcaBenchmarkResult[] }, cls: TcaBenchmarkResult['class']) {
  return run.benchmarks.find((row) => row.class === cls);
}

describe('runTcaRun', () => {
  it('does not produce an available fill VWAP from a zero or negative average price', () => {
    const zeroOnly = new InMemoryEmsOrderStore();
    recordFill(zeroOnly, { clientOrderId: 'zero-px', parent: 'parent-zero', price: '0', amount: '2' });
    const zeroResult = runTcaRun({ parentClientOrderId: 'parent-zero', emsStore: zeroOnly });
    expect(zeroResult.ok).toBe(true);
    if (!zeroResult.ok) return;
    expect(zeroResult.run.realized).toMatchObject({ status: 'UNAVAILABLE', gap: 'no_fill_evidence' });

    const negativeOnly = new InMemoryEmsOrderStore();
    recordFill(negativeOnly, { clientOrderId: 'neg-px', parent: 'parent-neg', price: '-1.5', amount: '2' });
    const negativeResult = runTcaRun({ parentClientOrderId: 'parent-neg', emsStore: negativeOnly });
    expect(negativeResult.ok).toBe(true);
    if (!negativeResult.ok) return;
    expect(negativeResult.run.realized).toMatchObject({ status: 'UNAVAILABLE', gap: 'no_fill_evidence' });

    const mixed = new InMemoryEmsOrderStore();
    recordFill(mixed, { clientOrderId: 'good-a', parent: 'parent-mix', price: '100', amount: '2' });
    recordFill(mixed, { clientOrderId: 'good-b', parent: 'parent-mix', price: '110', amount: '2' });
    recordFill(mixed, { clientOrderId: 'zero-px', parent: 'parent-mix', price: '0', amount: '3' });
    recordFill(mixed, { clientOrderId: 'neg-px', parent: 'parent-mix', price: '-1.5', amount: '4' });
    recordFill(mixed, { clientOrderId: 'zero-amt', parent: 'parent-mix', price: '200', amount: '0' });
    recordFill(mixed, { clientOrderId: 'neg-amt', parent: 'parent-mix', price: '200', amount: '-1' });
    const mixedResult = runTcaRun({ parentClientOrderId: 'parent-mix', emsStore: mixed });
    expect(mixedResult.ok).toBe(true);
    if (!mixedResult.ok) return;
    expect(mixedResult.run.realized).toMatchObject({ status: 'AVAILABLE', fillVwap: '105' });
  });

  it('does not produce an available interval benchmark from a zero or negative print price', () => {
    const emsStore = new InMemoryEmsOrderStore();
    recordFill(emsStore, { parent: 'parent-interval' });

    const zeroVwap = runTcaRun({
      parentClientOrderId: 'parent-interval',
      emsStore,
      observations: [
        {
          class: 'interval_vwap',
          source: 'desk.prints',
          licensed: true,
          prints: [{ price: '0', amount: '2' }],
        },
      ],
    });
    expect(zeroVwap.ok).toBe(true);
    if (!zeroVwap.ok) return;
    expect(bench(zeroVwap.run, 'interval_vwap')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_prints' });

    const negativeVwap = runTcaRun({
      parentClientOrderId: 'parent-interval',
      emsStore,
      observations: [
        {
          class: 'interval_vwap',
          source: 'desk.prints',
          licensed: true,
          prints: [{ price: '-1.5', amount: '2' }],
        },
      ],
    });
    expect(negativeVwap.ok).toBe(true);
    if (!negativeVwap.ok) return;
    expect(bench(negativeVwap.run, 'interval_vwap')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_prints' });

    const mixedVwap = runTcaRun({
      parentClientOrderId: 'parent-interval',
      emsStore,
      observations: [
        {
          class: 'interval_vwap',
          source: 'desk.prints',
          licensed: true,
          prints: [
            { price: '100', amount: '2' },
            { price: '110', amount: '2' },
            { price: '0', amount: '3' },
            { price: '-1.5', amount: '4' },
            { price: '200', amount: '0' },
            { price: '200', amount: '-1' },
          ],
        },
      ],
    });
    expect(mixedVwap.ok).toBe(true);
    if (!mixedVwap.ok) return;
    expect(bench(mixedVwap.run, 'interval_vwap')).toMatchObject({ status: 'AVAILABLE', price: '105' });

    const windowFrom = '2026-08-24T12:00:00.000Z';
    const windowTo = '2026-08-24T12:00:04.000Z';
    const zeroTwap = runTcaRun({
      parentClientOrderId: 'parent-interval',
      emsStore,
      observations: [
        {
          class: 'interval_twap',
          source: 'desk.prints',
          licensed: true,
          windowFrom,
          windowTo,
          prints: [{ price: '0', amount: '2', at: windowFrom }],
        },
      ],
    });
    expect(zeroTwap.ok).toBe(true);
    if (!zeroTwap.ok) return;
    expect(bench(zeroTwap.run, 'interval_twap')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_prints' });

    const negativeTwap = runTcaRun({
      parentClientOrderId: 'parent-interval',
      emsStore,
      observations: [
        {
          class: 'interval_twap',
          source: 'desk.prints',
          licensed: true,
          windowFrom,
          windowTo,
          prints: [{ price: '-1.5', amount: '2', at: windowFrom }],
        },
      ],
    });
    expect(negativeTwap.ok).toBe(true);
    if (!negativeTwap.ok) return;
    expect(bench(negativeTwap.run, 'interval_twap')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_prints' });

    const mixedTwap = runTcaRun({
      parentClientOrderId: 'parent-interval',
      emsStore,
      observations: [
        {
          class: 'interval_twap',
          source: 'desk.prints',
          licensed: true,
          windowFrom,
          windowTo,
          prints: [
            { price: '100', amount: '2', at: '2026-08-24T12:00:00.000Z' },
            { price: '0', amount: '3', at: '2026-08-24T12:00:01.000Z' },
            { price: '-1.5', amount: '4', at: '2026-08-24T12:00:02.000Z' },
            { price: '110', amount: '1', at: '2026-08-24T12:00:03.000Z' },
          ],
        },
      ],
    });
    expect(mixedTwap.ok).toBe(true);
    if (!mixedTwap.ok) return;
    expect(bench(mixedTwap.run, 'interval_twap')).toMatchObject({ status: 'AVAILABLE', price: '105' });
  });

  it('does not produce an available quoted spread from a zero or negative bid or ask', () => {
    const emsStore = new InMemoryEmsOrderStore();
    recordFill(emsStore, { parent: 'parent-spread' });

    const quoted = (bid: string, ask: string) =>
      runTcaRun({
        parentClientOrderId: 'parent-spread',
        emsStore,
        observations: [
          {
            class: 'quoted_spread',
            source: 'desk.book',
            licensed: true,
            bid,
            ask,
          },
        ],
      });

    const zeroBid = quoted('0', '2');
    expect(zeroBid.ok).toBe(true);
    if (!zeroBid.ok) return;
    expect(bench(zeroBid.run, 'quoted_spread')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_book' });

    const negativeBid = quoted('-1', '3');
    expect(negativeBid.ok).toBe(true);
    if (!negativeBid.ok) return;
    expect(bench(negativeBid.run, 'quoted_spread')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_book' });

    const zeroAsk = quoted('100', '0');
    expect(zeroAsk.ok).toBe(true);
    if (!zeroAsk.ok) return;
    expect(bench(zeroAsk.run, 'quoted_spread')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_book' });

    const negativeAsk = quoted('100', '-1');
    expect(negativeAsk.ok).toBe(true);
    if (!negativeAsk.ok) return;
    expect(bench(negativeAsk.run, 'quoted_spread')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_book' });

    const bothNegative = quoted('-5', '-1');
    expect(bothNegative.ok).toBe(true);
    if (!bothNegative.ok) return;
    expect(bench(bothNegative.run, 'quoted_spread')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_book' });

    const negativeBidZeroAsk = quoted('-1', '0');
    expect(negativeBidZeroAsk.ok).toBe(true);
    if (!negativeBidZeroAsk.ok) return;
    expect(bench(negativeBidZeroAsk.run, 'quoted_spread')).toMatchObject({ status: 'UNAVAILABLE', gap: 'missing_book' });

    const positive = quoted('100.25', '102.5');
    expect(positive.ok).toBe(true);
    if (!positive.ok) return;
    expect(bench(positive.run, 'quoted_spread')).toMatchObject({ status: 'AVAILABLE', price: '2.25', units: 'spread' });
  });
});
