import { abs, cut, d, div, max, mul, ONE, sum, text, type D } from './decimal.js';
import { marketData } from './market-data.js';
import { shown, type View } from './view.js';
import { Account, type Order, type Position, type Row, type World } from './world.js';
import { dictOf, type Dict } from './dict.js';

/**
 * What the venue answers to a read, from the world as one server sees it: everything here is worked out from `world` at `view`, never from
 * how things are now. Fields and formulas were compared with real answers; REAL.md says which. An answer of `null` is no answer: the venue
 * sends it with HTTP 500, for a market or an exchange it does not have.
 */

type Body = Record<string, unknown>;
type Answer = (world: World, view: View, body: Body) => unknown;

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** To the nearest, as the venue rounds what it does not hold exactly. */
const near = (value: D, digits: number): D => {
  const half = 10n ** BigInt(18 - digits) / 2n;
  return cut(value < 0n ? value - half : value + half, digits);
};
const usd = (value: D): string => text(near(value, 6));

// ---- weights ----

/** External: "Rate limits and user limits". Everything not named weighs 20. */
const LIGHT = new Set(['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus']);
/** The page calls the ledger "nonUserFundingUpdates". */
const PER_20_ROWS = new Set([
  'recentTrades',
  'historicalOrders',
  'userFills',
  'userFillsByTime',
  'fundingHistory',
  'userFunding',
  'userNonFundingLedgerUpdates',
  'twapHistory',
  'userTwapSliceFills',
  'userTwapSliceFillsByTime',
  'delegatorHistory',
  'delegatorRewards',
  'validatorStats',
]);
export const weightOf = (type: string): number => (type === 'userRole' ? 60 : LIGHT.has(type) ? 2 : 20);
/** What an answer weighs on top, for its rows. */
export function rowsWeight(type: string, answer: unknown): number {
  if (!Array.isArray(answer)) return 0;
  return type === 'candleSnapshot' ? Math.floor(answer.length / 60) : PER_20_ROWS.has(type) ? Math.floor(answer.length / 20) : 0;
}

// ---- reading the question ----

const isAddress = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);
const isMoment = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** What a question about one account is answered from. */
interface Its {
  readonly world: World;
  readonly view: View;
  readonly account: Account;
}
/** An address the venue never heard of is answered like an empty account. */
const forUser =
  (answer: (its: Its, body: Body) => unknown): Answer =>
  (world, view, body) =>
    isAddress(body.user)
      ? answer({ world, view, account: world.known(body.user, view.change) ?? new Account(body.user.toLowerCase(), 0) }, body)
      : undefined;

/** The oldest rows of a time range, both ends included. */
function page(rows: readonly Row[], { view, body: { startTime: from, endTime }, most }: { view: View; body: Body; most: number }): unknown {
  const to = endTime ?? view.time;
  if (!isMoment(from) || !isMoment(to)) return undefined;
  return shown(rows, view)
    .filter((r) => r.time >= from && r.time <= to)
    .slice(0, most)
    .map((r) => r.row);
}

// ---- markets ----

function meta(world: World): Dict {
  return {
    universe: world.markets.map((m) => ({
      szDecimals: m.szDecimals,
      name: m.name,
      maxLeverage: m.maxLeverage,
      // External: "For IDs less than 50, there is a single tier with max leverage equal to the ID."
      marginTableId: m.maxLeverage,
      ...(m.onlyIsolated ? { onlyIsolated: true } : {}),
      ...(m.isDelisted ? { isDelisted: true } : {}),
      ...(m.onlyIsolated ? { marginMode: 'strictIsolated' } : {}),
    })),
    marginTables: [[50, { description: '', marginTiers: [{ lowerBound: '0.0', maxLeverage: 50 }] }]],
    collateralToken: 0,
  };
}

const best = (world: World, view: View, coin: string): (D | undefined)[] =>
  [false, true].map((ask) => world.levels(coin, { ask, change: view.change, time: view.time })[0]?.price);
