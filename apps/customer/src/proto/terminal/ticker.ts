import { useSyncExternalStore } from 'react';
import { add, ratio, SCALE, str, sub, times, toFixedString, type Scaled } from '../../data/decimal';
import { apply, baseOf, getWorld, n, type Position } from '../box/store';
import { getUi } from '../box/ui';

export type TerminalMarket = {
  coin: string;
  name: string;
  symbol: string;
  perp: string | null;
  spot: string | null;
  kind: 'perp' | 'spot' | 'both';
  last: string;
  open24h: string;
  high24h: string;
  low24h: string;
  changePct: string;
  volume24h: string;
  openInterest: string;
  fundingRate: string;
  oraclePrice: string;
  tickDecimals: number;
  sizeDecimals: number;
  maxLeverage: number;
  flash: 'up' | 'down' | null;
  spark: readonly string[];
};

export type BookLevel = {
  price: string;
  size: string;
  total: string;
  depthPct: number;
};

export type TapeTrade = {
  id: number;
  price: string;
  size: string;
  side: 'buy' | 'sell';
  time: string;
};

export type CandleBar = {
  t: number;
  o: string;
  h: string;
  l: string;
  c: string;
  v: string;
};

export type TerminalPosition = Position & {
  liquidationPrice: string;
  marginMode: 'cross' | 'isolated';
  pnlPct: string;
  notional: string;
  source: 'foundation' | 'terminal';
};

export type DailyPnlPoint = {
  day: string;
  pnl: string;
};

export type TerminalOrder = {
  id: string;
  symbol: string;
  coin: string;
  side: 'buy' | 'sell';
  type: 'Limit' | 'Stop Limit' | 'Take Profit';
  price: string;
  amount: string;
  filled: string;
  reduceOnly: boolean;
  time: string;
  source: 'foundation' | 'terminal';
};

export type TerminalSnapshot = {
  tick: number;
  markets: readonly TerminalMarket[];
  positions: readonly TerminalPosition[];
  orders: readonly TerminalOrder[];
  books: Record<string, { asks: readonly BookLevel[]; bids: readonly BookLevel[]; spread: string; spreadPct: string }>;
  tape: Record<string, readonly TapeTrade[]>;
  candles: Record<string, readonly CandleBar[]>;
  dailyPnl: readonly DailyPnlPoint[];
  equityCurve: readonly string[];
  fundingCountdownSec: number;
  latencyMs: number;
};

type SeedRow = {
  coin: string;
  name: string;
  price: string;
  chg: string;
  vol: string;
  oi: string;
  funding: string;
  spot: boolean;
  perp: boolean;
  lev: number;
  dec: number;
  szDec: number;
};

