/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { DAY, paidAt, SCHEDULE, HOUR, MARKETS, rateAt, str, type Account } from './trader.js';

/** What the venue, its explorer and Arbitrum answer. Used by the stand-in venue and, without a server, by the random test. */
export interface Rules {
  /** Rows per page. */
  page: number;
  /** Trades it still has; older ones are gone. */
  keep: number;
}
export const PLAIN: Rules = { page: 2_000, keep: Infinity };

/** The last price of every day at the stand-in venue. */
export const CLOSES: Record<string, string> = {
  BTC: '60000',
  ETH: '3000',
  '@107': '20',
  'xyz:TSLA': '250',
  'xyz:GOLD': '4000',
  'unp:GOLD': '100',
};

const EMPTY = { marginSummary: { accountValue: '0.0', totalRawUsd: '0.0' }, assetPositions: [], time: 1 };

/** `all`: every account there is, for what the venue says about markets. Undefined: it doesn't know this request. */
export function answer(request: any, a: Account | undefined, rules: Rules, all: readonly Account[]): unknown {
  const page = (rows: any[] | undefined, time: (row: any) => number): any[] =>
    (rows ?? []).filter((row) => time(row) >= request.startTime).slice(0, rules.page);
  switch (request.type) {
    case 'spotMeta':
      return {
        tokens: [
          { name: 'USDC', index: 0, szDecimals: 8, weiDecimals: 8 },
          { name: 'HYPE', index: 150, szDecimals: 2, weiDecimals: 8 },
          { name: 'NOPRICE', index: 999, szDecimals: 2, weiDecimals: 8 },
          { name: 'JUNK', index: 998, szDecimals: 0, weiDecimals: 5 },
        ],
        universe: [{ name: '@107', index: 107, tokens: [150, 0] }],
      };
    case 'perpDexs':
      return [null, { name: 'xyz' }, { name: 'unp' }];
    case 'allPerpMetas': {
      const { BTC, ETH } = MARKETS;
      return [
        {
          universe: [
            { name: 'BTC', szDecimals: BTC!.szDecimals },
            { name: 'ETH', szDecimals: ETH!.szDecimals },
            // Only the example has these.
            ...['SOL', 'HYPE'].flatMap((name) => (MARKETS[name] === undefined ? [] : [{ name, szDecimals: MARKETS[name].szDecimals }])),
          ],
          collateralToken: 0,
        },
        {
          universe: [
            {
              name: 'xyz:TSLA',
              szDecimals: 3,
              growthMode: 'enabled',
              lastFeeScaleChangeTime: '2025-11-23T17:37:10.033211662',
              deployerFeeScale: '1.0',
            },
            { name: 'xyz:GOLD', szDecimals: 4, lastFeeScaleChangeTime: '1970-01-01T00:00:00', deployerFeeScale: '1.0' },
          ],
          collateralToken: 0,
        },
        { universe: [{ name: 'unp:GOLD', szDecimals: 3 }], collateralToken: 999 },
      ];
    }
    case 'delegatorHistory':
      return a?.stakes ?? [];
    case 'approvedBuilders':
      return a?.approved ?? [];
    case 'clearinghouseState':
      return a?.dexStates[request.dex] ?? EMPTY;
    case 'webData2':
      return {
        serverTime: a?.at ?? Date.now(),
        ...(a?.state ?? { clearinghouseState: EMPTY, spotState: { balances: [] }, spotAssetCtxs: [] }),
      };
    case 'userFees': {
      const [base, ...vip] = SCHEDULE.tiers;
      const { referralDiscount } = SCHEDULE;
      return {
        dailyUserVlm: a?.days ?? [],
        feeSchedule: { ...base, referralDiscount, tiers: { vip } },
        activeStakingDiscount: { discount: '0.0' },
      };
    }
    case 'portfolio':
      return a?.portfolio ?? [['allTime', { accountValueHistory: [], pnlHistory: [], vlm: '0.0' }]];
    case 'userFillsByTime':
      return page(rules.keep === Infinity ? a?.fills : a?.fills.slice(-rules.keep), (f) => f.time);
    case 'userTwapSliceFillsByTime':
      return page(rules.keep === Infinity ? a?.twaps : a?.twaps.slice(-rules.keep), (f) => f.fill.time);
    case 'userFunding':
      return page(a?.funding, (f) => f.time);
    case 'userNonFundingLedgerUpdates': {
      if (a) return page(a.ledger, (f) => f.time);
      // The other side of somebody's transfer.
      const other = all.flatMap((x) => Object.values(x.otherSide).flat());
      return other
        .filter((l: any) => l.owner === request.user && l.time >= request.startTime && l.time <= request.endTime)
        .map(({ owner: _owner, ...l }: any) => l);
    }
    case 'twapHistory':
      return a?.twapOrders ?? [];
    case 'exchangeStatus':
      return { time: Date.now(), specialStatuses: null };
    case 'candleSnapshot': {
      const days = new Map<number, [string, string, string]>();
      for (const { candles } of all)
        for (const [day, [low, high, close]] of Object.entries(candles[request.req.coin] ?? {})) {
          const [l, h] = days.get(Number(day)) ?? [low, high];
          days.set(Number(day), [Number(low) < Number(l) ? low : l, Number(high) > Number(h) ? high : h, close]);
        }
      // Others trade it every day, at the last price there was.
      const out: { t: number; l: string; h: string; c: string }[] = [];
      const last = Math.floor(Math.max(...all.map((x) => x.at)) / DAY);
      for (let day = Math.min(...days.keys()); day <= last; day++) {
        const c = out.at(-1)?.c;
        const [l, h, close] = days.get(day) ?? [c!, c!, c!];
        out.push({ t: day * DAY, l, h, c: close });
      }
      return out;
    }
    case 'fundingHistory': {
      const first = Math.ceil(request.startTime / HOUR) * HOUR;
      const last = Math.min(request.endTime, Math.max(Date.now(), ...all.map((x) => x.at)));
      const hours = [...Array(500)].map((_, i) => first + i * HOUR).filter((hour) => hour <= last);
      return hours.map((hour) => ({ coin: request.coin, time: paidAt(request.coin, hour), fundingRate: str(rateAt(request.coin, hour)) }));
    }
    default:
      return undefined;
  }
}