/** Between the best prices, but a little off the mark, so that nobody can take one for the other. null: a side of the book is empty. */
function mid(world: World, view: View, coin: string): D | null {
  const [bid, ask] = best(world, view, coin);
  return bid === undefined || ask === undefined ? null : near((bid * 3n + ask) / 4n, 7);
}
const tradesOf = (world: World, { view, coin, since = 0 }: { view: View; coin: string; since?: number | undefined }): Dict[] =>
  shown(world.trades, view)
    .filter((r) => r.row.coin === coin && r.time >= since)
    .map((r) => r.row);
const valueOf = (rows: readonly Dict[]): D => sum(rows.map((r) => mul(d(String(r.px)), d(String(r.sz)))));

function allMids(world: World, view: View): Dict {
  const last = (coin: string): D => {
    const trade = tradesOf(world, { view, coin }).at(-1);
    return trade ? d(String(trade.px)) : world.mark(coin, view.change);
  };
  return Object.fromEntries(world.markets.map(({ name }) => [name, text(mid(world, view, name) ?? last(name))]));
}

export function assetCtxs(world: World, view: View): Dict[] {
  const accounts = [...world.accounts.values()].filter((a) => a.since <= view.change);
  return world.markets.map(({ name, isDelisted }) => {
    const mark = text(world.mark(name, view.change));
    const day = tradesOf(world, { view, coin: name, since: view.time - DAY });
    const [middle, impact] = [mid(world, view, name), best(world, view, name)];
    const hasBook = isDelisted !== true && middle !== null;
    return {
      funding: String(shown(world.fundingRates.get(name) ?? [], view).at(-1)?.row.fundingRate ?? '0.0000125'),
      openInterest: text(sum(accounts.map((a) => abs(a.positions.at(view.change).get(name)?.size ?? 0n)))),
      prevDayPx: text(world.mark(name, world.changeAt(view.time - DAY))),
      dayNtlVlm: usd(valueOf(day)),
      premium: hasBook ? '0.0' : null,
      oraclePx: mark,
      markPx: mark,
      midPx: hasBook ? text(middle) : null,
      impactPxs: hasBook ? impact.map((price) => text(price ?? 0n)) : null,
      dayBaseVlm: text(sum(day.map((r) => d(String(r.sz))))),
    };
  });
}

/** The two sides of a market's book, as the venue sends them. */
export const levelsOf = (world: World, view: View, coin: string): { px: string; sz: string; n: number }[][] =>
  [false, true].map((ask) =>
    world
      .levels(coin, { ask, change: view.change, time: view.time })
      .slice(0, 20)
      .map((l) => ({ px: text(l.price), sz: text(l.size), n: 1 })),
  );
function l2Book(world: World, view: View, { coin }: Body): unknown {
  if (typeof coin !== 'string') return undefined;
  if (!world.market(coin)) return null;
  return { coin, time: view.time, levels: levelsOf(world, view, coin) };
}

// ---- an account ----

interface Held {
  readonly coin: string;
  readonly p: Position;
  readonly mark: D;
  /** Below zero for a short. */
  readonly value: D;
  readonly margin: D;
  readonly maintenance: D;
}
const heldBy = (world: World, { change }: View, account: Account): Held[] =>
  [...account.positions.at(change)].map(([coin, p]) => {
    const mark = world.mark(coin, change);
    return {
      coin,
      p,
      mark,
      value: mul(p.size, mark),
      margin:
        p.isolated === null
          ? world.marginOf(coin, { size: p.size, leverage: p.leverage, change })
          : p.isolated + world.upnl(coin, p, change),
      maintenance: world.maintenance(coin, p, change),
    };
  });

/**
 * External, "Computing Liquidation Price": price - side * margin_available / size / (1 - l * side), where l is one divided by twice the highest
 * leverage and margin_available is what there is above the maintenance margin. No price at or below zero.
 */
function liquidationPx(
  world: World,
  { account, view, h, crossMaintenance }: { account: Account; view: View; h: Held; crossMaintenance: D },
): string | null {
  const spare = h.p.isolated === null ? world.crossValue(account, view.change) - crossMaintenance : h.margin - h.maintenance;
  const side = h.p.size > 0n ? 1n : -1n;
  const l = ONE / BigInt(2 * (world.market(h.coin)?.maxLeverage ?? 1));
  const price = h.mark - side * div(div(spare, abs(h.p.size)), ONE - side * l);
  return near(price, 10) > 0n ? text(near(price, 10)) : null;
}

