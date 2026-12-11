import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import { acceptableForAlgo } from './mark-gate.js';
import { TwapEngine, type TwapEnginePorts } from './twap-engine.js';
import { MemoryTwapParentStore, type TwapParentRecord } from './parent-store.js';
import { persistAlgoMutation } from './hydrate-on-mutate.js';
import type { AlgoQuotedMark, CreateTwapInput } from './types.js';

const LOT = parseAmount('0.001');
const MARKET = '11111111-1111-1111-1111-111111111111';
const USER = '22222222-2222-2222-2222-222222222222';

function baseInput(over: Partial<CreateTwapInput> = {}): CreateTwapInput {
  return {
    marketId: MARKET,
    symbol: 'BTC/USDT',
    side: 'buy',
    totalQty: parseAmount('0.010'),
    durationMs: 10_000,
    sliceIntervalMs: 2_000,
    limitPrice: parseAmount('100'),
    subAccountId: null,
    clientAlgoId: 'fixture-algo',
    ...over,
  };
}

function makePorts(over: Partial<TwapEnginePorts> = {}): TwapEnginePorts & {
  placed: string[];
  cancelled: string[];
  advance: (ms: number) => void;
} {
  const placed: string[] = [];
  const cancelled: string[] = [];
  let t = 1_700_000_000_000;
  const base: TwapEnginePorts = {
    now: () => new Date(t),
    randomId: () => `id-${placed.length}-${cancelled.length}-${t}`,
    placeChild: async (req) => {
      placed.push(req.clientOrderId);
      return { orderId: `order-${req.sliceIndex}` };
    },
    cancelChild: async (orderId) => {
      cancelled.push(orderId);
    },
    bestOpposingPrice: async () => parseAmount('50'),
    markFor: async (marketId): Promise<AlgoQuotedMark | null> => ({
      marketId,
      price: parseAmount('50'),
      asOf: new Date(t),
      quality: 'mid',
    }),
  };
  const ports = {
    ...base,
    ...over,
    placed,
    cancelled,
    advance: (ms: number) => {
      t += ms;
    },
  };
  if (!over.now) ports.now = () => new Date(t);
  if (!over.markFor) {
    ports.markFor = async (marketId): Promise<AlgoQuotedMark | null> => ({
      marketId,
      price: parseAmount('50'),
      asOf: new Date(t),
      quality: 'mid',
    });
  }
  return ports;
}


describe('mark-gate (prices.ts vocabulary)', () => {

  it('refuses invalid mark and current timestamps while accepting a finite current mark', () => {
    const now = new Date('2026-08-07T12:00:00Z');
    const mark = { marketId: MARKET, price: parseAmount('1'), asOf: now, quality: 'mid' as const };
    expect(acceptableForAlgo({ ...mark, asOf: new Date(Number.NaN) }, now)).toMatchObject({
      ok: false,
      code: 'trade.algo_mark_unusable',
    });
    expect(acceptableForAlgo(mark, new Date(Number.NaN))).toMatchObject({ ok: false, code: 'trade.algo_mark_unusable' });
    expect(acceptableForAlgo(mark, now)).toEqual({ ok: true });
  });

});




describe('TwapEngine — tickAll isolation (W4 C2)', () => {
  it('one parent throw does not starve the next active parent', async () => {
    let n = 0;
    const ports = makePorts({
      randomId: () => {
        n += 1;
        return `algo-${n}`;
      },
      markFor: async (marketId) => {
        if (marketId === 'm-bad') throw new Error('mark feed down');
        return {
          marketId,
          price: parseAmount('50'),
          asOf: new Date(1_700_000_000_000),
          quality: 'mid' as const,
        };
      },
    });
    const engine = new TwapEngine(ports);
    engine.create(
      USER,
      baseInput({
        totalQty: parseAmount('0.004'),
        durationMs: 8_000,
        sliceIntervalMs: 2_000,
        marketId: 'm-bad',
        symbol: 'BAD/USDT',
        clientAlgoId: 'bad',
      }),
      LOT,
    );
    const good = engine.create(
      USER,
      baseInput({
        totalQty: parseAmount('0.004'),
        durationMs: 8_000,
        sliceIntervalMs: 2_000,
        marketId: 'm-good',
        symbol: 'GOOD/USDT',
        clientAlgoId: 'good',
      }),
      LOT,
    );
    const reports = await engine.tickAll();
    expect(engine.get(good.id)!.children).toHaveLength(1);
    expect(ports.placed.length).toBe(1);
    expect(reports.map((r) => r.result.kind)).toEqual(['failed', 'placed']);
    expect(reports[1]!.id).toBe(good.id);
  });

  it("a halted symbol's parent answers paused_by_platform in the pass and places nothing, even when its slice is due", async () => {
    const ports = makePorts({ platformHalted: async (parent) => parent.symbol === 'ETH/USDT' });
    const engine = new TwapEngine(ports);
    const parent = engine.create(
      USER,
      baseInput({ totalQty: parseAmount('0.004'), durationMs: 8_000, sliceIntervalMs: 2_000, symbol: 'ETH/USDT' }),
      LOT,
    );
    ports.advance(10_000);
    const reports = await engine.tickAll();
    expect(reports).toEqual([{ id: parent.id, result: { kind: 'idle', reason: 'paused_by_platform' } }]);
    expect(ports.placed).toEqual([]);
    expect(engine.get(parent.id)!.status).toBe('active');
  });
});



describe('TwapEngine: a slow queued save never leaves the store behind the engine', () => {
  async function run(over: Partial<TwapEnginePorts> = {}) {
    const ports = makePorts(over);
    const store = new MemoryTwapParentStore(() => true);
    let queued = 0;
    const onChange = async (parent: TwapParentRecord['parent'], plan: TwapParentRecord['plan']) => {
      queued += 1;
      if (queued === 1) await new Promise((r) => setTimeout(r, 30));
      if (queued === 2) throw new Error('db blip');
      await store.save({ parent, plan });
    };
    const engine = new TwapEngine(ports, { onChange });
    const { parent, plan } = engine.prepare(USER, baseInput(), LOT);
    await store.save({ parent, plan });
    engine.hydrate(parent, plan);
    const tickAlgo = async () => {
      const r = await engine.tick(parent.id);
      const live = engine.get(parent.id);
      if (live) await persistAlgoMutation(engine, store, live);
      return r;
    };
    const first = await tickAlgo();
    ports.advance(2_000);
    const second = await tickAlgo();
    await engine.whenSaved(parent.id);
    await new Promise((r) => setTimeout(r, 50));
    return { first, second, engine: engine.get(parent.id)!, stored: (await store.load(parent.id))!.parent };
  }

  it('a placed slice', async () => {
    const { first, second, engine, stored } = await run();
    expect([first.kind, second.kind]).toEqual(['placed', 'placed']);
    expect(engine.nextSliceIndex).toBe(2);
    expect(stored.nextSliceIndex).toBe(engine.nextSliceIndex);
    expect(stored.children).toHaveLength(engine.children.length);
  });

  it('a missed slice', async () => {
    const { first, second, engine, stored } = await run({ bestOpposingPrice: async () => null });
    expect([first.kind, second.kind]).toEqual(['miss', 'miss']);
    expect(engine.nextSliceIndex).toBe(2);
    expect(stored.nextSliceIndex).toBe(engine.nextSliceIndex);
    expect(stored.misses).toHaveLength(engine.misses.length);
  });
});
