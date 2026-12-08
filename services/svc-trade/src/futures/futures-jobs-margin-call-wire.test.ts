/**
 * The live futures jobs hand the liquidation tick the durable margin-call notifier over the SQL store, and expose the
 * same store to the REST door, whether the jobs run or not. Each wiring part keeps its real code; every call is recorded.
 */
import { describe, expect, it, vi } from 'vitest';
import * as transport from './margin-call-transport.js';
import * as tick from './liquidation-tick.js';
import { runEveryFuturesJobOnce } from './testing/futures-jobs-run.js';

vi.mock('./margin-call-transport.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./margin-call-transport.js')>();
  return {
    ...real,
    sqlMarginCallStore: vi.fn(real.sqlMarginCallStore),
    durableMarginCallNotifier: vi.fn(real.durableMarginCallNotifier),
  };
});
vi.mock('./liquidation-tick.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./liquidation-tick.js')>();
  return { ...real, runLiquidationTick: vi.fn(real.runLiquidationTick) };
});

describe('futures jobs: the liquidation tick notifies through the durable margin-call transport', () => {
  it('the tick is handed durableMarginCallNotifier over sqlMarginCallStore, the same store the handle exposes', async () => {
    const store = vi.mocked(transport.sqlMarginCallStore);
    const durable = vi.mocked(transport.durableMarginCallNotifier);
    const liq = vi.mocked(tick.runLiquidationTick);
    store.mockClear();
    durable.mockClear();
    liq.mockClear();
    const run = await runEveryFuturesJobOnce();
    expect(run.ran).toContain('futures.liquidation');
    expect(store).toHaveBeenCalledTimes(1);
    expect(durable).toHaveBeenCalledTimes(1);
    expect(durable.mock.calls[0]![0]).toBe(store.mock.results[0]!.value);
    expect(run.handle.marginCalls).toBe(store.mock.results[0]!.value);
    expect(liq).toHaveBeenCalled();
    for (const [deps] of liq.mock.calls) expect(deps.notifyMarginCall).toBe(durable.mock.results[0]!.value);
  });

  it('with the jobs off, the store is still assembled and exposed for the REST door', async () => {
    const store = vi.mocked(transport.sqlMarginCallStore);
    store.mockClear();
    vi.mocked(tick.runLiquidationTick).mockClear();
    const run = await runEveryFuturesJobOnce({
      config: { enabled: false, liqIntervalMs: 1000, fundingIntervalMs: null, fundingMarketIds: [], fundingMaxAbsRate: null },
    });
    expect(store).toHaveBeenCalledTimes(1);
    expect(run.handle.marginCalls).toBe(store.mock.results[0]!.value);
    expect(tick.runLiquidationTick).not.toHaveBeenCalled();
  });
});