const SEED_MARKETS: readonly SeedRow[] = [
  {
    coin: 'BTC',
    name: 'Bitcoin',
    price: '58847.0',
    chg: '0.0177',
    vol: '910420000',
    oi: '412800000',
    funding: '0.000100',
    spot: true,
    perp: true,
    lev: 50,
    dec: 1,
    szDec: 4,
  },
  {
    coin: 'ETH',
    name: 'Ethereum',
    price: '1658.90',
    chg: '-0.0241',
    vol: '540180000',
    oi: '248500000',
    funding: '0.000084',
    spot: true,
    perp: true,
    lev: 50,
    dec: 2,
    szDec: 3,
  },
  {
    coin: 'SOL',
    name: 'Solana',
    price: '96.42',
    chg: '0.0562',
    vol: '312400000',
    oi: '146200000',
    funding: '0.000142',
    spot: true,
    perp: true,
    lev: 20,
    dec: 2,
    szDec: 2,
  },
  {
    coin: 'HYPE',
    name: 'Hyperliquid',
    price: '28.040',
    chg: '0.0214',
    vol: '198600000',
    oi: '112400000',
    funding: '0.000188',
    spot: true,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'AVAX',
    name: 'Avalanche',
    price: '22.610',
    chg: '0.0062',
    vol: '86400000',
    oi: '44900000',
    funding: '0.000072',
    spot: true,
    perp: true,
    lev: 20,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'LINK',
    name: 'Chainlink',
    price: '13.370',
    chg: '0.0108',
    vol: '74100000',
    oi: '39100000',
    funding: '0.000095',
    spot: true,
    perp: true,
    lev: 20,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'SUI',
    name: 'Sui',
    price: '3.1180',
    chg: '0.0384',
    vol: '142800000',
    oi: '61500000',
    funding: '0.000125',
    spot: true,
    perp: true,
    lev: 20,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'XRP',
    name: 'XRP',
    price: '1.9020',
    chg: '-0.0137',
    vol: '218900000',
    oi: '94300000',
    funding: '0.000060',
    spot: true,
    perp: true,
    lev: 20,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'DOGE',
    name: 'Dogecoin',
    price: '0.12840',
    chg: '-0.0135',
    vol: '164300000',
    oi: '78200000',
    funding: '0.000051',
    spot: true,
    perp: true,
    lev: 20,
    dec: 5,
    szDec: 0,
  },
  {
    coin: 'ARB',
    name: 'Arbitrum',
    price: '0.6120',
    chg: '0.0031',
    vol: '68900000',
    oi: '33400000',
    funding: '0.000044',
    spot: true,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'AAVE',
    name: 'Aave',
    price: '264.80',
    chg: '0.0418',
    vol: '91200000',
    oi: '48100000',
    funding: '0.000112',
    spot: true,
    perp: true,
    lev: 10,
    dec: 2,
    szDec: 2,
  },
  {
    coin: 'TAO',
    name: 'Bittensor',
    price: '418.50',
    chg: '0.0645',
    vol: '82700000',
    oi: '36800000',
    funding: '0.000164',
    spot: false,
    perp: true,
    lev: 10,
    dec: 2,
    szDec: 2,
  },
  {
    coin: 'PURR',
    name: 'Purr',
    price: '0.4534',
    chg: '0.0312',
    vol: '29400000',
    oi: '8200000',
    funding: '0.000090',
    spot: true,
    perp: false,
    lev: 1,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'LTC',
    name: 'Litecoin',
    price: '84.12',
    chg: '0.0048',
    vol: '54600000',
    oi: '28400000',
    funding: '0.000040',
    spot: true,
    perp: true,
    lev: 20,
    dec: 2,
    szDec: 2,
  },
  {
    coin: 'OP',
    name: 'Optimism',
    price: '1.4820',
    chg: '-0.0094',
    vol: '49200000',
    oi: '22700000',
    funding: '0.000038',
    spot: true,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'NEAR',
    name: 'NEAR Protocol',
    price: '4.125',
    chg: '0.0295',
    vol: '58300000',
    oi: '26100000',
    funding: '0.000088',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'TIA',
    name: 'Celestia',
    price: '4.744',
    chg: '-0.0210',
    vol: '63800000',
    oi: '31200000',
    funding: '-0.000042',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'INJ',
    name: 'Injective',
    price: '18.920',
    chg: '0.0185',
    vol: '47100000',
    oi: '24500000',
    funding: '0.000075',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'UNI',
    name: 'Uniswap',
    price: '9.840',
    chg: '0.0124',
    vol: '51400000',
    oi: '21900000',
    funding: '0.000055',
    spot: true,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'BCH',
    name: 'Bitcoin Cash',
    price: '412.60',
    chg: '-0.0068',
    vol: '43900000',
    oi: '19800000',
    funding: '0.000032',
    spot: false,
    perp: true,
    lev: 10,
    dec: 2,
    szDec: 2,
  },
  {
    coin: 'ADA',
    name: 'Cardano',
    price: '0.7840',
    chg: '0.0086',
    vol: '92100000',
    oi: '46700000',
    funding: '0.000064',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'DOT',
    name: 'Polkadot',
    price: '6.240',
    chg: '-0.0152',
    vol: '38200000',
    oi: '18900000',
    funding: '0.000028',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'ATOM',
    name: 'Cosmos',
    price: '5.890',
    chg: '-0.0110',
    vol: '31800000',
    oi: '15400000',
    funding: '0.000035',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'APT',
    name: 'Aptos',
    price: '8.420',
    chg: '0.0242',
    vol: '52700000',
    oi: '25600000',
    funding: '0.000091',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'SEI',
    name: 'Sei',
    price: '0.3910',
    chg: '0.0470',
    vol: '46500000',
    oi: '21300000',
    funding: '0.000118',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'JUP',
    name: 'Jupiter',
    price: '0.8860',
    chg: '0.0335',
    vol: '61200000',
    oi: '28900000',
    funding: '0.000105',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'ENA',
    name: 'Ethena',
    price: '0.7420',
    chg: '0.0518',
    vol: '88400000',
    oi: '42300000',
    funding: '0.000175',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'PENDLE',
    name: 'Pendle',
    price: '4.380',
    chg: '0.0288',
    vol: '44800000',
    oi: '19200000',
    funding: '0.000096',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'ONDO',
    name: 'Ondo',
    price: '1.1640',
    chg: '0.0192',
    vol: '53900000',
    oi: '24800000',
    funding: '0.000081',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'WIF',
    name: 'dogwifhat',
    price: '1.6240',
    chg: '-0.0385',
    vol: '114200000',
    oi: '51900000',
    funding: '-0.000065',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'RENDER',
    name: 'Render',
    price: '6.710',
    chg: '0.0364',
    vol: '41600000',
    oi: '17500000',
    funding: '0.000088',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'FET',
    name: 'Artificial Super',
    price: '1.2180',
    chg: '0.0276',
    vol: '39400000',
    oi: '16900000',
    funding: '0.000074',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'AR',
    name: 'Arweave',
    price: '16.450',
    chg: '-0.0184',
    vol: '24700000',
    oi: '11200000',
    funding: '0.000042',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
  {
    coin: 'MKR',
    name: 'Maker',
    price: '1542.0',
    chg: '0.0091',
    vol: '28300000',
    oi: '14600000',
    funding: '0.000050',
    spot: false,
    perp: true,
    lev: 10,
    dec: 1,
    szDec: 3,
  },
  {
    coin: 'LDO',
    name: 'Lido DAO',
    price: '1.7920',
    chg: '-0.0225',
    vol: '33500000',
    oi: '15800000',
    funding: '-0.000024',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'CRV',
    name: 'Curve DAO',
    price: '0.6840',
    chg: '0.0148',
    vol: '27600000',
    oi: '12400000',
    funding: '0.000048',
    spot: false,
    perp: true,
    lev: 10,
    dec: 4,
    szDec: 0,
  },
  {
    coin: 'kPEPE',
    name: '1000PEPE',
    price: '0.01482',
    chg: '0.0612',
    vol: '178500000',
    oi: '82400000',
    funding: '0.000152',
    spot: false,
    perp: true,
    lev: 10,
    dec: 5,
    szDec: 0,
  },
  {
    coin: 'kBONK',
    name: '1000BONK',
    price: '0.02418',
    chg: '-0.0290',
    vol: '72400000',
    oi: '31600000',
    funding: '-0.000031',
    spot: false,
    perp: true,
    lev: 10,
    dec: 5,
    szDec: 0,
  },
  {
    coin: 'TRX',
    name: 'TRON',
    price: '0.24120',
    chg: '0.0044',
    vol: '64200000',
    oi: '29500000',
    funding: '0.000058',
    spot: false,
    perp: true,
    lev: 10,
    dec: 5,
    szDec: 0,
  },
  {
    coin: 'TON',
    name: 'Toncoin',
    price: '5.180',
    chg: '0.0165',
    vol: '57100000',
    oi: '26800000',
    funding: '0.000067',
    spot: false,
    perp: true,
    lev: 10,
    dec: 3,
    szDec: 1,
  },
];

type ExtraPosSeed = {
  symbol: string;
  coin: string;
  side: 'long' | 'short';
  size: string;
  entryPrice: string;
  leverageBps: number;
};

const EXTRA_POSITIONS_INITIAL: readonly ExtraPosSeed[] = [
  { symbol: 'SOL-PERP', coin: 'SOL', side: 'long', size: '42', entryPrice: '92.80', leverageBps: 50_000 },
  { symbol: 'HYPE-PERP', coin: 'HYPE', side: 'long', size: '180', entryPrice: '27.120', leverageBps: 50_000 },
  { symbol: 'AVAX-PERP', coin: 'AVAX', side: 'short', size: '65', entryPrice: '23.140', leverageBps: 30_000 },
];

const DAILY_PNL_SEED: readonly DailyPnlPoint[] = [
  { day: 'Dec 06', pnl: '142.80' },
  { day: 'Dec 07', pnl: '-68.40' },
  { day: 'Dec 08', pnl: '318.25' },
  { day: 'Dec 09', pnl: '94.10' },
  { day: 'Dec 10', pnl: '-124.50' },
  { day: 'Dec 11', pnl: '264.90' },
  { day: 'Dec 12', pnl: '188.00' },
  { day: 'Dec 13', pnl: '-42.15' },
  { day: 'Dec 14', pnl: '412.60' },
  { day: 'Dec 15', pnl: '156.30' },
  { day: 'Dec 16', pnl: '-88.20' },
  { day: 'Dec 17', pnl: '284.70' },
  { day: 'Dec 18', pnl: '214.40' },
  { day: 'Dec 19', pnl: '443.42' },
];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = mulberry32(20261219);

function bpsScale(bps: number): Scaled {
  // bps in 1/10000th of 1 (e.g. 5 => 0.0005)
  return (SCALE * BigInt(Math.round(bps))) / 10_000n;
}

function tickStep(decimals: number): Scaled {
  return 10n ** BigInt(Math.max(0, 18 - decimals));
}

function makeSpark(openStr: string, lastStr: string, decimals: number, seedOffset: number): string[] {
  const localRng = mulberry32(99100 + seedOffset * 137);
  const open = n(openStr);
  const last = n(lastStr);
  const diff = sub(last, open);
  const pts: string[] = [];
  for (let i = 0; i < 24; i++) {
    const frac = BigInt(Math.round((i / 23) * 10_000));
    const base = add(open, (diff * frac) / 10_000n);
    const wave = i === 0 || i === 23 ? 0n : times(open, bpsScale((localRng() - 0.5) * 90));
    pts.push(toFixedString(add(base, wave), decimals));
  }
  return pts;
}

function makeCandles(symbol: string, openStr: string, lastStr: string, decimals: number): CandleBar[] {
  const seed = [...symbol].reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17);
  const localRng = mulberry32(seed);
  const open = n(openStr);
  const last = n(lastStr);
  const count = 96;
  const nowSec = Math.floor(Date.UTC(2026, 11, 19, 4, 15, 0) / 1000);
  const stepSec = 900;
  // Brownian bridge from open24h to last so positive 24h markets trend cleanly upward
  const diff = sub(last, open);
  const closes: Scaled[] = Array.from({ length: count }, () => last);
  let walk = 0n;
  const walks: Scaled[] = [0n];
  for (let i = 1; i < count; i++) {
    walk = add(walk, times(open, bpsScale((localRng() - 0.5) * 24)));
    walks.push(walk);
  }
  const endWalk = walks[count - 1]!;
  for (let i = 0; i < count; i++) {
    const frac = BigInt(Math.round((i / (count - 1)) * 10_000));
    const trend = add(open, (diff * frac) / 10_000n);
    const bridgeNoise = sub(walks[i]!, (endWalk * frac) / 10_000n);
    const val = add(trend, bridgeNoise);
    closes[i] = val > 0n ? val : last;
  }
  closes[0] = open;
  closes[count - 1] = last;
  const bars: CandleBar[] = [];
  for (let i = 0; i < count; i++) {
    const o = i === 0 ? closes[0]! : closes[i - 1]!;
    const c = closes[i]!;
    const hiBase = o > c ? o : c;
    const loBase = o < c ? o : c;
    const wickUp = times(hiBase, bpsScale(localRng() * 22 + 2));
    const wickDn = times(loBase, bpsScale(localRng() * 22 + 2));
    const h = add(hiBase, wickUp);
    const l = sub(loBase, wickDn);
    const vol = toFixedString(BigInt(Math.round(12 + localRng() * 140)) * SCALE, 2);
    bars.push({
      t: nowSec - (count - 1 - i) * stepSec,
      o: toFixedString(o, decimals),
      h: toFixedString(h, decimals),
      l: toFixedString(l > 0n ? l : loBase, decimals),
      c: toFixedString(c, decimals),
      v: vol,
    });
  }
  return bars;
}