/** Funding paid for a position: all of it, since it was opened, and since its size last changed. */
function cumFunding(account: Account, coin: string, change: number): Dict {
  const fills = account.fills.filter((r) => r.change <= change && r.row.coin === coin);
  const opened = fills.findLast((r) => r.row.startPosition === '0.0' || String(r.row.dir).includes('>'))?.change ?? 0;
  const paid = (after: number): string =>
    usd(-sum(account.funding.filter((r) => r.change <= change && r.change >= after && dictOf(r.row.delta).coin === coin).map(fundingOf)));
  return { allTime: paid(0), sinceOpen: paid(opened), sinceChange: paid(fills.at(-1)?.change ?? 0) };
}
const fundingOf = (r: Row): D => d(String(dictOf(r.row.delta).usdc));

function clearinghouseState({ world, view, account }: Its): Dict {
  const all = heldBy(world, view, account);
  const cross = all.filter((h) => h.p.isolated === null);
  const maintenance = sum(cross.map((h) => h.maintenance));
  const summary = (accountValue: D, of: readonly Held[]): Dict => ({
    accountValue: usd(accountValue),
    totalNtlPos: usd(sum(of.map((h) => abs(h.value)))),
    totalRawUsd: usd(accountValue - sum(of.map((h) => h.value))),
    totalMarginUsed: usd(sum(of.map((h) => h.margin))),
  });
  return {
    marginSummary: summary(world.value(account, view.change), all),
    crossMarginSummary: summary(world.crossValue(account, view.change), cross),
    crossMaintenanceMarginUsed: usd(maintenance),
    withdrawable: usd(withdrawable(world, { view, account, cross })),
    assetPositions: all.map((h) => ({
      type: 'oneWay',
      position: {
        coin: h.coin,
        szi: text(h.p.size),
        leverage: leverageOf(h.p.leverage, h.p.isolated === null ? null : h.margin - h.value),
        entryPx: text(near(h.p.entry, Math.max(0, 6 - (world.market(h.coin)?.szDecimals ?? 0)))),
        positionValue: usd(abs(h.value)),
        unrealizedPnl: usd(world.upnl(h.coin, h.p, view.change)),
        returnOnEquity: text(near(div(world.upnl(h.coin, h.p, view.change) * BigInt(h.p.leverage), mul(abs(h.p.size), h.p.entry)), 10)),
        liquidationPx: liquidationPx(world, { account, view, h, crossMaintenance: maintenance }),
        marginUsed: usd(h.margin),
        maxLeverage: world.market(h.coin)?.maxLeverage ?? 1,
        cumFunding: cumFunding(account, h.coin, view.change),
      },
    })),
    time: view.time,
  };
}
const leverageOf = (value: number, rawUsd: D | null): Dict =>
  rawUsd === null ? { type: 'cross', value } : { type: 'isolated', value, rawUsd: usd(rawUsd) };
/** External ("Unrealized PNL and transfer margin requirements"): what stays behind is at least a tenth of the positions' value. */
function withdrawable(world: World, { view, account, cross }: { view: View; account: Account; cross: readonly Held[] }): D {
  const needed = max(sum(cross.map((h) => h.margin)), sum(cross.map((h) => abs(h.value))) / 10n);
  return max(0n, world.crossValue(account, view.change) - needed - keptForOrders(world, view, account));
}
/** Margin set aside for resting orders that would open something, for each market the side that needs more. */
function keptForOrders(world: World, { change }: View, account: Account): D {
  const orders = world.resting(account, change).filter((o) => o.trigger === null && !o.reduceOnly);
  const needs = [...new Set(orders.map((o) => o.coin))].map((coin) => {
    const p = account.positions.at(change).get(coin);
    const sides = [true, false].map((buy) => {
      const wanted = sum(orders.filter((o) => o.coin === coin && o.buy === buy).map((o) => mul(o.price, o.size)));
      const closing = p && buy === p.size < 0n ? 2n * mul(abs(p.size), world.mark(coin, change)) : 0n;
      return max(0n, wanted - closing);
    });
    const leverage = p?.leverage ?? account.leverage.at(change).get(coin)?.value ?? world.market(coin)?.maxLeverage ?? 1;
    return max(sides[0] ?? 0n, sides[1] ?? 0n) / BigInt(leverage);
  });
  return sum(needs);
}

