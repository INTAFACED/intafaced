/**
 * One public account in the shape the app's list of dangers takes. What an address alone can't tell stays null, and never becomes a zero or a
 * "no". Nothing here knows a rule of its own.
 */
import { dec, ZERO, type Scaled } from '../../../customer/src/data/decimal';
import type { HurtAccount, HurtMarket } from '../../../customer/src/features/trade/risk/hurt';
import type { VenueOrder, VenuePosition } from '../../../customer/src/features/trade/venue-api';
import type { Around } from '../../../customer/src/next/live/risk/dangers';
import type { Reading } from '../../../customer/src/next/night';
import type { Facts } from '../../../customer/src/next/night/facts';
import { ONE, div, figures, mul, parse, sum, text, type Rules } from '../../../customer/src/next/night/sums';
import type { PublicAccount, PublicOrder, PublicPosition } from '@intafaced/account-reader';

const LIST = /^([^:]+):/;
const listOf = (coin: string): string => LIST.exec(coin)?.[1] ?? '';
/** The app's name of a future. A coin that is bought outright keeps its own. */
export const symbolOf = (coin: string): string => (/^[@#]|\//.test(coin) ? coin : `${coin}-PERP`);

const MODES = { 'by list': 'standard', 'one for all': 'unified', portfolio: 'portfolio_margin', unknown: null } as const;

/** External: the exchange writes no price with more decimals than six less those of the size, and none with more than five figures. */
const PRICE_DECIMALS = 6;
const PRICE_FIGURES = 5;
/** The adapter of the app rounds what has to be kept up to this step. */
const RATE_STEP = parse('0.00000001');

export function tiersOf({ steps }: Pick<Rules, 'steps'>) {
  let rate = 0n;
  let less = 0n;
  return steps.map(({ from, maxLeverage }) => {
    const half = div(ONE, 2n * BigInt(maxLeverage) * ONE, 'ceil');
    const next = ((half + RATE_STEP - 1n) / RATE_STEP) * RATE_STEP;
    less += mul(from, next - rate, 'floor');
    rate = next;
    return {
      fromNotional: text(from),
      maxLeverageBps: maxLeverage * 10_000,
      maintenanceRate: text(rate),
      maintenanceDeduction: text(less),
    };
  });
}

function marketOf(rules: Rules, mark: bigint | null): HurtMarket {
  const list = listOf(rules.coin);
  const decimals = PRICE_DECIMALS - rules.sizeDecimals;
  return {
    symbol: symbolOf(rules.coin),
    tickSize: decimals > 0 ? `0.${'1'.padStart(decimals, '0')}` : '1',
    priceSignificantFigures: PRICE_FIGURES,
    marginTiers: { known: true, value: tiersOf(rules) },
    marginAccount: list ? { known: true, value: { name: list, collateralAsset: rules.money, marginMode: 'cross' } } : { known: false },
    listedBy: list ? { known: true, value: { kind: 'hip3', name: list } } : { known: false },
    // Nobody says here when a stock's own exchange is shut. The night's judge says it in a note of its own.
    session: { known: false },
    mark: mark === null ? { known: false } : { known: true, value: text(mark) },
  };
}

function positionOf(one: PublicPosition, mark: bigint | null): VenuePosition {
  const cost = one.side === 'long' ? one.value - one.profit : one.value + one.profit;
  return {
    symbol: symbolOf(one.coin),
    side: one.side,
    size: text(one.size),
    entryPrice: text(div(cost, one.size)),
    markPrice: text(mark ?? div(one.value, one.size)),
    unrealisedPnl: text(one.profit),
    marginMode: one.marginOwn ? 'isolated' : 'cross',
    // The exchange counts the open profit into the money set apart for a trade, and the app leaves it out.
    margin: text(one.marginOwn ? one.margin - one.profit : one.margin),
    leverageBps: one.leverage * 10_000,
    liquidationPrice: one.forcedClose === null ? { known: false, none: true } : { known: true, value: text(one.forcedClose) },
  };
}

const ROLES = { stop: 'stop_loss', target: 'take_profit', limit: 'unknown', unknown: 'unknown' } as const;
function orderOf(one: PublicOrder): VenueOrder {
  return {
    venueOrderId: one.id,
    venueClientOrderId: null,
    symbol: symbolOf(one.coin),
    side: one.side,
    type: one.trigger !== null && !one.triggersLimit ? 'market' : 'limit',
    timeInForce: 'GTC',
    price: text(one.price),
    amount: text(one.size),
    filled: '0',
    remaining: text(one.size),
    averagePrice: null,
    status: 'open',
    locked: '0',
    lockedAsset: 'USDC',
    reduceOnly: one.closesOnly,
    ...(one.trigger === null
      ? {}
      : {
          trigger: {
            price: text(one.trigger),
            source: 'mark',
            role: ROLES[one.kind],
            state: 'waiting' as const,
            triggeredAt: null,
            failure: null,
          },
        }),
  };
}

export const openIn = ({ places }: Pick<PublicAccount, 'places'>): PublicPosition[] => places.flatMap(({ positions }) => [...positions]);

/**
 * What the trading account is worth, as the app counts it: the one balance of an account that shares its money, else the exchange's own list.
 * Null: it can't be told.
 */
export function equityOf({ places, terms }: PublicAccount): bigint | null {
  if (terms.marginMode === 'one for all')
    return terms.dollars === null ? null : terms.dollars + sum(openIn({ places }).map(({ profit }) => profit));
  const own = places.find(({ list }) => list === '');
  if (terms.marginMode !== 'by list' || own === undefined) return null;
  return own.equity + sum(own.positions.filter(({ marginOwn }) => marginOwn).map(({ margin }) => margin));
}

/** What the money all trades share has left above what they must keep. Null where our sums and the exchange's don't agree. */
function sharedLeft(facts: Facts, mode: HurtAccount['mode']): string | null {
  if (!facts.money || facts.blind || facts.doubts.some(({ what }) => what === 'margin')) return null;
  const place = facts.places.find(({ pos }) =>
    pos.some(({ market, iso }) => iso === null && (mode === 'unified' || listOf(market) === '')),
  );
  if (place === undefined) return null;
  const { shared, needs } = figures(place, facts.look);
  return text(shared - needs);
}

export function aroundOf({ account, look }: Reading, facts: Facts): Around {
  const { terms } = account;
  const open = openIn(account);
  const rules = open.flatMap(({ coin }) => look.market(coin) ?? []);
  const bySymbol = new Map(open.map(({ coin }) => [symbolOf(coin), coin]));
  const live = (symbol: string) => look.live(bySymbol.get(symbol) ?? symbol);
  const mode = terms.marginMode === null ? null : MODES[terms.marginMode];
  const equity = equityOf(account);
  const taker = (symbol: string): Scaled | null => {
    const rate = look.market(bySymbol.get(symbol) ?? symbol)?.takerRate;
    return rate === undefined ? null : rate * 10_000n;
  };
  return {
    account: {
      positions: open.filter(({ size }) => size > 0n).map((one) => positionOf(one, look.mark(one.coin))),
      orders: account.orders.map(orderOf),
      // A stop that waits on our own server shows nowhere in public. So "no stop at the exchange" is all that may be said.
      protections: null,
      markets: rules.map((one) => marketOf(one, look.mark(one.coin))),
      mode,
      crossAvailable: sharedLeft(facts, mode),
    },
    fills: null,
    equity: equity === null ? null : (dec(text(equity)) ?? ZERO),
    // From the entry on it would need every fee and all funding so far, and a public account doesn't show them.
    atStop: () => null,
    leaveBps: taker,
    closed: () => null,
    silent: () => false,
    addressOnly: true,
    funding: (symbol) => {
      const price = live(symbol);
      return price === null ? null : { rate: text(price.funding), everyHours: 1, next: look.now };
    },
    now: look.now,
  };
}
