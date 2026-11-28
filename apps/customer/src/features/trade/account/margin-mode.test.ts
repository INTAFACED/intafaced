import { describe, expect, it, vi } from 'vitest';
import { crossSwitchRefusal, crossTargets, readCrossPlan } from './margin-mode';

const tiers = { known: true as const, value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025' }] };

describe('crossSwitchRefusal (J-derivatives-25 #5)', () => {
  it('refuses while the venue publishes no cross tiers, whether it says so or reports none', () => {
    expect(crossSwitchRefusal({ marginMode: 'isolated', crossTiers: { known: false } })).toBe('tiers_unpublished');
    expect(crossSwitchRefusal({ marginMode: 'isolated' })).toBe('tiers_unpublished');
  });
  it('refuses with no mode from the venue, and an account already in cross', () => {
    expect(crossSwitchRefusal({ crossTiers: tiers })).toBe('mode_unknown');
    expect(crossSwitchRefusal({ marginMode: 'cross', crossTiers: tiers })).toBe('already');
  });
  it('lists nothing blocking for an isolated account once the venue publishes its tiers', () => {
    expect(crossSwitchRefusal({ marginMode: 'isolated', crossTiers: tiers })).toBeNull();
  });
});

describe('crossTargets (J-derivatives-25 #6)', () => {
  const perp = (symbol: string, marginModes: ('isolated' | 'cross')[]) => ({ symbol, kind: 'perpetual' as const, marginModes });
  it("sets each perpetual the venue offers in cross, at the person's own leverage, or 1x where they hold none", () => {
    const markets = [perp('XCRS-PERP', ['cross']), perp('BTC-PERP', ['isolated', 'cross']), perp('XEXA-PERP', ['isolated'])];
    const settings = new Map([['BTC-PERP', { leverageBps: 50_000, marginMode: 'isolated' as const }]]);
    expect(crossTargets(markets, settings)).toEqual([
      { symbol: 'XCRS-PERP', leverageBps: 10_000 },
      { symbol: 'BTC-PERP', leverageBps: 50_000 },
    ]);
  });
  it('leaves spot, isolated-only markets and markets already in cross alone; none left is an empty list', () => {
    const markets = [
      { symbol: 'BTC-USDC', kind: 'spot' as const, marginModes: [] },
      perp('XEXA-PERP', ['isolated']),
      perp('XCRS-PERP', ['cross']),
    ];
    const settings = new Map([['XCRS-PERP', { leverageBps: 200_000, marginMode: 'cross' as const }]]);
    expect(crossTargets(markets, settings)).toEqual([]);
  });
});

describe('readCrossPlan (J-derivatives-25 #6, #11341)', () => {
  const perp = (symbol: string) => ({ symbol, kind: 'perpetual' as const, marginModes: ['cross' as const] });
  const answered = <T>(value: T) => Promise.resolve({ ok: true as const, data: { asOf: '2026-11-29T00:00:00.000Z', value } });
  // A venue that never answers until the caller's signal stops the read, as the app's REST client does.
  const never = (signal?: AbortSignal) =>
    new Promise<{ ok: false; message: string }>((resolve) =>
      signal?.addEventListener('abort', () => resolve({ ok: false, message: 'stopped' })),
    );

  it("reads every market's setting at once, under one signal, and sets each", async () => {
    const asked: { symbol: string; signal?: AbortSignal }[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const plan = readCrossPlan(
      {
        markets: () => answered([perp('BTC-PERP'), perp('XCRS-PERP')]),
        leverage: async (_owner, symbol, signal) => {
          asked.push({ symbol, signal });
          await held;
          return answered(symbol === 'BTC-PERP' ? { leverageBps: 50_000, marginMode: 'isolated' as const } : null);
        },
      },
      { owner: '0xabc', deadlineMs: 10_000, timedOut: 'no answer in time' },
    );
    await vi.waitFor(() => expect(asked.map((a) => a.symbol)).toEqual(['BTC-PERP', 'XCRS-PERP']));
    expect(asked[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(asked[1]?.signal).toBe(asked[0]?.signal);
    release();
    await expect(plan).resolves.toEqual({
      at: 'ready',
      targets: [
        { symbol: 'BTC-PERP', leverageBps: 50_000 },
        { symbol: 'XCRS-PERP', leverageBps: 10_000 },
      ],
    });
  });

  it('refuses naming the deadline when the venue is still silent when it passes, and stops every read', async () => {
    vi.useFakeTimers();
    try {
      const signals: (AbortSignal | undefined)[] = [];
      const plan = readCrossPlan(
        {
          markets: () => answered([perp('BTC-PERP'), perp('XCRS-PERP')]),
          leverage: (_owner, _symbol, signal) => {
            signals.push(signal);
            return never(signal);
          },
        },
        { owner: '0xabc', deadlineMs: 10_000, timedOut: 'no answer in time' },
      );
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(plan).resolves.toEqual({ at: 'failed', detail: 'no answer in time' });
      expect(signals).toHaveLength(2);
      expect(signals.every((s) => s?.aborted)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses under the same deadline when the market list itself never comes', async () => {
    vi.useFakeTimers();
    try {
      const plan = readCrossPlan(
        { markets: (signal) => never(signal), leverage: () => answered(null) },
        { owner: '0xabc', deadlineMs: 10_000, timedOut: 'no answer in time' },
      );
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(plan).resolves.toEqual({ at: 'failed', detail: 'no answer in time' });
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses with the venue's own words when one read is refused", async () => {
    const plan = await readCrossPlan(
      {
        markets: () => answered([perp('BTC-PERP'), perp('XCRS-PERP')]),
        leverage: (_owner, symbol) => (symbol === 'XCRS-PERP' ? Promise.resolve({ ok: false, message: 'venue refused' }) : answered(null)),
      },
      { owner: '0xabc', deadlineMs: 10_000, timedOut: 'no answer in time' },
    );
    expect(plan).toEqual({ at: 'failed', detail: 'venue refused' });
  });

  it("stops without an answer when the person's own signal is stopped first", async () => {
    const stop = new AbortController();
    const plan = readCrossPlan(
      { markets: (signal) => never(signal), leverage: () => answered(null) },
      { owner: '0xabc', deadlineMs: 10_000, timedOut: 'no answer in time', signal: stop.signal },
    );
    stop.abort();
    await expect(plan).resolves.toEqual({ at: 'stopped' });
  });
});