function activeAssetData({ world, view, account }: Its, { coin }: Body): unknown {
  const market = typeof coin === 'string' ? world.market(coin) : undefined;
  if (!market) return typeof coin === 'string' ? null : undefined;
  const [held, setting] = [
    heldBy(world, view, account).find((h) => h.coin === market.name),
    account.leverage.at(view.change).get(market.name),
  ];
  const isIsolated = held ? held.p.isolated !== null : (setting?.isIsolated ?? market.onlyIsolated === true);
  const value = held?.p.leverage ?? setting?.value ?? market.maxLeverage;
  const mark = world.mark(market.name, view.change);
  const free = max(
    0n,
    world.crossValue(account, view.change) - world.crossMargin(account, view.change) - keptForOrders(world, view, account),
  );
  // Turning a position round frees its margin and needs it again on the other side.
  const back = held ? world.marginOf(market.name, { size: held.p.size, leverage: value, change: view.change }) * 2n : 0n;
  const available = [true, false].map((buy) => free + (held && buy === held.p.size < 0n ? back : 0n));
  return {
    user: account.address,
    coin: market.name,
    leverage: leverageOf(value, isIsolated ? (held ? held.margin - held.value : 0n) : null),
    maxTradeSzs: available.map((money) => text(cut(div(money * BigInt(value), mark), market.szDecimals))),
    availableToTrade: available.map(usd),
    markPx: text(mark),
  };
}

// ---- orders ----

/** A stop that went off. By then `canceled` with something done means that the book ran dry. */
const hasFired = (o: Order): boolean =>
  o.trigger !== null && (o.status === 'filled' || o.status === 'iocCancelRejected' || (o.status === 'canceled' && o.size < o.original));

/** External, seen on the test network: a stop that went off keeps its number, but is written like a plain order from then on. */
function orderRow(o: Order): Dict {
  const waitsAt = hasFired(o) ? null : o.trigger;
  const isTakeProfit = o.tpsl === 'tp';
  const condition =
    waitsAt === null ? 'Triggered' : `Price ${o.buy === isTakeProfit ? 'below' : 'above'} ${text(waitsAt).replace(/\.0$/, '')}`;
  const plain = o.tif === 'LiquidationMarket' || o.tif === 'FrontendMarket' ? 'Market' : 'Limit';
  return {
    coin: o.coin,
    side: o.buy ? 'B' : 'A',
    limitPx: text(o.price),
    sz: text(o.size),
    oid: o.oid,
    timestamp: hasFired(o) ? o.statusAt : o.at,
    triggerCondition: o.trigger === null ? 'N/A' : condition,
    isTrigger: waitsAt !== null,
    triggerPx: text(waitsAt ?? 0n),
    children: [],
    isPositionTpsl: false,
    reduceOnly: o.reduceOnly,
    orderType: o.trigger === null ? plain : isTakeProfit ? 'Take Profit Market' : 'Stop Market',
    origSz: text(o.original),
    tif: hasFired(o) ? 'Gtc' : o.tif,
    cloid: o.cloid,
  };
}
const newestFirst = ({ world, view, account }: Its): Order[] => world.resting(account, view.change).reverse();
const openOrders = ({ world, view, account }: Its): Dict[] =>
  newestFirst({ world, view, account }).map((o) => {
    const { coin, side, limitPx, sz, oid, timestamp, origSz, cloid } = orderRow(o);
    return {
      coin,
      side,
      limitPx,
      sz,
      oid,
      timestamp,
      origSz,
      ...(o.reduceOnly ? { reduceOnly: true } : {}),
      ...(cloid === null ? {} : { cloid }),
    };
  });

/** External, seen on the test network: an immediate order the book could not fill whole ends as "filled", and `sz` says what was not. */
const statusOf = (o: Order): string => (o.status === 'canceled' && o.tif === 'Ioc' && o.size < o.original ? 'filled' : o.status);
const withStatus = (o: Order): Dict => ({ order: orderRow(o), status: statusOf(o), statusTimestamp: o.statusAt });
/** An order the status and the history do not know yet. */
const isLate = (world: World, view: View, o: Order): boolean => o.at + world.late.ordersMs > view.time;

