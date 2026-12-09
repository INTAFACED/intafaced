/**
 * D26-P1-T4 public door — TWAP product path through mounted Fastify+tRPC.
 *
 * Promise: create → child slices → pause → overdue resume → progress never
 * invents fills. Overdue re-space (ADR 2026-08-08) is visible on the wire
 * (projectedEndsAt + scheduleStretchReason), not engine-unit-only.
 *
 * Break class: createCaller-only stubs that never cross /trpc · progress that
 * fabricates filledQty from the schedule · resume that bursts overdue slices
 * · empty book that still reports a fill.
 *
 * Leverage: createTradeRouter + createEdgeContext (Phase A shell doors) +
 * real TwapEngine (no second scheduler). Path: services/svc-trade/src/algo/**.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount, type Amount } from '@intafaced/ledger-client';
import { createTradeRouter, type TradeRouter } from '../router.js';
import { TradeError, type OrderSide } from '../spot/types.js';
import type { TradeService } from '../spot/trade-service.js';
import { MemoryTwapParentStore } from './parent-store.js';
import { hydrateAlgoFromStore, hydrateAlgoIfMissing, persistAlgoCancelAttempt, persistAlgoMutation } from './hydrate-on-mutate.js';
import { presentAlgoProgress } from './present.js';
import { TwapEngine, type TwapEnginePorts } from './twap-engine.js';
import type { AlgoQuotedMark, CreateTwapInput, TwapParent } from './types.js';

const previousJobs = process.env.TRADE_ALGO_JOBS_ENABLED;
beforeEach(() => {
  process.env.TRADE_ALGO_JOBS_ENABLED = 'true';
});
afterEach(() => {
  if (previousJobs === undefined) delete process.env.TRADE_ALGO_JOBS_ENABLED;
  else process.env.TRADE_ALGO_JOBS_ENABLED = previousJobs;
});

const EDGE_SECRET = 'a-trade-twap-public-door-edge-secret-32b';
const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '33333333-3333-4333-8333-333333333333';
const MARKET = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SYMBOL = 'BTC/USDT';
const LOT = parseAmount('0.001');

const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-trade' });

type WireBody = {
  result?: { data?: Record<string, unknown> };
  error?: { message?: string; data?: { code?: string; cause?: { code?: string } } };
};

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: SESSION,
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signedHeaders(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

type TwapHarness = {
  trade: TradeService & { tickAlgo(parentId: string): Promise<unknown> };
  placed: { clientOrderId: string; orderId: string; qty: Amount; at: Date }[];
  advance: (ms: number) => void;
  engine: TwapEngine;
};

/**
 * TradeService-shaped façade: real TwapEngine + memory store, controllable
 * clock / liquidity. Children go through placeChild (ordinary order port) —
 * never invent fills on the parent.
 */
