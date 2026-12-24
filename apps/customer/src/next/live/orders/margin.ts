/**
 * Margin put into a trade that has its own, or taken out of it. What fits, and what the exchange wants kept, is the exchange's own answer.
 * The price at which it would close the trade by force follows from the one it gives now: only the money behind the trade changes.
 */
import { liquidationPriceOf, maintenanceMarginOf, type DeductedMarginTier } from '@intafaced/venue-contracts';
import { keys, type VenueIsolatedMargin, type VenuePosition } from '../../../features/trade/plain';
import { roundScaled } from '../../../data/decimal';
import { tiersOf } from '../../../features/trade/risk/hurt';
import type { Draft, Preview } from '../../plug';
import { add, compare, dec, str, sub, times, ZERO, type Scaled } from './amounts';
import { positionIn, type Facts } from './facts';
import { CHANGED, first, newDraft, no, same, type Planned, type Step } from './plan';
import { blank, onlyCancels, tooLate, type Found, type Judged } from './rules';
import { coinOf, shown, tradesCoins, type Refusal } from './words';

type Margin = Extract<Draft, { do: 'margin' }>;
/** The exchange counts margin in millionths of a dollar. */
const MOST_PLACES = 6;

export interface MarginOrder {
  readonly position: VenuePosition;
  readonly amount: string;
}

/** In whole cents, never more than comes out or less than has to stay. */
const toCent = (value: string, way: 'down' | 'up'): string => {
  const amount = dec(value) ?? ZERO,
    down = roundScaled(amount, 2, 'down');
  return shown(str(way === 'up' && down < amount ? add(down, CENT) : down));
};

type End = { readonly at: string } | 'none' | 'unknown';
const endNow = ({ liquidationPrice: end }: VenueIsolatedMargin): End =>
  end.known ? ((dec(end.value) ?? ZERO) > ZERO ? { at: end.value } : 'none') : end.none ? 'none' : 'unknown';

interface Backed {
  /** Below zero for a short. */
  readonly size: Scaled;
  readonly tiers: readonly DeductedMarginTier[];
}
const backed = (now: VenueIsolatedMargin, { market }: Pick<Facts, 'market'>): Backed | null => {
  const tiers = tiersOf(market);
  const size = dec(now.size);
  return tiers === null || size === null || size <= ZERO ? null : { tiers, size: now.side === 'long' ? size : -size };
};
/** What has to stand behind the trade for the exchange to close it at exactly this price: all it wants kept there, less what the trade is worth. */
const behindAt = ({ size, tiers }: Backed, price: Scaled): Scaled => {
  const worth = times(size, price);
  return sub(maintenanceMarginOf(tiers, worth < ZERO ? -worth : worth), worth);
};

/** Where the exchange closes the trade by force once this much more is behind it, or less. */
export function endWith(now: VenueIsolatedMargin, f: Pick<Facts, 'market'>, change: Margin['change'], amount: string): End {
  const end = endNow(now);
  // More money behind it never brings that price back. How far away it was is not known, so with less money it may.
  if (end === 'none') return change === 'add' ? 'none' : 'unknown';
  const trade = backed(now, f);
  const by = dec(amount);
  if (end === 'unknown' || !trade || by === null) return 'unknown';
  const cash = behindAt(trade, dec(end.at)!);
  const at = liquidationPriceOf({
    ...trade,
    cash: change === 'add' ? add(cash, by) : sub(cash, by),
    step: dec(f.market.tickSize) ?? 1n,
  });
  return at === null ? 'unknown' : at <= ZERO ? 'none' : { at: str(at) };
}

const CENT = dec('0.01')!;
/**
 * How much has to go in, or can come out, for the exchange to close the trade at this price and no other. In whole cents, and never so that it
 * would close it earlier. Null: it is there already, or it can't be told.
 */
export function marginTo(f: Facts, price: string): { readonly change: Margin['change']; readonly amount: string } | null {
  const { ownMargin: now } = f;
  const end = now ? endNow(now) : 'unknown';
  const trade = now ? backed(now, f) : null;
  const to = dec(price);
  if (typeof end !== 'object' || !trade || to === null || to < ZERO) return null;
  const more = sub(behindAt(trade, to), behindAt(trade, dec(end.at)!));
  const amount = more > ZERO ? ((more + CENT - 1n) / CENT) * CENT : (-more / CENT) * CENT;
  return amount === ZERO ? null : { change: more > ZERO ? 'add' : 'take', amount: str(amount) };
}

const places = (amount: string): number => amount.split('.')[1]?.replace(/0+$/, '').length ?? 0;