function makeBook(
  lastStr: string,
  decimals: number,
  sizeDecimals: number,
  seed: number,
): { asks: BookLevel[]; bids: BookLevel[]; spread: string; spreadPct: string } {
  const localRng = mulberry32(seed);
  const mid = n(lastStr);
  const step = tickStep(decimals);
  const levels = 20;
  const asks: BookLevel[] = [];
  const bids: BookLevel[] = [];

  const baseSizeScaled = ratio(n('18000'), mid > 0n ? mid : SCALE) ?? SCALE;

  let askCum = 0n;
  for (let i = 0; i < levels; i++) {
    const p = add(mid, step * BigInt(i + 1));
    const weight = BigInt(Math.round((0.35 + localRng() * 2.4 + i * 0.08) * 100));
    const sz = (baseSizeScaled * weight) / 100n;
    askCum = add(askCum, sz);
    asks.push({
      price: toFixedString(p, decimals),
      size: toFixedString(sz, sizeDecimals),
      total: toFixedString(askCum, sizeDecimals),
      depthPct: 0,
    });
  }

  let bidCum = 0n;
  for (let i = 0; i < levels; i++) {
    const p = sub(mid, step * BigInt(i + 1));
    const weight = BigInt(Math.round((0.35 + localRng() * 2.4 + i * 0.08) * 100));
    const sz = (baseSizeScaled * weight) / 100n;
    bidCum = add(bidCum, sz);
    bids.push({
      price: toFixedString(p > 0n ? p : step, decimals),
      size: toFixedString(sz, sizeDecimals),
      total: toFixedString(bidCum, sizeDecimals),
      depthPct: 0,
    });
  }

  const maxTotal = askCum > bidCum ? askCum : bidCum;
  const pctOf = (cumStr: string) => {
    if (maxTotal <= 0n) return 0;
    const v = n(cumStr);
    return Math.min(100, Math.max(4, Number((v * 100n) / maxTotal)));
  };
  for (const a of asks) a.depthPct = pctOf(a.total);
  for (const b of bids) b.depthPct = pctOf(b.total);

  const bestAsk = n(asks[0]!.price);
  const bestBid = n(bids[0]!.price);
  const spreadVal = sub(bestAsk, bestBid);
  const spreadPctVal = mid > 0n ? times(ratio(spreadVal, mid) ?? 0n, n('100')) : 0n;
  return {
    asks,
    bids,
    spread: toFixedString(spreadVal, decimals),
    spreadPct: toFixedString(spreadPctVal, 3),
  };
}

