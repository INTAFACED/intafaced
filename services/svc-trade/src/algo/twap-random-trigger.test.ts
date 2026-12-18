import { describe, expect, it, vi } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { TwapEngine, type TwapEngineOptions, type TwapEnginePorts } from './twap-engine.js';
import type { TwapParent } from './types.js';
import type { AlgoQuotedMark, CreateTwapInput } from './types.js';

const LOT = parseAmount('0.0001');
const MARKET = '11111111-1111-1111-1111-111111111111';
const USER = '22222222-2222-2222-2222-222222222222';

function makeEngine(markPrice: { value: string | null; stale?: boolean }, options: TwapEngineOptions = {}) {
  let t = 1_700_000_000_000;
  const placed: number[] = [];
  const ports: TwapEnginePorts = {
    now: () => new Date(t),
    randomId: () => `id-${placed.length}-${t}`,
    placeChild: async (req) => {
      placed.push(req.sliceIndex);
      return { orderId: `order-${req.sliceIndex}` };
    },
    cancelChild: async () => {},
    bestOpposingPrice: async () => parseAmount('50'),
    markFor: async (marketId): Promise<AlgoQuotedMark | null> =>
      markPrice.value === null
        ? null
        : { marketId, price: parseAmount(markPrice.value), asOf: new Date(markPrice.stale ? t - 3_600_000 : t), quality: 'mid' },
  };
  return { engine: new TwapEngine(ports, options), placed, advance: (ms: number) => (t += ms), now: () => new Date(t) };
}

const input = (over: Partial<CreateTwapInput> = {}): CreateTwapInput => ({
  marketId: MARKET,
  symbol: 'BTC/USDT',
  side: 'buy',
  totalQty: parseAmount('0.003'),
  durationMs: 300_000,
  sliceIntervalMs: 30_000,
  limitPrice: null,
  subAccountId: null,
  clientAlgoId: 'trigger-fixture',
  ...over,
});

describe('a waiting schedule ends, and its saves land in order', () => {
  it('a slow first save cannot be overtaken by a later one for the same schedule', async () => {
    const stored: TwapParent[] = [];
    let release: () => void = () => {};
    let markEntered: () => void = () => {};
    const firstEntered = new Promise<void>((resolve) => (markEntered = resolve));
    const firstSave = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    const { engine, advance } = makeEngine(
      { value: '100' },
      {
        onChange: async (parent) => {
          calls += 1;
          if (calls === 1) {
            markEntered();
            await firstSave;
          }
          stored.push(parent);
        },
      },
    );
    const parent = engine.create(USER, input({ triggerPrice: parseAmount('100'), triggerAbove: true }), LOT);
    advance(1_000);
    const ticking = engine.tick(parent.id);
    await firstEntered;
    await vi.waitFor(() => {
      expect(engine.get(parent.id)?.triggeredAt).not.toBeNull();
    });
    engine.pause(USER, parent.id);
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(stored).toHaveLength(0);
    release();
    await ticking;
    await engine.whenSaved(parent.id);
    expect(stored.length).toBeGreaterThan(1);
    expect(stored.at(-1)!.status).toBe('paused');
    expect(stored.at(-1)!.triggeredAt).not.toBeNull();
  });
});