function orderStatus({ world, view, account }: Its, { oid }: Body): unknown {
  const isCloid = typeof oid === 'string' && /^0x[0-9a-fA-F]{32}$/.test(oid);
  if (!isCloid && !isMoment(oid)) return undefined;
  const found = world.ordersOf(account, view.change).findLast((o) => (isCloid ? o.cloid === oid.toLowerCase() : o.oid === oid));
  return found && !isLate(world, view, found) ? { status: 'order', order: withStatus(found) } : { status: 'unknownOid' };
}

/**
 * External, seen on the test network: an order has a row for when it was open, with its whole size, one for when its stop went off, and one
 * for how it ended. Refused orders and liquidations have only the last.
 */
function historicalOrders({ world, view, account }: Its): Dict[] {
  const rows = [...account.orders.values()].flatMap(({ since, kept }) => {
    if (since > view.change || isLate(world, view, kept.at(since))) return [];
    const [first, last] = [kept.at(since), kept.at(view.change)];
    const opened: Order = { ...first, size: first.original, status: 'open', statusAt: first.at };
    if (last.status === 'open') return [withStatus(opened)];
    const wasOpen = last.tif !== 'LiquidationMarket' && (first.status === 'open' || statusOf(last) === 'filled');
    const fired = hasFired(last) ? [withStatus({ ...opened, status: 'triggered', statusAt: last.statusAt })] : [];
    return [...(wasOpen ? [withStatus(opened)] : []), ...fired, withStatus(last)];
  });
  return rows
    .sort((a, b) => Number(a.statusTimestamp) - Number(b.statusTimestamp))
    .reverse()
    .slice(0, 2_000);
}

// ---- what an account did ----

const fillsOf = (view: View, account: Account): Dict[] => shown(account.fills, view).map((r) => r.row);
/** What the account won or lost, however much was paid in or out. */
function profit(world: World, account: Account, change: number): D {
  const done = account.fills.filter((r) => r.change <= change).map(({ row }) => d(String(row.closedPnl)) - d(String(row.fee)));
  const open = [...account.positions.at(change)].map(([coin, p]) => world.upnl(coin, p, change));
  return sum([...done, ...open, ...account.funding.filter((r) => r.change <= change).map(fundingOf)]);
}

function portfolio({ world, view, account }: Its): unknown {
  const start = account.ledger[0]?.time ?? view.time;
  const spans = { Day: DAY, Week: 7 * DAY, Month: 30 * DAY, AllTime: view.time };
  const rows = Object.entries(spans).map(([name, span]) => {
    const from = Math.min(view.time, Math.max(start, view.time - span));
    const times = [...new Set([0, 1, 2, 3, 4].map((i) => from + Math.floor(((view.time - from) * i) / 4)))];
    const changes = times.map((t) => Math.min(view.change, world.changeAt(t)));
    const base = profit(world, account, changes[0] ?? 0);
    const data = {
      accountValueHistory: changes.map((c, i) => [times[i], usd(world.value(account, c))]),
      pnlHistory: changes.map((c, i) => [times[i], usd(profit(world, account, c) - base)]),
      vlm: usd(valueOf(fillsOf(view, account).filter((f) => Number(f.time) >= from))),
    };
    return [name, data] as const;
  });
  return [
    ...rows.map(([name, data]) => [name[0]?.toLowerCase() + name.slice(1), data]),
    ...rows.map(([name, data]) => [`perp${name}`, data]),
  ];
}

function userRole({ world, view, account }: Its): Dict {
  const isAgent = (a: Account): boolean => a.agents.at(view.change).some((x) => x.address === account.address && x.until > view.time);
  const owner = [...world.accounts.values()].find((a) => a.since <= view.change && isAgent(a));
  if (owner) return { role: 'agent', data: { user: owner.address } };
  return { role: world.known(account.address, view.change) ? 'user' : 'missing' };
}