let tradeSeq = 1000;
function makeInitialTape(lastStr: string, decimals: number, sizeDecimals: number, seed: number): TapeTrade[] {
  const localRng = mulberry32(seed + 77);
  const mid = n(lastStr);
  const step = tickStep(decimals);
  const baseSizeScaled = ratio(n('9500'), mid > 0n ? mid : SCALE) ?? SCALE;
  const out: TapeTrade[] = [];
  for (let i = 0; i < 28; i++) {
    const side: 'buy' | 'sell' = localRng() > 0.48 ? 'buy' : 'sell';
    const offset = BigInt(Math.round((localRng() - 0.5) * 6));
    const p = add(mid, step * offset);
    const weight = BigInt(Math.round((0.15 + localRng() * 1.9) * 100));
    const sz = (baseSizeScaled * weight) / 100n;
    const sec = Math.max(0, 58 - i * 2);
    out.push({
      id: (tradeSeq += 1),
      price: toFixedString(p > 0n ? p : mid, decimals),
      size: toFixedString(sz, sizeDecimals),
      side,
      time: `12:16:${String(sec).padStart(2, '0')}`,
    });
  }
  return out;
}

function computePosition(
  base: { symbol: string; coin: string; side: 'long' | 'short'; size: string; entryPrice: string; leverageBps: number },
  markStr: string,
  decimals: number,
  source: 'foundation' | 'terminal',
): TerminalPosition {
  const size = n(base.size);
  const entry = n(base.entryPrice);
  const mark = n(markStr);
  const lev = BigInt(Math.max(1, Math.round(base.leverageBps / 10_000)));
  const notional = times(size, mark);
  const entryNotional = times(size, entry);
  const margin = entryNotional / lev;
  const diff = base.side === 'long' ? sub(mark, entry) : sub(entry, mark);
  const pnl = times(diff, size);
  const pnlPct = margin > 0n ? times(ratio(pnl, margin) ?? 0n, n('100')) : 0n;
  const liqFactor = base.side === 'long' ? 100n - 100n / lev + 2n : 100n + 100n / lev - 2n;
  const liq = (entry * liqFactor) / 100n;
  return {
    symbol: base.symbol,
    coin: base.coin,
    side: base.side,
    size: base.size,
    entryPrice: toFixedString(entry, decimals),
    markPrice: toFixedString(mark, decimals),
    unrealisedPnl: toFixedString(pnl, 2),
    margin: toFixedString(margin, 2),
    leverageBps: base.leverageBps,
    liquidationPrice: toFixedString(liq > 0n ? liq : entry / 2n, decimals),
    marginMode: 'cross',
    pnlPct: toFixedString(pnlPct, 2),
    notional: toFixedString(notional, 2),
    source,
  };
}

