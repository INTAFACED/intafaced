/**
 * "What can hurt me?", worst first: how far a price has to go, what that costs, and how much of the account that is. What a move does,
 * which stop counts and what goes together is worked out by the sums today's desk answers with (`features/trade/risk/hurt.ts`).
 * What nobody can tell is said, and has no cost.
 */
import { closedBy } from '@intafaced/venue-contracts';
import { add, compare, dec, ratio, SCALE, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import {
  coverOf,
  exitsOf,
  isLive,
  liquidationAfterStops,
  marketOf,
  moveBy,
  percentMove,
  standingOf,
  stopToOffer,
  weekendOf,
  type Cover,
  type HurtAccount,
} from '../../../features/trade/risk/hurt';
import { stopPastLiquidation } from '../../../features/trade/screen/futures/stop-past-liquidation';
import { nearestStep } from '../../../features/trade/screen/futures/ticket-size';
import { exitWrongSide } from '../../../features/trade/screen/futures/venue-protect-logic';
import { priceStepOf } from '../../../features/trade/screen/perps/price-step';
import { liquidationDistance } from '../../../features/trade/screen/futures/position-urgency';
import type { VenueFill, VenuePosition } from '../../../features/trade/venue-api';
import { owedTo } from '../../base/owed-to';
import { clearOfEnd, onOurServer } from '../../base/cover';
import { firedWay } from '../../base/fired';
import { isLarge, stopAway } from '../../base/offer';
import { stopNoun } from '../../base/stop-words';
import type { Danger, Draft, DraftImpact, Fired, MarketId, Quote, Time } from '../../plug';
import type { Leaving } from '../../plug/waits';
import { firedOf } from '../orders/fired-of';
import { leaves } from '../orders/leaves';
import { clock, coinOf } from '../orders/names';
import { against, costsOnly, mostOf } from './most';
import { bare, cash, num, pct, shareOf, some } from './words';

export interface Around {
  readonly account: HurtAccount;
  readonly fills: readonly VenueFill[] | null;
  /** Null: not known, and then no share of it is said. */
  readonly equity: Scaled | null;
  /** What the trade makes at its one stop from its entry on, as its own row says it. Null: that isn't known, or it has several. */
  readonly atStop: (market: MarketId) => Scaled | null;
  /** What leaving at the market costs, in hundredths of a percent. */
  readonly leaveBps: (market: MarketId) => Scaled | null;
  /** Why it takes no orders now, in words. Null: it does. */
  readonly closed: (market: MarketId) => string | null;
  /** The last order there has no answer yet, so nothing new may go out. */
  readonly silent: (market: MarketId) => boolean;
  readonly funding: (market: MarketId) => Quote['funding'];
  readonly now: Time;
  /** Read from an address alone, where the stops that our server holds never show. Then the title speaks of the exchange's list, which is read. */
  readonly addressOnly?: true;
}
interface Ranked extends Danger {
  readonly rank: number;
  readonly weight: Scaled;
}

const TENTH = SCALE / 10n;
const HALF = SCALE / 2n;
/** As good as at the liquidation price, and not there yet: the exchange has taken nothing for itself. */
const HAIR = SCALE / 1_000_000_000n;
/** The jump that is reckoned with after a time without a price from outside. */
const GAP = SCALE / 20n;
const SOON_MS = 2 * 86_400_000;
const HOURS_A_DAY = 24n;

/** A price that goes nowhere is no case to tell of. */
const moved = (move: Scaled): Pick<Danger, 'move'> => (move === ZERO ? {} : { move: str(move) });
const worth = (one: VenuePosition): Scaled => times(dec(one.size) ?? ZERO, dec(one.markPrice) ?? ZERO);

/** How far the price can go against what is left after the stop of a part. Null: nothing closes it, or the exchange doesn't say enough. */
function leftUntil(account: HurtAccount, one: VenuePosition): Scaled | null {
  const at = dec(liquidationAfterStops(account, one)?.at ?? null);
  const mark = dec(one.markPrice);
  return at === null || mark === null ? null : ratio(one.side === 'long' ? sub(mark, at) : sub(at, mark), mark);
}

/** 3% away, or closer where that would be a large loss or past half the way to liquidation. On the market's step. Null: none can be offered. */
export function shield({ account, equity }: Pick<Around, 'account' | 'equity'>, one: VenuePosition): Draft | null {
  const market = marketOf(account, one.symbol);
  const usual = stopToOffer(one);
  const mark = dec(one.markPrice) ?? ZERO;
  const least = dec(stopAway('0.03', { value: str(worth(one)), equity: equity === null ? null : str(equity) })) ?? ZERO;
  const near = add(mark, times(mark, against(one, least)));
  const wanted = usual === null ? null : str((dec(usual) ?? ZERO) > near === (one.side === 'long') ? (dec(usual) ?? ZERO) : near);
  if (!market || wanted === null) return null;
  const at = nearestStep(wanted, priceStepOf(market, wanted), 'down');
  const side = one.side === 'long' ? 'buy' : 'sell';
  const end = one.liquidationPrice.known ? one.liquidationPrice.value : null;
  const wrong =
    (dec(at) ?? ZERO) <= ZERO ||
    exitWrongSide(side, 'stop_loss', at, one.markPrice) ||
    stopPastLiquidation({ side, stop: at, liquidation: end, reduceOnly: false });
  return wrong ? null : { do: 'protect', market: one.symbol, stop: at, target: 'keep' };
}

/**
 * What makes a trade safe: the stop it has already, for all of it, where that covers a part and stands at one price. One that the liquidation comes before moves
 * only as far as it must, because how much room the trade gets is the person's own plan. Otherwise a new one is offered.
 */
function mend(
  around: Pick<Around, 'account' | 'equity' | 'fills'>,
  one: VenuePosition,
  cover: Cover = coverOf(one, around.account, around.fills),
): Draft | null {
  const { kind, not, price } = cover;
  const market = marketOf(around.account, one.symbol);
  if (not?.worth === 'late' && market && one.markPrice) {
    const liquidation = one.liquidationPrice.known ? one.liquidationPrice.value : null;
    const stop = clearOfEnd({ side: one.side, liquidation, mark: one.markPrice }, (near) => priceStepOf(market, near));
    if (stop !== null) return { do: 'protect', market: one.symbol, stop, target: 'keep' };
  }
  const stops = exitsOf(one, around.account).filter(({ by }) => by === 'stop');
  return kind === 'part' && not === null && price !== null && stops.every((x) => compare(dec(x.price) ?? ZERO, dec(price) ?? ZERO) === 0)
    ? { do: 'protect', market: one.symbol, stop: price, target: 'keep' }
    : shield(around, one);
}

/**
 * What the way from the price now to each of its stops that counts does, the nearest first, its way out paid. Null: that fee isn't known, or the
 * stops don't close all of it.
 */
function toStops(around: Around, one: VenuePosition, bps = around.leaveBps(one.symbol)): Scaled | null {
  if (bps === null) return null;
  const mark = dec(one.markPrice) ?? ZERO;
  // One the price has passed already should have fired. Counted, it would look like a gain and make the loss smaller than it is.
  const ahead = ({ price }: { readonly price: string }): boolean =>
    one.side === 'long' ? (dec(price) ?? ZERO) < mark : (dec(price) ?? ZERO) > mark;
  const stops = exitsOf(one, around.account).filter((exit) => exit.by === 'stop' && exit.worth === 'counts' && ahead(exit));
  const met = closedBy({ side: one.side, size: dec(one.size) ?? ZERO }, 'stop', stops.map(standingOf));
  if (met.bare > ZERO) return null;
  return sumOf(
    met.parts.map(({ exit, size }) => {
      const now = times(size, sub(mark, dec(one.entryPrice) ?? ZERO));
      return sub(leaves(one, str(size), exit.price, bps), one.side === 'long' ? now : -now);
    }),
  );
}

/** The same in a few words, for a list. */
const SHORT: Record<NonNullable<Cover['not']>['worth'], (name: string, guard: string) => string> = {
  late: (name, guard) => `${name}: the ${guard} comes too late`,
  limit: (name, guard) => `${name}: a fast move can jump over the ${guard}`,
  server: (name, guard) => `${name}: the ${guard} isn’t at the exchange`,
  unsure: (name, guard) => `${name}: the ${guard} may come too late`,
};
/** Why a stop that is there doesn't protect. */
const WHY: Record<NonNullable<Cover['not']>['worth'], (name: string, at: string, guard: string) => string> = {
  late: (name, at, guard) => `Your ${name} ${guard} at ${at} doesn’t clear the liquidation`,
  limit: (name, at, guard) => `Your ${name} ${guard} at ${at} is a limit order, so a fast move can jump over it`,
  server: (name, at, guard) => `Your ${name} ${guard} at ${at} waits on our server and not at the exchange`,
  unsure: (name, at, guard) => `Nobody can tell whether your ${name} ${guard} at ${at} comes before the liquidation`,
};

const sized = (size: string): string => num(dec(size) ?? ZERO);
/** A stop that fired and still has a part to go: whole, for a list, and for what stays when the page closes. */
function firedSays(name: string, side: VenuePosition['side'], { trigger, done, left }: Fired): Record<'whole' | 'short' | 'stays', string> {
  const [did, goes, does] = firedWay(side);
  const guard = stopNoun(side);
  const part = done !== null && (dec(done) ?? ZERO) > ZERO ? `${sized(done)} is ${did}, and ` : '';
  return {
    whole: `Your ${name} ${guard}${trigger === null ? '' : ` at ${sized(trigger)}`} fired. ${part}${sized(left)} is still ${goes}, at no guaranteed price`,
    // Home's list has room for some 40 letters beside its button
    short: `${name} ${guard} fired, still ${does} ${sized(left)}`,
    stays: `The ${guard} on ${name} fired, and ${sized(left)} is still ${goes}.`,
  };
}

function ranked(around: Around): Ranked[] {
  const { account, equity } = around;
  const out: Ranked[] = [];
  const put = (rank: number, weight: Scaled, one: Danger) => void out.push({ ...one, rank, weight });
  const ready = (market: MarketId) => around.closed(market) === null && !around.silent(market);
  const half = (market: MarketId): Draft | null => (ready(market) ? { do: 'close', market, share: '0.5', kind: 'market' } : null);
  const share = (cost: Scaled): string => {
    const part = equity !== null && equity > ZERO ? ratio(cost, equity) : null;
    return part === null ? '' : `, ${shareOf(part)} of equity`;
  };
  /** "≈−$4,201, 42% of equity" */
  const loss = (cost: Scaled): string => `≈−${cash(cost)}${share(cost)}`;
  const weekendByPosition = new Map(weekendOf(account).positions.map((x) => [x.position, x.close]));

  for (const one of account.positions) {
    const market = one.symbol;
    const name = coinOf(market);
    const way = one.side === 'long' ? 'lower' : 'higher';
    const goes = (move: Scaled): string => `if it ${one.side === 'long' ? 'falls' : 'rises'} ${pct(move > ZERO ? move : ZERO)}`;
    const value = worth(one);
    const far = dec(liquidationDistance(one));
    const cover = coverOf(one, account, around.fills);
    const near = far !== null && far < TENTH;
    const size = dec(one.size) ?? ZERO;
    const covered = dec(cover.covers) ?? ZERO;
    /** A stop closes a part of it on the way, and no other stop is in doubt: then that part loses no more than to its stop. */
    const inPart = cover.kind === 'part' && cover.not === null && covered > ZERO && covered < size;
    const lossAt = (move: Scaled) => costsOnly(account, one, move, inPart);
    /** How far the price has to go until the exchange closes it: with a part closed by its stop, what is left can stand longer. */
    const reach = inPart ? leftUntil(account, one) : far;
    const toEnd = reach === null || reach > HALF ? null : mostOf(account, one, reach, inPart);
    /** Until that price, as the trade's own page counts it. What the exchange may keep beyond it, with a shared margin all of the account, is the worst of it. */
    const until = toEnd === null || reach === null || reach <= HAIR ? null : lossAt(sub(reach, HAIR));
    const atEnd = (cost: Scaled): string =>
      until !== null && until > ZERO && until < cost ? `≈−${cash(until)} by its price, at worst ${loss(cost)}` : `at worst ${loss(cost)}`;
    const guard = stopNoun(one.side);
    const stops = cover.kind === 'whole';
    if (!stops) {
      const fires = firedOf(one, account.orders ?? []);
      const fired = fires && firedSays(name, one.side, fires);
      const fix = !fired && ready(market) ? mend(around, one, cover) : null;
      const why = fired
        ? fired.whole
        : cover.not !== null
          ? WHY[cover.not.worth](name, num(dec(cover.not.price) ?? ZERO), guard)
          : cover.kind === 'lost'
            ? `Your ${name} ${guard} is gone`
            : covered > ZERO
              ? `The ${guard} on ${name} covers ${num(covered)} of ${num(size)}`
              : cover.kind === 'unread'
                ? `${name} has no ${guard} at the exchange`
                : `${name} has no ${guard}`;
      const kind = fired ? 'stop fired' : cover.not?.worth === 'late' ? 'late stop' : 'no stop';
      const unread = far === null && !(!one.liquidationPrice.known && one.liquidationPrice.none);
      // An end farther away than half the price is none one can picture, so half of it is said instead.
      const [move, cost] = toEnd !== null ? [reach!, toEnd] : unread ? [TENTH, lossAt(TENTH)] : [HALF, lossAt(HALF)];
      const then =
        cost === null
          ? 'What that can cost can’t be worked out right now'
          : `${pct(move > ZERO ? move : ZERO)} ${way}${toEnd === null ? '' : ' · Liquidation'}: ${toEnd === null ? loss(cost) : atEnd(cost)}${inPart ? `, if that ${guard} fills` : ''}`;
      put(near || fired ? 0 : 1, cost ?? value, {
        kind,
        market,
        words: `${why}. ${then}.${unread ? ' Its liquidation price isn’t known right now.' : ''}`,
        cost: cost === null ? null : str(cost),
        title: fired
          ? fired.short
          : cover.not !== null
            ? SHORT[cover.not.worth](name, guard)
            : covered > ZERO
              ? `${name}: ${num(sub(size, covered))} of ${num(size)} has no ${guard}`
              : cover.kind === 'unread' && !around.addressOnly
                ? `${name}: not every ${guard} is read yet`
                : `${name} has no ${guard}`,
        when: toEnd === null ? goes(move) : `at worst, ${goes(move)}`,
        ...moved(against(one, move > ZERO ? move : ZERO)),
        fix: fired ? null : fix,
      });
    } else {
      if (near)
        put(0, toEnd ?? value, {
          kind: 'near liquidation',
          market,
          words: `${name} is ${pct(far > ZERO ? far : ZERO)} from its liquidation. ${toEnd === null ? 'What that costs can’t be worked out right now' : `Without its ${guard} that is ${atEnd(toEnd)}`}.`,
          cost: toEnd === null ? null : str(toEnd),
          title: `${name} is ${pct(far > ZERO ? far : ZERO)} from liquidation`,
          when: `at worst there, without its ${guard}`,
          ...moved(against(one, far > ZERO ? far : ZERO)),
          far: str(far > ZERO ? far : ZERO),
          fix: half(market),
        });
      const [ahead, whole] = [toStops(around, one), around.atStop(market)];
      const at = dec(cover.price) ?? ZERO;
      const away = ratio(bare(sub(dec(one.markPrice) ?? ZERO, at)), dec(one.markPrice) ?? ZERO) ?? ZERO;
      const lost = ahead !== null && ahead < ZERO ? -ahead : ZERO;
      // Until the fee is read the way there alone tells whether it is much, so that nobody hears first that it can be left alone.
      const least = ahead ?? toStops(around, one, ZERO);
      const much = equity !== null && least !== null && isLarge(str(-least), str(equity));
      // what is lost from now on is what somebody asks; that the trade as a whole may still have made something is said beside it, by its name
      const since = whole === null ? '' : ` From its entry it then ${whole < ZERO ? `lost ≈${cash(whole)}` : `made ≈${cash(whole)}`}.`;
      put(ahead === null || much ? 1 : 2, lost, {
        kind: 'stop',
        market,
        words: `${name} ${pct(away)} ${way}: ${ahead === null ? `what its ${guard} costs isn’t known right now` : `${loss(lost)} from now if it fills at the ${guard}`}.${since}`,
        cost: lost > ZERO ? str(lost) : null,
        title: much ? `${name}: a large loss at its ${guard}` : `${name}: what its ${guard} costs`,
        when: `from now, ${goes(away)}`,
        ...moved(against(one, away)),
        fix: much ? half(market) : null,
      });
      if (equity !== null && value > equity * 2n)
        put(1, value / 1000n, {
          kind: 'slip',
          market,
          words: `Your ${name} ${guard} can slip. 0.1% past ${num(at)} costs ≈${cash(value / 1000n)} more.`,
          cost: str(value / 1000n),
          fix: null,
        });
    }
    const shut = around.closed(market);
    if (shut !== null)
      put(1, value / 10n, {
        kind: 'closed market',
        market,
        words: `${name} takes no orders now: ${shut.charAt(0).toLowerCase()}${shut.slice(1)} You can’t get out until it opens${stops ? `, and its ${guard} may not work` : ''}.`,
        cost: null,
        fix: null,
      });
    const pause = weekendByPosition.get(one);
    if (
      pause &&
      Date.parse(pause.closesAt) - around.now < SOON_MS &&
      (pause.reopensAt === null || Date.parse(pause.reopensAt) > around.now)
    ) {
      // The price can jump over a stop, so none counts here.
      const cost = costsOnly(account, one, GAP);
      const begun = Date.parse(pause.closesAt) <= around.now;
      const when = begun ? (pause.reopensAt === null ? 'right now' : `until ${clock(pause.reopensAt)}`) : `from ${clock(pause.closesAt)}`;
      put(1, cost ?? value / 20n, {
        kind: 'weekend',
        market,
        words: `${name} has no price from outside ${when}. ${cost === null ? 'What a jump of 5% costs can’t be worked out right now' : `A jump of 5% ${way} costs ${loss(cost)}, also past a ${guard}`}.`,
        cost: cost === null ? null : str(cost),
        when: `if it jumps ${pct(GAP)} ${one.side === 'long' ? 'down' : 'up'}`,
        ...moved(against(one, GAP)),
        ...(pause.reopensAt === null ? {} : { until: Date.parse(pause.reopensAt) }),
        fix: half(market),
      });
    }
    const funding = around.funding(market);
    const rate = dec(funding?.rate ?? null);
    if (funding && rate !== null && funding.everyHours > 0) {
      const paid = (against(one, times(value, rate)) * -HOURS_A_DAY) / BigInt(Math.max(1, Math.round(funding.everyHours)));
      const own = dec(one.margin) ?? ZERO;
      // more than a tenth of a percent of the position each day, or a hundredth of the money behind it
      if (paid > value / 1000n || (own > ZERO && paid * 100n > own))
        put(2, paid, {
          kind: 'funding',
          market,
          words: `${name} funding is ≈−${cash(paid)} a day at this rate.`,
          cost: str(paid),
          title: `${name}: funding costs you`,
          when: 'a day at this rate',
          fix: half(market),
        });
    }
  }
  for (const one of together(around, half, loss)) out.push(one);
  return out;
}

/** What several positions do at once. */
function together({ account, equity }: Around, half: (market: MarketId) => Draft | null, loss: (cost: Scaled) => string): Ranked[] {
  const { positions } = account;
  // Where nobody knows what the account is worth, a liquidation can't be ruled out either, and that is said.
  if (positions.length < 2 || (equity !== null && equity <= ZERO)) return [];
  const side = (which: 'long' | 'short') => sumOf(positions.filter((one) => one.side === which).map(worth));
  const [up, down] = [side('long'), side('short')];
  const major = up >= down ? 'long' : 'short';
  const same = positions.filter((one) => one.side === major).sort((a, b) => (worth(a) > worth(b) ? -1 : 1));
  const fix = same.map((one) => half(one.symbol)).find((one) => one !== null) ?? null;
  const [worst] = [true, false]
    .map((falls) => ({ falls, ran: moveBy(account, () => percentMove('20', falls)) }))
    .map(({ falls, ran }) => ({ falls, ran, lost: -dec(ran.change)!, fell: ran.closes.some((one) => one.by === 'liquidation') }))
    .sort((a, b) => (a.lost > b.lost ? -1 : 1));
  if (worst && worst.lost > ZERO && (worst.fell || worst.ran.unknown.length > 0 || (equity !== null && worst.lost * 5n > equity))) {
    const blind = worst.ran.unknown.length > 0;
    return [
      {
        rank: 1,
        weight: worst.lost,
        kind: 'crash',
        market: null,
        words: `Everything 20% ${worst.falls ? 'lower' : 'higher'}: ${blind ? 'what that costs can’t be worked out right now, and a liquidation can’t be ruled out' : `${worst.fell ? 'at worst ' : ''}${loss(worst.lost)}${worst.fell ? '. That liquidates you' : `, stop losses included`}`}.`,
        cost: blind ? null : str(worst.lost),
        ...moved(worst.falls ? -SCALE / 5n : SCALE / 5n),
        fix,
      },
    ];
  }
  const [most, least] = up >= down ? [up, down] : [down, up];
  const net = sub(most, least);
  if (equity === null || net * 100n < add(up, down) * 60n || net * 2n <= equity) return [];
  return [
    {
      rank: 1,
      weight: net / 10n,
      kind: 'one way',
      market: null,
      words: `${some(same.length, 'position')} of ${positions.length} win only if prices ${major === 'long' ? 'rise' : 'fall'}. 10% the other way, before stop losses: ${loss(net / 10n)}.`,
      cost: str(net / 10n),
      ...moved(major === 'long' ? -TENTH : TENTH),
      fix,
    },
  ];
}

const ordered = (list: readonly Ranked[]): Danger[] =>
  [...list]
    .sort((a, b) => a.rank - b.rank || (a.weight > b.weight ? -1 : a.weight < b.weight ? 1 : 0))
    .map(({ rank: _rank, weight: _weight, ...one }) => one);

export const dangersOf = (around: Around): Danger[] => ordered(ranked(around));

const sameLiq = (a: VenuePosition['liquidationPrice'], b: VenuePosition['liquidationPrice']): boolean =>
  a.known && b.known ? a.value === b.value : !a.known && !b.known && a.none === b.none;

function rankedBillDangers(impact?: DraftImpact): Ranked[] {
  return (impact?.billsInDanger ?? []).map((b) => {
    const { names, together } = owedTo(impact!, b);
    const shortVal = dec(b.shortfallAfter) ?? ZERO;
    const when = b.dueDays < 0 ? 'overdue' : b.dueDays === 0 ? 'due today' : b.dueDays === 1 ? 'due tomorrow' : `due in ${b.dueDays}d`;
    return {
      rank: 0,
      weight: shortVal,
      kind: 'bill',
      market: null,
      title: `${names}: ${cash(shortVal)} short`,
      when: b.beforeLiquidation ? `${when}, before any liquidation` : when,
      cost: b.shortfallAfter,
      words: `With this trade: ${together ? `${names} are ${cash(shortVal)} short together (${when})` : `${b.name} (${when}) is ${cash(shortVal)} short`}${b.beforeLiquidation ? ' — before any liquidation' : ''}.`,
      fix: null,
      draft: true as const,
    };
  });
}

export const billDangersOf = (impact?: DraftImpact): Danger[] => ordered(rankedBillDangers(impact));

/**
 * The same with the trade that is being drafted, as if it had gone through.
 * Counts the draft's own market, every OTHER shared-margin trade whose liquidation moved (never erasing known warnings on unknown projections), and any upcoming bills breached.
 */
export function dangersAfter(around: Around, then: HurtAccount, market: MarketId, impact?: DraftImpact): Danger[] {
  const now = ranked(around);
  const own = /^(?:no stop|stop fired|near liquidation|late stop|stop)$/;
  const beforeByMarket = new Map(around.account.positions.map((one) => [one.symbol, one]));
  const movedOther = new Set<MarketId>();
  for (const pos of then.positions) {
    if (pos.symbol === market) continue;
    const prev = beforeByMarket.get(pos.symbol);
    // Only replace an existing warning when the projected liquidation is actually known (or proven none); never erase a known warning with an unknown projection.
    if (prev && (pos.liquidationPrice.known || pos.liquidationPrice.none) && !sameLiq(prev.liquidationPrice, pos.liquidationPrice)) {
      movedOther.add(pos.symbol);
    }
  }
  const afterAll = ranked({ ...around, account: then, atStop: (id) => (id === market ? null : around.atStop(id)) });
  const nowKeysForMoved = new Set(
    now
      .filter((one) => one.market !== null && movedOther.has(one.market) && own.test(one.kind))
      .map((one) => `${one.market}:${one.kind}:${one.words}`),
  );
  const added = afterAll
    .filter((one) => one.market !== null && (one.market === market || movedOther.has(one.market)) && own.test(one.kind))
    .map((one) => {
      if (one.market === market) return { ...one, words: `With this trade: ${one.words}`, fix: null, draft: true as const };
      const unchanged = nowKeysForMoved.has(`${one.market}:${one.kind}:${one.words}`);
      return unchanged ? one : { ...one, words: `With this trade: ${one.words}`, fix: null, draft: true as const };
    });
  const billDangers = rankedBillDangers(impact);
  return ordered([
    ...now.filter((one) => (one.market !== market && (one.market === null || !movedOther.has(one.market))) || !own.test(one.kind)),
    ...added,
    ...billDangers,
  ]);
}

const joined = (parts: readonly string[]): string =>
  parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '');