const NEEDED_FOR_A_CODE = d('10000');
function referral({ view, account }: Its): Dict {
  const volume = valueOf(fillsOf(view, account));
  const totals = {
    cumVlm: usd(volume),
    unclaimedRewards: '0.0',
    claimedRewards: '0.0',
    builderRewards: text(near(account.rewards.at(view.change), 8)),
  };
  const referrerState =
    volume < NEEDED_FOR_A_CODE
      ? { stage: 'needToTrade', data: { required: usd(NEEDED_FOR_A_CODE - volume) } }
      : { stage: 'needToCreateCode' };
  return { referredBy: null, ...totals, referrerState, rewardHistory: [], tokenToState: [[0, totals]] };
}

/** The venue's own published fees. The engine takes the first tier from everybody. */
const RATES = { cross: '0.00045', add: '0.00015', spotCross: '0.0007', spotAdd: '0.0004' };
const FEE_SCHEDULE = {
  ...RATES,
  tiers: {
    vip: [
      { ntlCutoff: '5000000.0', cross: '0.0004', add: '0.00012', spotCross: '0.0006', spotAdd: '0.0003', trialMinAccountValue: '1000.0' },
      { ntlCutoff: '25000000.0', cross: '0.00035', add: '0.00008', spotCross: '0.0005', spotAdd: '0.0002', trialMinAccountValue: '3000.0' },
    ],
    mm: [{ makerFractionCutoff: '0.005', add: '-0.00001', trialMinAccountValue: '300000.0' }],
  },
  referralDiscount: '0.04',
  stakingDiscountTiers: [
    { bpsOfMaxSupply: '0.0', discount: '0.0' },
    { bpsOfMaxSupply: '0.0001', discount: '0.05' },
  ],
};
function userFees({ world, view, account }: Its): Dict {
  const dateOf = (time: number): string => new Date(time).toISOString().slice(0, 10);
  const mine = fillsOf(view, account);
  const all = shown(world.trades, view).map((r) => r.row);
  const days = Array.from({ length: 15 }, (_, i) => dateOf(view.time - (14 - i) * DAY));
  const on = (rows: readonly Dict[], date: string): Dict[] => rows.filter((r) => dateOf(Number(r.time)) === date);
  return {
    dailyUserVlm: days.map((date) => ({
      date,
      userCross: usd(valueOf(on(mine, date).filter((f) => f.crossed === true))),
      userAdd: usd(valueOf(on(mine, date).filter((f) => f.crossed !== true))),
      exchange: usd(valueOf(on(all, date))),
    })),
    feeSchedule: FEE_SCHEDULE,
    userCrossRate: RATES.cross,
    userAddRate: RATES.add,
    userSpotCrossRate: RATES.spotCross,
    userSpotAddRate: RATES.spotAdd,
    activeReferralDiscount: '0.0',
    trial: null,
    tokenToFeeTrialEscrow: [],
    nextTrialAvailableTimestamp: null,
    stakingLink: null,
    activeStakingDiscount: { bpsOfMaxSupply: '0.0', discount: '0.0' },
  };
}

function userRateLimit({ view, account }: Its): Dict {
  const volume = valueOf(fillsOf(view, account));
  const [used, cap] = [[...account.orders.values()].filter((o) => o.since <= view.change).length, 10_000 + Number(volume / ONE)];
  return { cumVlm: usd(volume), nRequestsUsed: used, nRequestsCap: cap, nRequestsSurplus: 0 };
}

function webData2({ world, view, account }: Its): Dict {
  const change = view.change;
  return {
    clearinghouseState: clearinghouseState({ world, view, account }),
    leadingVaults: [],
    totalVaultEquity: '0.0',
    openOrders: newestFirst({ world, view, account }).map(orderRow),
    agentAddress: null,
    agentValidUntil: null,
    cumLedger: usd(world.value(account, change) - profit(world, account, change)),
    meta: meta(world),
    assetCtxs: assetCtxs(world, view),
    serverTime: view.time,
    isVault: false,
    user: account.address,
    twapStates: [],
    spotState: { balances: [] },
    spotAssetCtxs: [],
  };
}

const USDC = {
  name: 'USDC',
  szDecimals: 8,
  weiDecimals: 8,
  index: 0,
  tokenId: `0x${'0'.repeat(32)}`,
  isCanonical: true,
  evmContract: null,
  fullName: null,
  deployerTradingFeeShare: '0.0',
};