let marketsState: TerminalMarket[] = SEED_MARKETS.map((row, idx) => {
  const last = n(row.price);
  const chg = n(row.chg);
  const denom = add(SCALE, chg);
  const open = ratio(last, denom > 0n ? denom : SCALE) ?? last;
  const hi = add(last > open ? last : open, times(last, bpsScale(65)));
  const lo = sub(last < open ? last : open, times(last, bpsScale(65)));
  const oracle = add(last, times(last, bpsScale(((idx % 3) - 1) * 1.5)));
  return {
    coin: row.coin,
    name: row.name,
    symbol: row.perp ? `${row.coin}-PERP` : `${row.coin}-USDC`,
    perp: row.perp ? `${row.coin}-PERP` : null,
    spot: row.spot ? `${row.coin}-USDC` : null,
    kind: row.perp && row.spot ? 'both' : row.perp ? 'perp' : 'spot',
    last: toFixedString(last, row.dec),
    open24h: toFixedString(open, row.dec),
    high24h: toFixedString(hi, row.dec),
    low24h: toFixedString(lo, row.dec),
    changePct: row.chg,
    volume24h: row.vol,
    openInterest: row.oi,
    fundingRate: row.funding,
    oraclePrice: toFixedString(oracle, row.dec),
    tickDecimals: row.dec,
    sizeDecimals: row.szDec,
    maxLeverage: row.lev,
    flash: null,
    spark: makeSpark(toFixedString(open, row.dec), toFixedString(last, row.dec), row.dec, idx),
  };
});