export function explorer(request: any, all: readonly Account[]): unknown {
  return { type: 'userDetails', txs: all.find((a) => a.address === request.user)?.signed ?? [] };
}

const BRIDGE = '0x0000000000000000000000002df1c51e09aecf9cacb7bc98cb1742757f163df7';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const WITHDRAWN = '0xe5c7fe3a4ffca1590f26d74c8ba8b0db69557f7f4607a2a43f82e93041611978';
const USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';

/** Blocks here are numbered by their second. */
export function arbitrum({ method, params }: any, all: readonly Account[]): unknown {
  if (method === 'eth_getBlockByNumber') return { result: { timestamp: params[0] } };
  const owner = all.find((a) => a.arbitrum[params[0]] !== undefined);
  if (owner === undefined) return { result: null };
  const found = owner.arbitrum[params[0]]!;
  const own = `0x${found.who.slice(2).padStart(64, '0')}`;
  const data = (amount: string): string => {
    const [whole = '0', part = ''] = amount.split('.');
    return BigInt(whole + `${part}000000`.slice(0, 6))
      .toString(16)
      .padStart(64, '0');
  };
  const logs = found.amounts.map((amount, i) =>
    found.out
      ? {
          address: `0x${BRIDGE.slice(26)}`,
          topics: [WITHDRAWN, own],
          data: `0x${own.slice(2)}${data(amount)}${(found.nonce + i * 1_000).toString(16).padStart(64, '0')}${'0'.repeat(64)}`,
        }
      : { address: USDC, topics: [TRANSFER, own, BRIDGE], data: `0x${data(amount)}` },
  );
  return { result: { blockNumber: `0x${Math.floor(found.t / 1_000).toString(16)}`, status: '0x1', logs } };
}