const ANSWERS: Readonly<Record<string, Answer>> = {
  meta,
  metaAndAssetCtxs: (world, view) => [meta(world), assetCtxs(world, view)],
  allPerpMetas: (world) => [meta(world)],
  spotMeta: () => ({ universe: [], tokens: [USDC] }),
  allMids,
  l2Book,
  candleSnapshot: marketData,
  recentTrades: marketData,
  exchangeStatus: (_world, view) => ({ specialStatuses: null, time: view.time }),
  // Only the venue's own markets, which stand as null.
  perpDexs: () => [null],
  /** Seen: for each market what this venue and others will pay next, by the venue's name. */
  predictedFundings: (world, view) =>
    assetCtxs(world, view).map(({ funding }, i) => [
      world.markets[i]?.name,
      [['HlPerp', { fundingRate: funding, nextFundingTime: (Math.floor(view.time / HOUR) + 1) * HOUR, fundingIntervalHours: 1 }]],
    ]),
  fundingHistory: (world, view, body) => {
    if (typeof body.coin !== 'string') return undefined;
    const rates = world.fundingRates.get(body.coin);
    return rates ? page(rates, { view, body, most: 500 }) : null;
  },

  clearinghouseState: forUser(clearinghouseState),
  spotClearinghouseState: forUser(() => ({ balances: [] })),
  activeAssetData: forUser(activeAssetData),
  webData2: forUser(webData2),
  openOrders: forUser(openOrders),
  frontendOpenOrders: forUser(({ world, view, account }) => newestFirst({ world, view, account }).map(orderRow)),
  orderStatus: forUser(orderStatus),
  historicalOrders: forUser(historicalOrders),
  userFills: forUser(({ view, account }) => fillsOf(view, account).slice(-2_000).reverse()),
  // External: "only the 10000 most recent fills are available".
  userFillsByTime: forUser(({ view, account }, body) => page(shown(account.fills, view).slice(-10_000), { view, body, most: 2_000 })),
  userTwapSliceFills: forUser(() => []),
  userTwapSliceFillsByTime: forUser(() => []),
  twapHistory: forUser(() => []),
  userFunding: forUser(({ view, account }, body) => page(account.funding, { view, body: { startTime: 0, ...body }, most: 500 })),
  // External, seen on the test network: 2,000 rows, though the page speaks of 500.
  userNonFundingLedgerUpdates: forUser(({ view, account }, body) =>
    page(account.ledger, { view, body: { startTime: 0, ...body }, most: 2_000 }),
  ),
  extraAgents: forUser(({ view, account }) =>
    account.agents
      .at(view.change)
      .filter((a) => a.until > view.time)
      .map((a) => ({ name: a.name, address: a.address, validUntil: a.until })),
  ),
  approvedBuilders: forUser(({ view, account }) =>
    [...account.approvals.at(view.change)].filter(([, fee]) => fee > 0).map(([builder]) => builder),
  ),
  maxBuilderFee: forUser(({ view, account }, { builder }) =>
    isAddress(builder) ? (account.approvals.at(view.change).get(builder.toLowerCase()) ?? 0) : undefined,
  ),
  userAbstraction: forUser(({ view, account }) => account.mode.at(view.change)),
  userRole: forUser(userRole),
  referral: forUser(referral),
  userFees: forUser(userFees),
  userRateLimit: forUser(userRateLimit),
  portfolio: forUser(portfolio),
  delegatorSummary: forUser(() => ({ delegated: '0.0', undelegated: '0.0', totalPendingWithdrawal: '0.0', nPendingWithdrawals: 0 })),
  userVaultEquities: forUser(() => []),
};

/** The answer to a read, `undefined` where the venue would call the question unreadable (HTTP 422), or `null` (HTTP 500). */
export function info(world: World, view: View, body: Record<string, unknown>): unknown {
  const answer = typeof body.type === 'string' && Object.hasOwn(ANSWERS, body.type) ? ANSWERS[body.type] : undefined;
  // Only the venue's own markets exist here, called ''.
  return answer && body.dex ? null : answer?.(world, view, body);
}