let extraPositions: ExtraPosSeed[] = [...EXTRA_POSITIONS_INITIAL];
let extraOrders: TerminalOrder[] = [];
const cancelledExtraOrderIds = new Set<string>();

const booksState: Record<string, { asks: BookLevel[]; bids: BookLevel[]; spread: string; spreadPct: string }> = {};
const tapeState: Record<string, TapeTrade[]> = {};
const candlesState: Record<string, CandleBar[]> = {};

function ensureMarketData(symbol: string) {
  const m =
    marketsState.find((x) => x.symbol === symbol || x.perp === symbol || x.spot === symbol || x.coin === symbol) ?? marketsState[0]!;
  const key = m.symbol;
  if (!booksState[key]) {
    booksState[key] = makeBook(m.last, m.tickDecimals, m.sizeDecimals, key.length * 919 + 41);
  }
  if (!tapeState[key]) {
    tapeState[key] = makeInitialTape(m.last, m.tickDecimals, m.sizeDecimals, key.length * 733 + 19);
  }
  if (!candlesState[key]) {
    candlesState[key] = makeCandles(key, m.open24h, m.last, m.tickDecimals);
  }
  return key;
}

// Pre-warm primary symbols so initial paint has zero blank frames
ensureMarketData('BTC-PERP');
ensureMarketData('ETH-PERP');
ensureMarketData('SOL-PERP');
ensureMarketData('HYPE-PERP');

const EQUITY_BASE_CURVE: readonly string[] = [
  '42810.20',
  '42940.50',
  '42885.10',
  '43012.40',
  '43180.00',
  '43095.60',
  '43240.80',
  '43310.15',
  '43190.90',
  '43425.30',
  '43510.00',
  '43480.20',
  '43620.50',
  '43715.80',
  '43688.40',
  '43840.10',
  '43795.60',
  '43910.25',
  '43965.00',
  '44041.70',
];

function buildPositions(): TerminalPosition[] {
  const w = getWorld();
  const marketBySymbol = new Map(marketsState.map((m) => [m.symbol, m]));
  const result: TerminalPosition[] = [];

  if (w.ready && w.positions.length > 0) {
    for (const p of w.positions) {
      const m = marketBySymbol.get(p.symbol) ?? marketsState.find((x) => x.coin === p.coin);
      result.push(computePosition(p, m?.last ?? p.markPrice, m?.tickDecimals ?? 2, 'foundation'));
    }
  } else if (!w.ready) {
    // Before async demo world resolves, show seeded BTC & ETH so first frame is never empty
    const btc = marketBySymbol.get('BTC-PERP')!;
    const eth = marketBySymbol.get('ETH-PERP')!;
    result.push(
      computePosition(
        { symbol: 'BTC-PERP', coin: 'BTC', side: 'long', size: '0.25', entryPrice: '57670.1', leverageBps: 100_000 },
        btc.last,
        1,
        'foundation',
      ),
      computePosition(
        { symbol: 'ETH-PERP', coin: 'ETH', side: 'short', size: '3', entryPrice: '1708.67', leverageBps: 50_000 },
        eth.last,
        2,
        'foundation',
      ),
    );
  }

  for (const ep of extraPositions) {
    if (result.some((r) => r.symbol === ep.symbol)) continue;
    const m = marketBySymbol.get(ep.symbol) ?? marketsState.find((x) => x.coin === ep.coin);
    result.push(computePosition(ep, m?.last ?? ep.entryPrice, m?.tickDecimals ?? 2, 'terminal'));
  }
  return result;
}

function buildOrders(): TerminalOrder[] {
  const w = getWorld();
  const out: TerminalOrder[] = [];
  if (w.ready) {
    for (const o of w.orders) {
      out.push({
        id: o.id,
        symbol: o.symbol,
        coin: o.coin,
        side: o.side,
        type: 'Limit',
        price: o.price,
        amount: o.amount,
        filled: '0',
        reduceOnly: false,
        time: '12:04:18',
        source: 'foundation',
      });
    }
  } else {
    out.push(
      {
        id: 'seed-1',
        symbol: 'BTC-PERP',
        coin: 'BTC',
        side: 'buy',
        type: 'Limit',
        price: '56900.0',
        amount: '0.05',
        filled: '0',
        reduceOnly: false,
        time: '11:48:12',
        source: 'foundation',
      },
      {
        id: 'seed-2',
        symbol: 'ETH-PERP',
        coin: 'ETH',
        side: 'buy',
        type: 'Limit',
        price: '1605.00',
        amount: '1.5',
        filled: '0',
        reduceOnly: true,
        time: '12:02:41',
        source: 'foundation',
      },
    );
  }
  for (const eo of extraOrders) {
    if (!cancelledExtraOrderIds.has(eo.id)) out.push(eo);
  }
  return out;
}

