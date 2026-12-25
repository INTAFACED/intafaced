import { mul, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import type { ReplayCandle, ReplayMarketCandles } from '@intafaced/venue-contracts';
import type { ListedCoin } from '../market.js';
import {
  SELLOFF_BTC,
  SELLOFF_ETH,
  SELLOFF_START_MS,
  SQUEEZE_BTC,
  SQUEEZE_ETH,
  SQUEEZE_START_MS,
  type RawCandleTuple,
} from './recorded-data.js';
import { buildStepsFromCandles, TEN_MINUTES_MS, type ReplayScenarioInternal } from './types.js';

/** Real Hyperliquid perpetual specifications for BTC and ETH. */
export const BTC_ETH_COINS: readonly ListedCoin[] = [
  {
    coin: 'BTC',
    dex: null,
    szDecimals: 5,
    maxLeverage: 40,
    onlyIsolated: false,
    marginTiers: [
      { from: '0', maxLeverage: 40 },
      { from: '150000000', maxLeverage: 20 },
    ],
  },
  {
    coin: 'ETH',
    dex: null,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    marginTiers: [
      { from: '0', maxLeverage: 25 },
      { from: '100000000', maxLeverage: 15 },
    ],
  },
];

function parseCandles(raw: readonly RawCandleTuple[]): ReplayCandle[] {
  return raw.map(([openMs, o, h, l, c, v]) => ({
    openMs,
    openPrice: parseAmount(o),
    highPrice: parseAmount(h),
    lowPrice: parseAmount(l),
    closePrice: parseAmount(c),
    baseVolume: parseAmount(v),
  }));
}

function splitSeries(args: {
  readonly btcRaw: readonly RawCandleTuple[];
  readonly ethRaw: readonly RawCandleTuple[];
  readonly startMs: number;
  readonly endMs: number;
}): { readonly lead: readonly ReplayMarketCandles[]; readonly ten: readonly ReplayMarketCandles[] } {
  const { btcRaw, ethRaw, startMs, endMs } = args;
  const btc = parseCandles(btcRaw);
  const eth = parseCandles(ethRaw);
  return {
    lead: [
      { symbol: 'BTC-PERP', candles: btc.filter((c) => c.openMs < startMs) },
      { symbol: 'ETH-PERP', candles: eth.filter((c) => c.openMs < startMs) },
    ],
    ten: [
      { symbol: 'BTC-PERP', candles: btc.filter((c) => c.openMs >= startMs && c.openMs < endMs) },
      { symbol: 'ETH-PERP', candles: eth.filter((c) => c.openMs >= startMs && c.openMs < endMs) },
    ],
  };
}

/**
 * Built-in starter scenarios backed by real recorded BTC and ETH 1-minute candles from 24 Dec 2026.
 * Both futures run on identical deterministic market steps through an isolated in-memory PracticeEngine.
 */
export function buildRecordedScenarios(): readonly ReplayScenarioInternal[] {
  const selloffEnd = SELLOFF_START_MS + TEN_MINUTES_MS;
  const selloff = splitSeries({ btcRaw: SELLOFF_BTC, ethRaw: SELLOFF_ETH, startMs: SELLOFF_START_MS, endMs: selloffEnd });

  // Scenario 1: 2.5 BTC long (40x isolated, no stop) into the Dec 24 18:15 UTC selloff (49,199 -> 48,711).
  // Isolated margin 2,950 at entry 49,380 puts liquidation right around 48,808: doing nothing liquidates at 18:23.
  // 1,800 free cross cash stands beside it so you can set a stop, close, add margin, flip short, or hedge with ETH.
  const btcSelloffSize = parseAmount('2.5');
  const btcSelloffEntry = parseAmount('49380');
  const selloffScenario: ReplayScenarioInternal = {
    id: 'btc-selloff-dec24',
    title: 'BTC long · 10-minute selloff',
    subtitle: '24 Dec 2026, 18:15 UTC · Real BTC & ETH minutes',
    source: 'recorded',
    address: null,
    startMs: SELLOFF_START_MS,
    endMs: selloffEnd,
    primaryMarket: 'BTC-PERP',
    listedCoins: BTC_ETH_COINS,
    leadCandles: selloff.lead,
    revealedCandles: selloff.ten,
    steps: buildStepsFromCandles({ coins: BTC_ETH_COINS, tenMinCandles: selloff.ten, startMs: SELLOFF_START_MS, endMs: selloffEnd }),
    fundingRates: [],
    initialCash: parseAmount('1800'),
    initialPositions: [
      {
        symbol: 'BTC-PERP',
        size: btcSelloffSize,
        cost: mul(btcSelloffSize, btcSelloffEntry),
        margin: parseAmount('2950'),
        leverage: 40,
        marginMode: 'isolated',
      },
    ],
    initialOrders: [],
    volume14d: ZERO,
    actualEvents: [],
    gaps: [
      'Real 1-minute BTC and ETH candles from 24 Dec 2026 (Hyperliquid). Position is an illustrative setup; paste any public Hyperliquid address to replay a real trader’s day.',
      'Historical order book depth and tick-by-tick trades aren’t published; both futures step through the recorded 1-minute open, high, low and close.',
    ],
  };

  const squeezeEnd = SQUEEZE_START_MS + TEN_MINUTES_MS;
  const squeeze = splitSeries({ btcRaw: SQUEEZE_BTC, ethRaw: SQUEEZE_ETH, startMs: SQUEEZE_START_MS, endMs: squeezeEnd });

  // Scenario 2: Dual short (1.5 BTC + 25 ETH, cross, no stops) into the Dec 24 22:16 UTC squeeze (BTC 48,770 -> 49,350, ETH 1,555 -> 1,565).
  const btcSqueezeSize = parseAmount('-1.5');
  const btcSqueezeEntry = parseAmount('48760');
  const ethSqueezeSize = parseAmount('-25');
  const ethSqueezeEntry = parseAmount('1555');
  const squeezeScenario: ReplayScenarioInternal = {
    id: 'btc-eth-squeeze-dec24',
    title: 'BTC & ETH shorts · 10-minute squeeze',
    subtitle: '24 Dec 2026, 22:16 UTC · Real BTC & ETH minutes',
    source: 'recorded',
    address: null,
    startMs: SQUEEZE_START_MS,
    endMs: squeezeEnd,
    primaryMarket: 'BTC-PERP',
    listedCoins: BTC_ETH_COINS,
    leadCandles: squeeze.lead,
    revealedCandles: squeeze.ten,
    steps: buildStepsFromCandles({ coins: BTC_ETH_COINS, tenMinCandles: squeeze.ten, startMs: SQUEEZE_START_MS, endMs: squeezeEnd }),
    fundingRates: [],
    initialCash: parseAmount('6500'),
    initialPositions: [
      {
        symbol: 'BTC-PERP',
        size: btcSqueezeSize,
        cost: mul(btcSqueezeSize, btcSqueezeEntry),
        margin: ZERO,
        leverage: 25,
        marginMode: 'cross',
      },
      {
        symbol: 'ETH-PERP',
        size: ethSqueezeSize,
        cost: mul(ethSqueezeSize, ethSqueezeEntry),
        margin: ZERO,
        leverage: 20,
        marginMode: 'cross',
      },
    ],
    initialOrders: [],
    volume14d: ZERO,
    actualEvents: [],
    gaps: [
      'Real 1-minute BTC and ETH candles from 24 Dec 2026 (Hyperliquid). Positions are an illustrative setup; paste any public Hyperliquid address to replay a real trader’s day.',
      'Historical order book depth and tick-by-tick trades aren’t published; both futures step through the recorded 1-minute open, high, low and close.',
    ],
  };

  return [selloffScenario, squeezeScenario];
}
