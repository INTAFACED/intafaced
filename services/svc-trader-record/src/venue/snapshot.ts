import { parseAmount } from '@intafaced/money-math';
import { Balances, parseVenue, ZERO, type Amount } from '../money.js';
import { weightOf, type Reader, type Together } from './client.js';
import type { Markets } from './markets.js';
import { readFees, readPerpState, readPortfolio, readWebData, type VenuePerpState } from './rows.js';
import { sure } from '@intafaced/feature-kit';

export interface Position {
  readonly coin: string;
  /** What its result is paid in. */
  readonly token: string;
  readonly size: Amount;
  /** Signed: what is owed on a short is negative. */
  readonly value: Amount;
  readonly open: Amount;
}

/** What the venue takes from somebody who traded at least `from` in the two weeks before. */
export interface FeeTier {
  readonly from: Amount;
  readonly cross: Amount;
  readonly add: Amount;
  readonly spotCross: Amount;
  readonly spotAdd: Amount;
}

export interface TradedDay {
  readonly date: string;
  readonly at: number;
  readonly taker: Amount;
  readonly maker: Amount;
}

/** What the venue itself says about the account, to hold our own sums against. */
export interface Snapshot {
  readonly at: number;
  /**
   * Coins, and the cash behind perps: everything but the value of the positions. No price is in it, so it can be held against our
   * own sum to the last digit.
   */
  readonly cash: Balances;
  readonly positions: readonly Position[];
  /** The account's value over time, oldest first. */
  readonly history: readonly { readonly t: number; readonly value: Amount }[];
  /** Everything ever traded, up to the last point of the value history it came with. */
  readonly volume: { readonly sum: Amount; readonly at: number };
  /** Everything ever paid in less everything paid out and the fees for it. */
  readonly netPaidIn: Amount | null;
  /** The same at moments in the past: since the beginning, or since `from`. */
  readonly netPoints: readonly { readonly from: number | null; readonly t: number; readonly net: Amount }[];
  /** What the venue publishes about its fees, and the discount for staking this address has now. */
  readonly schedule: { readonly tiers: readonly FeeTier[]; readonly referral: Amount; readonly staking: Amount };
  /** What was traded on each of the last days that are over. */
  readonly days: readonly TradedDay[];
  /** The day that is still running. Nothing says up to when it was counted. */
  readonly running: TradedDay | null;
}

const positionsOf = (state: VenuePerpState, token: string): Position[] =>
  state.assetPositions.map(({ position: p }) => {
    const size = parseAmount(p.szi);
    const value = parseAmount(p.positionValue);
    return { coin: p.coin, token, size, value: size < ZERO ? -value : value, open: parseAmount(p.unrealizedPnl) };
  });

/**
 * All of it in one go. With a small share of the exchange's limit there would be minutes between these answers, and of somebody who trades they
 * would never fit together.
 */
export function takeSnapshot(venue: Together, markets: Markets, address: string): Promise<Snapshot> {
  const points = ['webData2', 'userFees', 'portfolio', ...markets.dexs.map(() => 'clearinghouseState')].reduce(
    (sum, type) => sum + weightOf(type),
    0,
  );
  return venue.together(points, (reader) => snapshotOf(reader, markets, address));
}

async function snapshotOf(venue: Reader, markets: Markets, address: string): Promise<Snapshot> {
  const dexState = async (dex: string) => readPerpState(await venue.info({ type: 'clearinghouseState', user: address, dex }));
  const others: [string, VenuePerpState][] = [];
  for (const dex of markets.dexs) others.push([dex, await dexState(dex)]);
  // One answer with the account, the balances and the time they are from. Its balances leave out what stands behind the
  // perps, also for an account with one balance for everything, where `spotClearinghouseState` counts it in.
  const web = readWebData(await venue.info({ type: 'webData2', user: address }));

  const cash = new Balances();
  for (const balance of web.spotState?.balances ?? []) cash.add(balance.coin, parseVenue(balance.total));
  const positions: Position[] = [];
  for (const [dex, state] of [['', web.clearinghouseState] as const, ...others]) {
    const token = markets.tokenOfDex(dex);
    cash.add(token, parseAmount(state.marginSummary.totalRawUsd));
    positions.push(...positionsOf(state, token));
  }

  const fees = readFees(await venue.info({ type: 'userFees', user: address }));
  const portfolio = new Map(readPortfolio(await venue.info({ type: 'portfolio', user: address })));
  const history = new Map<number, Amount>();
  const netPoints: { from: number | null; t: number; net: Amount }[] = [];
  for (const span of ['allTime', 'month', 'week', 'day']) {
    const { accountValueHistory: values = [], pnlHistory: profits = [] } = portfolio.get(span) ?? {};
    const points = values.flatMap(([t, value], i) => {
      const profit = profits[i];
      return profit === undefined || profit[0] !== t
        ? []
        : [{ t, value: parseAmount(value), net: parseAmount(value) - parseAmount(profit[1]) }];
    });
    // Profit counts from the beginning of a span, so a shorter one tells what was paid in and out since its first point.
    const [first] = points;
    points.forEach(({ t, value, net }, i) => {
      // The very first point can be a made-up zero.
      if (i === 0 && value === ZERO) return;
      history.set(t, value);
      if (span === 'allTime') netPoints.push({ from: null, t, net });
      else if (i > 0) netPoints.push({ from: sure(first).t, t, net: net - sure(first).net });
    });
  }

  const life = portfolio.get('allTime');
  // The newest day is still running, and nothing says up to when it was counted. The others are over: a later one stands beside them.
  const days = fees.dailyUserVlm
    .map((d): TradedDay => ({ date: d.date, at: Date.parse(d.date), taker: parseAmount(d.userCross), maker: parseAmount(d.userAdd) }))
    .sort((a, b) => a.at - b.at);
  return {
    at: web.serverTime,
    cash,
    positions,
    history: [...history].map(([t, value]) => ({ t, value })).sort((a, b) => a.t - b.t),
    netPoints,
    volume: { sum: parseAmount(life?.vlm ?? '0'), at: life?.accountValueHistory.at(-1)?.[0] ?? 0 },
    schedule: {
      tiers: [{ ...fees.feeSchedule, ntlCutoff: '0' }, ...fees.feeSchedule.tiers.vip].map((tier) => ({
        from: parseAmount(tier.ntlCutoff),
        cross: parseAmount(tier.cross),
        add: parseAmount(tier.add),
        spotCross: parseAmount(tier.spotCross),
        spotAdd: parseAmount(tier.spotAdd),
      })),
      referral: parseAmount(fees.feeSchedule.referralDiscount),
      staking: parseAmount(fees.activeStakingDiscount?.discount ?? '0'),
    },
    netPaidIn: web.cumLedger === undefined ? null : parseAmount(web.cumLedger),
    days: days.slice(0, -1),
    running: days.at(-1) ?? null,
  };
}