let tickCount = 0;
let fundingCountdownSec = 42 * 60 + 18;
let latencyMs = 19;
let activeSymbol = 'BTC-PERP';

function buildSnapshot(): TerminalSnapshot {
  const positions = buildPositions();
  const totalUpnl = positions.reduce((acc, p) => add(acc, n(p.unrealisedPnl)), 0n);
  const curve = [...EQUITY_BASE_CURVE.slice(0, -1), toFixedString(add(n('43598.28'), totalUpnl), 2)];
  const daily = [...DAILY_PNL_SEED.slice(0, -1), { day: 'Dec 19', pnl: toFixedString(totalUpnl, 2) }];
  return {
    tick: tickCount,
    markets: marketsState,
    positions,
    orders: buildOrders(),
    books: booksState,
    tape: tapeState,
    candles: candlesState,
    dailyPnl: daily,
    equityCurve: curve,
    fundingCountdownSec,
    latencyMs,
  };
}

let snapshot: TerminalSnapshot = buildSnapshot();
const listeners = new Set<() => void>();

function emitSnapshot() {
  snapshot = buildSnapshot();
  for (const listener of listeners) listener();
}

export function setActiveTickerSymbol(symbol: string) {
  activeSymbol = ensureMarketData(symbol);
}

export function ensureSymbolLoaded(symbol: string) {
  const key = ensureMarketData(symbol);
  emitSnapshot();
  return key;
}

export function getTerminalSnapshot(): TerminalSnapshot {
  return snapshot;
}

export function useTerminalSnapshot(): TerminalSnapshot {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, getTerminalSnapshot);
}

export function refreshTerminalFromWorld() {
  emitSnapshot();
}

export function closeTerminalPosition(symbol: string, part: 'half' | 'all') {
  const w = getWorld();
  const foundationPos = w.positions.find((p) => p.symbol === symbol);
  if (foundationPos) {
    const freed = part === 'half' ? n(foundationPos.margin) / 2n : n(foundationPos.margin);
    const fee = times(
      times(part === 'half' ? n(foundationPos.size) / 2n : n(foundationPos.size), n(foundationPos.markPrice)),
      bpsScale(3.5),
    );
    apply.close(symbol, part, freed, fee);
  } else {
    extraPositions = extraPositions.flatMap((ep) => {
      if (ep.symbol !== symbol) return [ep];
      if (part === 'all') return [];
      const half = n(ep.size) / 2n;
      return [{ ...ep, size: str(half) }];
    });
  }
  emitSnapshot();
}

export function flattenAllPositions() {
  const w = getWorld();
  for (const p of w.positions.slice()) {
    const fee = times(times(n(p.size), n(p.markPrice)), bpsScale(3.5));
    apply.close(p.symbol, 'all', n(p.margin), fee);
  }
  extraPositions = [];
  if (typeof fetch === 'function') {
    fetch('/__demo/order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: `flatten:all:${tickCount}`, form: 'flatten' }),
      keepalive: true,
    }).catch(() => undefined);
  }
  emitSnapshot();
}

export function cancelTerminalOrder(id: string) {
  const w = getWorld();
  if (w.orders.some((o) => o.id === id)) {
    apply.cancel(id);
  } else {
    cancelledExtraOrderIds.add(id);
  }
  emitSnapshot();
}

export function addDemoWorkingOrder(order: Omit<TerminalOrder, 'id' | 'filled' | 'time' | 'source'>) {
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
  extraOrders = [
    {
      ...order,
      id: `term-${Date.now()}-${Math.floor(rng() * 1000)}`,
      filled: '0',
      time,
      source: 'terminal',
    },
    ...extraOrders,
  ];
  emitSnapshot();
}

let rafId = 0;
let lastStepAt = 0;
let lastBroadcastAt = 0;
let lastSecAt = 0;
let tickerStarted = false;

