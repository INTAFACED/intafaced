import { describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { partial } from '@intafaced/service-kit/testing';
import { TwapEngine, type TwapEnginePorts } from '../algo/twap-engine.js';
import { CopyService } from '../controls/test-admission.js';
import { GridService, type GridPorts } from '../grid/grid-service.js';
import { loadGridPolicy } from '../grid/policy.js';
import { MemoryGridStore } from '../grid/store.js';
import { principalFor } from '../spot/testing.js';
import type { TradeServiceInternal } from '../spot/trade-service.js';
import { createTwap } from '../spot/trade-service/algo.js';
import type { Market } from '../spot/types.js';
import { NO_PAUSES, botOrdersHalted, type PauseSnapshot } from './platform-pauses.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const LEADER = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-12-22T12:00:00.000Z');
const alice = principalFor(ALICE, ['trade:read', 'trade:write']);
const MARKET = {
  id: 'BTC-USDT',
  symbol: 'BTC/USDT',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  kind: 'spot',
  assetClass: 'crypto',
  tickSize: parseAmount('0.01'),
  lotSize: parseAmount('0.00001'),
  minQty: parseAmount('0.00001'),
  maxQty: null,
  minNotional: parseAmount('1'),
  status: 'active',
  paper: false,
} as Market;

const paused = (over: Partial<PauseSnapshot>): PauseSnapshot => ({ ...NO_PAUSES, ...over });
const leadPaused = paused({ leaderUserIds: new Set([LEADER]) });
const gridPaused = paused({ botTypes: new Set(['grid']) });
const twapPaused = paused({ botTypes: new Set(['twap']) });
const symbolPaused = paused({ symbols: new Set(['BTC/USDT']), marketIds: new Set(['BTC-USDT']) });

describe('a platform pause stops the orders it names', () => {
  // Catches: a stored pause of a lead that the mirror door no longer reads; platform-pauses.pg.test.ts proves only that it is stored.
  it('places no mirror of a paused lead, and places it once the pause is lifted', async () => {
    let pauses = leadPaused;
    const placed: string[] = [];
    const copy = new CopyService(new MemoryLedger(), {
      feeShareLaw: { published: true, leaderShareBps: 5_000, earningsCapPerFollower: '100', decayRoundTrips: 100, decayShareBps: 1_000 },
      jurisdictionLaw: { published: true, allowedRegions: ['SG'] },
      placeMirrorEnabled: true,
      platformPauses: async () => pauses,
      inspectMarket: async () => ({ paper: false }),
      placeFollowerOrder: async (_who, input) => {
        placed.push(input.clientOrderId);
        return { orderId: 'ord-1' };
      },
      lookupLeaderFill: async (fillId) => ({
        fillId,
        userId: LEADER,
        marketId: 'BTC-USDT',
        side: 'buy',
        qty: parseAmount('0.01'),
        notional: parseAmount('50'),
      }),
    });
    const { followId } = await copy.follow(alice, {
      leaderId: LEADER,
      region: 'SG',
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: '100',
      maxAggregateExposure: '1000',
      expiresAt: '2099-12-01T00:00:00.000Z',
    });
    await copy.planMirrorForFollow(alice, {
      followId,
      fillId: 'fill-1',
      marketId: 'BTC-USDT',
      side: 'buy',
      qty: '0.01',
      notional: '50',
    });
    await copy.grantSessionKey(alice, { followId });
    const place = () => copy.placeMirrorForFollow(alice, { followId, fillId: 'fill-1', leaderPaper: false });
    await expect(place()).rejects.toMatchObject({ code: 'trade.copy_paused_by_platform' });
    expect(placed).toEqual([]);
    pauses = NO_PAUSES;
    expect((await place()).orderId).toBe('ord-1');
    expect(placed).toHaveLength(1);
  });

  // Catches: a new grid that starts, and places its levels, while its type or its market is paused.
  it.each([
    ['its type', gridPaused],
    ['its market', symbolPaused],
  ])('starts no grid while %s is paused', async (_what, snapshot) => {
    const store = new MemoryGridStore();
    const grid = new GridService(
      partial<GridPorts>({
        store,
        policy: loadGridPolicy({ TRADE_GRID_COUNT_MIN: '2', TRADE_GRID_COUNT_MAX: '100', TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS: '1000' }),
        verification: () => ({ mode: 'off' }),
        marketBySymbol: async () => MARKET,
        platformPauses: async () => snapshot,
        now: () => NOW,
      }),
    );
    const input = {
      clientRequestId: 'grid-pause-1',
      symbol: 'BTC/USDT',
      lowerPrice: '60000',
      upperPrice: '70000',
      gridCount: 20,
      investment: '200',
    };
    await expect(grid.create(alice, input)).rejects.toMatchObject({ code: 'trade.bots_paused_by_platform' });
  });

  // Catches: a new algo order accepted while its type or its market is paused.
  it.each([
    ['its type', twapPaused],
    ['its market', symbolPaused],
  ])('starts no algo order while %s is paused', async (_what, snapshot) => {
    const trade = partial<TradeServiceInternal>({
      algoEnabled: true,
      spotEnabled: true,
      botVerification: { mode: 'off' },
      replayStoredAlgo: async () => null,
      requireMarket: async () => MARKET,
      platformPauses: async () => snapshot,
    });
    const input = { symbol: 'BTC/USDT', side: 'buy' as const, totalQty: parseAmount('1'), durationMs: 10_000, sliceIntervalMs: 2_000 };
    await expect(createTwap(trade, alice, input)).rejects.toMatchObject({ code: 'trade.bots_paused_by_platform' });
  });

  // Catches: an algo order that goes on sending slices into a paused market.
  it('sends no further slice of a running algo order into a paused market, and goes on after', async () => {
    let pauses = symbolPaused;
    let sent = 0;
    const ports: TwapEnginePorts = {
      now: () => NOW,
      randomId: () => 'algo-1',
      placeChild: async () => ({ orderId: `order-${(sent += 1)}` }),
      cancelChild: async () => undefined,
      bestOpposingPrice: async () => parseAmount('50'),
      markFor: async (marketId) => ({ marketId, price: parseAmount('50'), asOf: NOW, quality: 'mid' }),
      platformHalted: async (parent) => botOrdersHalted(pauses, parent.symbol, parent.marketId),
    };
    const engine = new TwapEngine(ports);
    const parent = engine.create(
      ALICE,
      {
        marketId: 'BTC-USDT',
        symbol: 'BTC/USDT',
        side: 'buy',
        totalQty: parseAmount('0.010'),
        durationMs: 10_000,
        sliceIntervalMs: 2_000,
        limitPrice: parseAmount('100'),
        subAccountId: null,
        clientAlgoId: 'algo-1',
      },
      parseAmount('0.001'),
    );
    expect(await engine.tick(parent.id)).toEqual({ kind: 'idle', reason: 'paused_by_platform' });
    expect(sent).toBe(0);
    pauses = NO_PAUSES;
    expect((await engine.tick(parent.id)).kind).toBe('placed');
  });
});