export function judgeMargin(draft: Margin, f: Facts): Judged<MarginOrder> {
  const { symbol } = f.market;
  const coin = coinOf(symbol);
  const problems: Found[] = [];
  const stops = (field: Found['field'], code: string, words: string) => problems.push({ field, code, words, weight: 'stops' });
  const figures = (more: Partial<Preview> = {}): Preview => ({ ...blank(f), ...more, problems });
  const position = positionIn(f);
  if (tradesCoins(symbol) || !position) {
    stops('market', 'next.nothing_open', tradesCoins(symbol) ? 'A coin you own has no margin.' : `You have no open trade in ${coin}.`);
    return { problems, order: null, preview: figures() };
  }
  if (position.marginMode !== 'isolated') {
    stops(
      'market',
      'next.margin_shared',
      `Your ${coin} ${position.side} shares the margin of your whole account, so all your free money holds it already.`,
    );
    return { problems, order: null, preview: figures() };
  }
  const { ownMargin: now } = f;
  if (!now) {
    // Undefined: it is on its way. Null: it was asked for, and nothing came.
    stops(
      'account',
      'next.margin_unread',
      now === null ? "What this trade holds can't be read right now." : 'Reading what this trade holds.',
    );
    return { problems, order: null, preview: figures() };
  }
  const adds = draft.change === 'add';
  const most = adds ? now.free : now.removable;
  const amount = dec(draft.amount);
  const asks = amount !== null && amount > ZERO;
  const fits = asks && compare(amount, dec(most) ?? ZERO) <= 0;
  if (onlyCancels(f)) stops('market', 'next.market_cancel_only', `${coin} only lets you cancel orders right now.`);
  if (!asks) stops('size', 'next.no_amount', adds ? 'How much do you want to add?' : 'How much do you want to take out?');
  else if (places(str(amount)) > MOST_PLACES)
    stops('size', 'next.margin_places', `${now.asset} has at most ${MOST_PLACES} digits after the point.`);
  else if (!fits && adds) stops('size', 'next.margin_above_free', `You have ${toCent(now.free, 'down')} ${now.asset} free.`);
  else if (!fits)
    stops(
      'size',
      'next.margin_above_removable',
      (dec(now.removable) ?? ZERO) > ZERO
        ? `At most ${toCent(now.removable, 'down')} ${now.asset} can come out: the exchange wants ${toCent(now.minimumMargin, 'up')} ${now.asset} kept in this trade.`
        : `Nothing can come out now: the exchange wants ${toCent(now.minimumMargin, 'up')} ${now.asset} kept in this trade.`,
    );
  const before = endNow(now);
  const after = fits ? endWith(now, f, draft.change, str(amount)) : null;
  if (after === 'unknown')
    problems.push({
      field: 'market',
      code: 'next.end_unknown',
      words: "Where the exchange would close this trade by force afterwards can't be told right now.",
      weight: 'warns',
    });
  // Less margin can put that price in front of a stop, which then never comes to its turn.
  const late = !adds && after !== null && typeof after === 'object' ? tooLate(position, f.orders, after.at)[0] : undefined;
  if (late && typeof after === 'object')
    problems.push({
      field: 'size',
      code: 'next.older_stop_too_late',
      words: `The exchange would then close this trade near ${shown(after!.at)}, before your stop at ${shown(late.trigger!.price)} is reached.`,
      weight: 'warns',
    });
  const change = adds ? amount : -(amount ?? ZERO);
  const own = { margin: now.margin, free: now.free };
  const account = blank(f).before;
  const moved = (from: string | null, by: Scaled) => (from === null ? null : str(add(dec(from)!, by)));
  return {
    problems,
    order: problems.some((one) => one.weight === 'stops') ? null : { position, amount: str(amount!) },
    preview: figures({
      liquidation: {
        before: typeof before === 'object' ? before.at : null,
        after: after !== null && typeof after === 'object' ? after.at : null,
      },
      ...(after === 'none' ? { noLiquidationAfter: true } : {}),
      ...(fits ? { after: { ...account, free: moved(account.free, -change!), marginUsed: moved(account.marginUsed, change!) } } : {}),
      ownMargin: {
        asset: now.asset,
        most,
        keeps: now.minimumMargin,
        ...(before === 'none' ? { safe: true as const } : {}),
        before: own,
        after: fits ? { margin: str(add(dec(own.margin)!, change!)), free: str(sub(dec(own.free)!, change!)) } : null,
      },
    }),
  };
}

const wordsOf = (
  { change }: Margin,
  { amount, position }: MarginOrder,
  { liquidation, noLiquidationAfter, ownMargin }: Preview,
): string => {
  const { asset } = ownMargin!;
  const name = `your ${coinOf(position.symbol)} ${position.side}`;
  const { before, after: then } = liquidation;
  return [
    change === 'add' ? `Add ${shown(amount)} ${asset} of margin to ${name}.` : `Take ${shown(amount)} ${asset} of margin out of ${name}.`,
    ...(noLiquidationAfter
      ? ['Then no price can make the exchange close it by force.']
      : then === null
        ? []
        : [
            before === null
              ? `The exchange then closes it by force at ${shown(then)}.`
              : `The exchange then closes it by force at ${shown(then)}, where that is ${shown(before)} now.`,
          ]),
  ].join(' ');
};

export function planMargin(draft: Margin, f: Facts): Planned {
  const { problems, order, preview } = judgeMargin(draft, f);
  if (!order) {
    const why = first(problems)!;
    return no(why.refused, why.words);
  }
  const { symbol } = f.market;
  const direction = draft.change === 'add' ? 'add' : 'remove';
  const words = [wordsOf(draft, order, preview), ...problems.map((one) => one.words)].join(' ');
  const { amount, position } = order;
  const what = `${shown(amount)} ${preview.ownMargin!.asset} of margin`;
  const name = `${coinOf(symbol)} ${position.side}`;
  const step: Step = {
    do: 'act',
    intent: {
      kind: 'update_isolated_margin',
      symbol,
      direction,
      amount,
      // One name for this one review: however often it goes out, it is one change.
      changeKey: keys.isolatedMargin(f.owner, symbol, direction, newDraft()),
    },
    key: '',
    gone: [],
    removesStop: false,
    words: draft.change === 'add' ? `${what} went into your ${name}` : `${what} came out of your ${name}`,
  };
  const intent = step.intent as Extract<typeof step.intent, { kind: 'update_isolated_margin' }>;
  return {
    ok: true,
    plan: {
      market: symbol,
      preview,
      words,
      steps: [{ ...step, key: intent.changeKey }],
      spends: true,
      closes: false,
      again: (now): Refusal | null => (same(position, positionIn(now)) ? first(judgeMargin(draft, now).problems) : CHANGED),
    },
  };
}