function stepPrices(nowMs: number) {
  tickCount += 1;
  if (nowMs - lastSecAt >= 1000) {
    lastSecAt = nowMs;
    fundingCountdownSec = fundingCountdownSec > 0 ? fundingCountdownSec - 1 : 3600;
    latencyMs = 15 + Math.floor(rng() * 14);
  }

  // Update active symbol + 4 rotating markets each tick so everything feels alive without heavy CPU
  const activeIdx = Math.max(
    0,
    marketsState.findIndex((m) => m.symbol === activeSymbol),
  );
  const indices = new Set<number>([
    activeIdx,
    0,
    1,
    2,
    3,
    (tickCount * 3) % marketsState.length,
    (tickCount * 7 + 5) % marketsState.length,
  ]);

  const nextMarkets = marketsState.map((m, i) => {
    if (!indices.has(i)) return m.flash ? { ...m, flash: null } : m;
    const prev = n(m.last);
    const step = tickStep(m.tickDecimals);
    // Small realistic random walk bounded near seed
    const moveBps = (rng() - 0.498) * 7.5;
    let delta = times(prev, bpsScale(moveBps));
    if (delta === 0n) delta = rng() > 0.5 ? step : -step;
    const nextVal = add(prev, delta);
    if (nextVal <= step) return m;
    const nextStr = toFixedString(nextVal, m.tickDecimals);
    const open = n(m.open24h);
    const chg = open > 0n ? (ratio(sub(nextVal, open), open) ?? 0n) : 0n;
    const hi = nextVal > n(m.high24h) ? nextStr : m.high24h;
    const lo = nextVal < n(m.low24h) ? nextStr : m.low24h;
    const flash: 'up' | 'down' | null = nextVal > prev ? 'up' : nextVal < prev ? 'down' : null;

    if (m.symbol === activeSymbol || booksState[m.symbol]) {
      booksState[m.symbol] = makeBook(nextStr, m.tickDecimals, m.sizeDecimals, tickCount * 37 + i * 113);
    }
    if (m.symbol === activeSymbol && tapeState[m.symbol]) {
      const baseSize = ratio(n('8200'), nextVal) ?? SCALE;
      const sz = (baseSize * BigInt(Math.round((0.12 + rng() * 1.6) * 100))) / 100n;
      const d = new Date();
      const tStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      tapeState[m.symbol] = [
        {
          id: (tradeSeq += 1),
          price: nextStr,
          size: toFixedString(sz, m.sizeDecimals),
          side: flash === 'down' ? 'sell' : 'buy',
          time: tStr,
        },
        ...tapeState[m.symbol]!.slice(0, 27),
      ];
    }
    if (candlesState[m.symbol]?.length) {
      const arr = candlesState[m.symbol]!;
      const tip = arr[arr.length - 1]!;
      const tipH = n(tip.h);
      const tipL = n(tip.l);
      const updatedTip: CandleBar = {
        ...tip,
        h: nextVal > tipH ? nextStr : tip.h,
        l: nextVal < tipL ? nextStr : tip.l,
        c: nextStr,
      };
      candlesState[m.symbol] = [...arr.slice(0, -1), updatedTip];
    }

    return {
      ...m,
      last: nextStr,
      high24h: hi,
      low24h: lo,
      changePct: toFixedString(chg, 6),
      oraclePrice: toFixedString(add(nextVal, step), m.tickDecimals),
      flash,
    };
  });

  marketsState = nextMarkets;
  emitSnapshot();

  // Keep foundation store prices fresh ONLY when ⌘K box is closed (so box never redraws on ticks!)
  if (nowMs - lastBroadcastAt >= 1800 && !getUi().open && typeof window !== 'undefined') {
    lastBroadcastAt = nowMs;
    const detail: Record<string, { last: string; changePct: string }> = {};
    for (const m of marketsState.slice(0, 12)) {
      if (m.perp) detail[m.perp] = { last: m.last, changePct: m.changePct };
      if (m.spot) detail[m.spot] = { last: m.last, changePct: m.changePct };
    }
    window.dispatchEvent(new CustomEvent('player:prices', { detail }));
  }
}

export function startTerminalTicker() {
  if (tickerStarted || typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return;
  tickerStarted = true;
  const loop = (now: number) => {
    rafId = requestAnimationFrame(loop);
    if (document.hidden) return;
    // Batched per animation frame, stepping every ~340ms for crisp institutional cadence
    if (now - lastStepAt >= 340) {
      lastStepAt = now;
      stepPrices(now);
    }
  };
  rafId = requestAnimationFrame(loop);
}

export function stopTerminalTicker() {
  tickerStarted = false;
  if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
  rafId = 0;
}

export function marketForCoin(markets: readonly TerminalMarket[], coinOrSymbol: string): TerminalMarket {
  const upper = coinOrSymbol.toUpperCase();
  const base = baseOf(upper);
  return (
    markets.find((m) => m.symbol === upper || m.perp === upper || m.spot === upper) ?? markets.find((m) => m.coin === base) ?? markets[0]!
  );
}