/** What stands at the exchange when the last page closes, and what doesn't. A stop that can't be counted on is no stop here. */
export function leavingOf(around: Pick<Around, 'account' | 'equity' | 'fills' | 'closed' | 'silent'>): Leaving {
  const { account, fills } = around;
  const exits = account.positions.flatMap((one) => exitsOf(one, account)).filter((one) => one.worth !== 'server');
  const stops = exits.filter((one) => one.by === 'stop').length;
  const targets = exits.length - stops;
  const orders = (account.orders ?? []).filter((one) => isLive(one) && !one.reduceOnly).length;
  const covers = account.positions.map((one) => ({ one, cover: coverOf(one, account, fills), fired: firedOf(one, account.orders ?? []) }));
  const open = covers.filter(({ cover }) => cover.kind !== 'whole').sort((a, b) => (worth(a.one) > worth(b.one) ? -1 : 1));
  const fired = open.filter((one) => one.fired);
  const part = open.filter(({ cover, fired }) => !fired && cover.kind === 'part');
  // Until the stops that our server holds are read too, nobody can say that there is none.
  const unread = open.filter(({ cover, fired }) => !fired && cover.kind === 'unread');
  const rest = open.filter(({ cover, fired }) => !fired && cover.kind !== 'part' && cover.kind !== 'unread');
  // It stands, so nobody says that there is none.
  const [ours, none] = [
    rest.filter(({ cover }) => cover.not?.worth === 'server'),
    rest.filter(({ cover }) => cover.not?.worth !== 'server'),
  ];
  const noneWord = 'stop loss';
  const there = [
    stops && `${stops} ${stops === 1 ? 'stop loss' : 'stop losses'}`,
    targets && some(targets, 'take profit'),
    orders && some(orders, 'order'),
  ].filter((one): one is string => Boolean(one));
  const words = [
    there.length > 0
      ? `${joined(there)} ${stops + targets + orders === 1 ? 'stays' : 'stay'} at the exchange.`
      : 'No open orders at the exchange.',
    ...fired.flatMap(({ one, fired }) => (fired ? [firedSays(coinOf(one.symbol), one.side, fired).stays] : [])),
    none.length > 0
      ? `${none.length > 2 ? `${none.length} positions` : joined(none.map(({ one }) => coinOf(one.symbol)))} ${none.length === 1 ? 'has' : 'have'} no ${noneWord} you can count on.`
      : '',
    ours.length > 0
      ? onOurServer(ours.length > 2 ? `${ours.length}` : joined(ours.map(({ one }) => coinOf(one.symbol))), ours.length > 1)
      : '',
    unread.length > 0 ? `Not every stop loss on ${joined(unread.map(({ one }) => coinOf(one.symbol)))} is read yet.` : '',
    ...part.map(
      ({ one, cover }) =>
        `The ${stopNoun(one.side)} on ${coinOf(one.symbol)} covers only ${num(dec(cover.covers) ?? ZERO)} of ${num(dec(one.size) ?? ZERO)}.`,
    ),
  ];
  // what is being sold already needs no stop from anybody
  const first = open.find((one) => !one.fired);
  return {
    words: words.filter(Boolean).join(' '),
    stays: { stops, targets, orders },
    // Our service watches the orders that wait and asks by message: none of them needs a page.
    ends: 0,
    bare: open.map(({ one }) => one.symbol),
    fix:
      first && around.closed(first.one.symbol) === null && !around.silent(first.one.symbol) ? mend(around, first.one, first.cover) : null,
  };
}