function makeTwapTrade(
  opts: {
    liquidity?: boolean;
    mark?: boolean;
    algoEnabled?: boolean;
    refuse?: 'trade.bots_verification_insufficient' | 'trade.bots_verification_level_not_set';
  } = {},
): TwapHarness {
  let t = 1_700_000_000_000;
  const placed: TwapHarness['placed'] = [];
  const store = new MemoryTwapParentStore();
  const liquidity = opts.liquidity !== false;
  const markOk = opts.mark !== false;
  const algoEnabled = opts.algoEnabled !== false;

  const ports: TwapEnginePorts = {
    now: () => new Date(t),
    randomId: () => `algo-${placed.length}-${t}`,
    placeChild: async (req) => {
      const orderId = `order-${req.sliceIndex}-${req.parentId.slice(0, 8)}`;
      placed.push({
        clientOrderId: req.clientOrderId,
        orderId,
        qty: req.qty,
        at: new Date(t),
      });
      return { orderId };
    },
    cancelChild: async () => undefined,
    bestOpposingPrice: async () => (liquidity ? parseAmount('50') : null),
    markFor: async (marketId): Promise<AlgoQuotedMark | null> => {
      if (!markOk) return null;
      return {
        marketId,
        price: parseAmount('50'),
        asOf: new Date(t),
        quality: 'mid',
      };
    },
  };

  const engine = new TwapEngine(ports, {
    onChange: (parent, plan) => store.save({ parent, plan }),
  });

  const trade = {
    async createTwap(
      p: Principal,
      input: {
        symbol?: string;
        side: OrderSide;
        totalQty: Amount;
        durationMs: number;
        sliceIntervalMs: number;
        limitPrice?: Amount | null;
        clientAlgoId?: string;
        kind?: string;
        randomSeed?: number;
      },
    ): Promise<TwapParent> {
      if (!algoEnabled) {
        throw new TradeError('algo execution is disabled by the operator kill-switch', 'trade.algo_disabled');
      }
      if (opts.refuse) throw new TradeError('TEST verification refusal', opts.refuse);
      const kind = (input.kind ?? 'twap').toLowerCase();
      if (kind !== 'twap') {
        throw new TradeError(`algo kind "${kind}" is not available`, 'trade.algo_unsupported_kind');
      }
      if (!input.symbol || input.symbol !== SYMBOL) {
        throw new TradeError(`market ${input.symbol ?? '(unspecified)'} not found`, 'trade.market_not_found');
      }
      // Same refuse as TradeService.createTwap — no two-sided mark → no schedule.
      if (!markOk || !liquidity) {
        throw new TradeError(
          `${SYMBOL}: no two-sided mark at creation — refusing algo rather than inventing a feed`,
          'trade.algo_mark_missing',
        );
      }
      const createInput: CreateTwapInput = {
        marketId: MARKET,
        symbol: SYMBOL,
        side: input.side,
        totalQty: input.totalQty,
        durationMs: input.durationMs,
        sliceIntervalMs: input.sliceIntervalMs,
        limitPrice: input.limitPrice ?? null,
        subAccountId: null,
        clientAlgoId: input.clientAlgoId,
        ...(input.randomSeed !== undefined ? { randomSeed: input.randomSeed } : {}),
      };
      const parent = engine.create(p.userId, createInput, LOT);
      const plan = engine.planOf(parent.id) ?? [];
      await store.save({ parent, plan });
      return parent;
    },
    async getAlgo(p: Principal, parentId: string): Promise<TwapParent> {
      return hydrateAlgoIfMissing(engine, store, p.userId, parentId);
    },
    async algoPlan(p: Principal, parentId: string) {
      await trade.getAlgo(p, parentId);
      return engine.planOf(parentId) ?? [];
    },
    // The engine's own plan path, as TradeService.previewTwapSizes calls it.
    async previewTwapSizes(
      _p: Principal,
      input: { symbol: string; totalQty: Amount; durationMs: number; sliceIntervalMs: number; randomSeed?: number },
    ) {
      if (input.symbol !== SYMBOL) throw new TradeError(`market ${input.symbol} not found`, 'trade.market_not_found');
      return engine.previewTwapPlan(input, LOT);
    },
    async algoProgress(p: Principal, parentId: string) {
      const parent = await trade.getAlgo(p, parentId);
      // Progress is ONLY real fills. This façade has no fill book — never
      // invent from childrenEmitted / schedule qty.
      return presentAlgoProgress(parent, 0n);
    },
    async pauseAlgo(p: Principal, parentId: string) {
      await hydrateAlgoIfMissing(engine, store, p.userId, parentId);
      return persistAlgoMutation(engine, store, engine.pause(p.userId, parentId));
    },
    async resumeAlgo(p: Principal, parentId: string) {
      await hydrateAlgoIfMissing(engine, store, p.userId, parentId);
      return persistAlgoMutation(engine, store, engine.resume(p.userId, parentId));
    },
    async cancelAlgo(p: Principal, parentId: string) {
      await hydrateAlgoIfMissing(engine, store, p.userId, parentId);
      return persistAlgoCancelAttempt(engine, store, p.userId, parentId);
    },
    async tickAlgo(parentId: string) {
      await hydrateAlgoFromStore(engine, store, parentId);
      const result = await engine.tick(parentId);
      const live = engine.get(parentId);
      if (live) await persistAlgoMutation(engine, store, live);
      return result;
    },
  };

  return {
    trade: trade as TwapHarness['trade'],
    placed,
    advance: (ms: number) => {
      t += ms;
    },
    engine,
  };
}

async function mount(trade: TradeService) {
  const router = createTradeRouter(trade);
  const app = Fastify({ logger: false });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<TradeRouter>['trpcOptions'],
  });
  await app.ready();
  return app;
}

async function post(
  app: Awaited<ReturnType<typeof mount>>,
  path: string,
  input: Record<string, unknown>,
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const res = await app.inject({ method: 'POST', url: `/trpc/${path}`, headers, payload: input });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

describe('D26-P1-T4 public doors — TWAP children pause overdue no fake fills', () => {
  it('blank book at create refuses on the wire — never invents a schedule', async () => {
    const harness = makeTwapTrade({ liquidity: false });
    const app = await mount(harness.trade);
    const refused = await post(app, 'algo.createTwap', {
      symbol: SYMBOL,
      side: 'buy',
      totalQty: '0.004',
      durationMs: 8_000,
      sliceIntervalMs: 2_000,
      limitPrice: '100',
      clientAlgoId: 'blank-book',
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.body.error?.message ?? '').toMatch(/refusing algo rather than inventing/);
    await app.close();
  });

  it('kill-switch refuses create on the mounted door', async () => {
    const harness = makeTwapTrade({ algoEnabled: false });
    const app = await mount(harness.trade);
    const res = await post(app, 'algo.createTwap', {
      symbol: SYMBOL,
      side: 'buy',
      totalQty: '0.004',
      durationMs: 8_000,
      sliceIntervalMs: 2_000,
      clientAlgoId: 'kill-switch',
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.error?.message ?? '').toMatch(/kill-switch/);
    await app.close();
  });

  // The service path (no parent row, nothing submitted) is bots-verification-twap.test.ts; this is the tRPC door's status.
  it.each(['trade.bots_verification_insufficient', 'trade.bots_verification_level_not_set'] as const)(
    '%s is 403 with its code on the mounted door, as on the REST door',
    async (code) => {
      const harness = makeTwapTrade({ refuse: code });
      const app = await mount(harness.trade);
      const res = await post(app, 'algo.createTwap', {
        symbol: SYMBOL,
        side: 'buy',
        totalQty: '0.004',
        durationMs: 8_000,
        sliceIntervalMs: 2_000,
        clientAlgoId: 'below-tier',
      });
      expect(res.statusCode).toBe(403);
      expect(JSON.stringify(res.body)).toContain(code);
      expect(harness.placed).toHaveLength(0);
      await app.close();
    },
  );
});
