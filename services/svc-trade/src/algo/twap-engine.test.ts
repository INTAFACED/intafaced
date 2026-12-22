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
});

describe('TwapEngine.whenSaved (#7219)', () => {
  it('waits for every save a tick queued, in order, including one onChange has not been handed yet', async () => {
    const landed: string[] = [];
    let release: () => void = () => undefined;
    let markEntered: () => void = () => undefined;
    const entered = new Promise<void>((resolve) => (markEntered = resolve));
    const held = new Promise<void>((resolve) => (release = resolve));
    const engine = new TwapEngine(makePorts(), {
      onChange: async (parent) => {
        if (landed.length === 0) {
          markEntered();
          await held;
        }
        landed.push(`${parent.status}:${parent.nextSliceIndex}`);
      },
    });
    const parent = engine.create(USER, baseInput(), LOT);
    const ticking = engine.tick(parent.id);
    await entered;
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    expect(landed).toEqual([]);
    let done = false;
    const waiting = engine.whenSaved(parent.id).then(() => (done = true));
    await Promise.resolve();
    expect(done, 'nothing has landed yet').toBe(false);
    release();
    await ticking;
    await waiting;
    const now = engine.get(parent.id)!;
    expect(landed[0]).toBe('active:0');
    expect(landed.at(-1)).toBe(`${now.status}:${now.nextSliceIndex}`);
    expect(landed.length, 'the create and every change the tick made').toBeGreaterThan(1);
  });

  it('resolves at once for a parent with no save waiting', async () => {
    const engine = new TwapEngine(makePorts());
    await expect(engine.whenSaved('none')).resolves.toBeUndefined();
  });
});

describe('TwapEngine: a slow queued save never leaves the store behind the engine', () => {
  async function run(over: Partial<TwapEnginePorts> = {}) {
    const ports = makePorts(over);
    const store = new MemoryTwapParentStore(() => true);
    let queued = 0;
    let markFirstEntered: () => void = () => undefined;
    const firstEntered = new Promise<void>((resolve) => (markFirstEntered = resolve));
    let releaseFirst: () => void = () => undefined;
    const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
    const onChange = async (parent: TwapParentRecord['parent'], plan: TwapParentRecord['plan']) => {
      queued += 1;
      if (queued === 1) {
        markFirstEntered();
        await firstGate;
      }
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
    const firstPromise = tickAlgo();
    await firstEntered;
    let firstSettledWhileSaveBlocked = false;
    void firstPromise.then(() => {
      firstSettledWhileSaveBlocked = true;
    });
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    expect(firstSettledWhileSaveBlocked, 'tick must await its queued save before returning').toBe(false);
    releaseFirst();
    const first = await firstPromise;
    ports.advance(2_000);
    const second = await tickAlgo();
    await engine.whenSaved(parent.id);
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

describe('a chase follows the book only as far as its maximum distance', () => {
  // Catches: the distance check dropped or turned round, so a chase orders past the price the person allowed.
  it.each([
    { side: 'buy' as const, start: '100', follows: '101', past: '102.01' },
    { side: 'sell' as const, start: '100', follows: '99', past: '97.99' },
  ])('$side: re-prices inside it, and past it cancels its one open order once and stops', async ({ side, start, follows, past }) => {
    let best = parseAmount(start);
    const prices: bigint[] = [];
    const open = new Set<string>();
    const cancelled: string[] = [];
    const ports = makePorts({
      bestOpposingPrice: async () => best,
      placeChild: async (req) => {
        prices.push(req.limitPrice!);
        open.add(`order-${req.sliceIndex}`);
        return { orderId: `order-${req.sliceIndex}` };
      },
      cancelChild: async (orderId) => {
        cancelled.push(orderId);
        open.delete(orderId);
      },
      chaseChildState: async () => ({ filledQty: 0n, openOrderIds: new Set(open), unaccountedOrderIds: new Set() }),
    });
    const engine = new TwapEngine(ports);
    const { id } = engine.create(
      USER,
      baseInput({
        kind: 'chase',
        side,
        limitPrice: null,
        durationMs: 600_000,
        chaseMaxDistanceBps: 200,
        chaseStartPrice: parseAmount(start),
      }),
      LOT,
    );
    expect((await engine.tick(id)).kind).toBe('placed');
    best = parseAmount(follows);
    expect((await engine.tick(id)).kind).toBe('placed');
    expect(cancelled).toEqual(['order-0']);

    best = parseAmount(past);
    await engine.tick(id);
    await engine.tick(id);
    expect(engine.get(id)).toMatchObject({ status: 'halted', haltReason: 'chase_max_distance' });
    expect(cancelled).toEqual(['order-0', 'order-1']);
    expect(prices).toEqual([parseAmount(start), parseAmount(follows)]);
  });
});
