/**
 * Margin put into a trade that has its own, or taken out of it. What fits, and what the exchange wants kept, is the exchange's own answer.
 * The price at which it would close the trade by force follows from the one it gives now: only the money behind the trade changes.
 */
import { keys, type VenueIsolatedMargin, type VenuePosition } from '../../../features/trade/plain';
import { centsDown, centsUp } from '../../base/cents.ts';
import { mul } from '../../base/dec.ts';
import type { Draft, Preview } from '../../plug';
import { add, compare, dec, str, sub, ZERO } from './amounts';
import { backed, behindAt, endAt, endNow, type End } from './end';
import { belowZero } from './aside';
import { freeAfter, freesIn, positionIn, type Facts } from './facts';
import { MARGIN_PLACES, NO_RATE } from './in-dollars';
import { CHANGED, first, newDraft, no, same, type Planned, type Step } from './plan';
import { blank, onlyCancels, onlyCancelsWhy, tooLate, type Found, type Judged } from './rules';
import { paidIn } from './names';
import { cents, coinOf, shown, tradesCoins, type Refusal } from './words';

type Margin = Extract<Draft, { do: 'margin' }>;

export interface MarginOrder {
  readonly position: VenuePosition;
  readonly amount: string;
}

/**
 * A limit as it stands beside the amount that is typed: whole cents, never more than comes out or less than has to stay. People type dollars, so where the
 * list counts in another dollar coin it is what that coin is worth.
 */
function limitOf(value: string, way: 'down' | 'up', { asset }: Pick<VenueIsolatedMargin, 'asset'>, rate = '1'): string {
  const worth = dec(mul(value, rate, way === 'up' ? 'ceil' : 'floor')) ?? ZERO;
  const whole = str((way === 'up' ? centsUp : centsDown)(worth));
  return rate === '1' ? `${shown(whole)} ${asset}` : `$${cents(whole)}`;
}

/** Where the exchange closes the trade by force once this much more is behind it, or less. */
export function endWith(now: VenueIsolatedMargin, f: Pick<Facts, 'market'>, change: Margin['change'], amount: string): End {
  const end = endNow(now.liquidationPrice);
  // More money behind it never brings that price back. How far away it was is not known, so with less money it may.
  if (end === 'none') return change === 'add' ? 'none' : 'unknown';
  const trade = backed(now, f);
  const by = dec(amount);
  if (end === 'unknown' || !trade || by === null) return 'unknown';
  const cash = behindAt(trade, dec(end.at)!);
  return endAt(trade, change === 'add' ? add(cash, by) : sub(cash, by), f);
}

/**
 * How much has to go in, or can come out, for the exchange to close the trade at this price and no other. In whole cents, and never so that it
 * would close it earlier. In dollars, as it is typed. Null: it is there already, or it can't be told.
 */
export function marginTo(f: Facts, price: string): { readonly change: Margin['change']; readonly amount: string } | null {
  const { ownMargin: now, rate = '1' } = f;
  const end = now ? endNow(now.liquidationPrice) : 'unknown';
  const trade = now ? backed(now, f) : null;
  const to = dec(price);
  if (typeof end !== 'object' || !trade || to === null || to < ZERO || rate === null) return null;
  const more = sub(behindAt(trade, to), behindAt(trade, dec(end.at)!));
  const amount = more > ZERO ? centsUp(dec(mul(str(more), rate, 'ceil'))!) : centsDown(dec(mul(str(-more), rate, 'floor'))!);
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
  const { rate } = f;
  if (rate === null) {
    stops('account', NO_RATE, `What ${paidIn(f.market)} is worth in dollars isn't known right now, so this margin can't be changed yet.`);
    return { problems, order: null, preview: figures() };
  }
  const limit = (value: string, way: 'down' | 'up') => limitOf(value, way, now, rate);
  const adds = draft.change === 'add';
  const most = adds ? now.free : now.removable;
  const asked = dec(draft.amount);
  const room = centsDown(dec(most) ?? ZERO);
  // Whoever asked for the most gets what still comes out. It never grows: what they read is the highest it can be.
  const amount = draft.most && !adds && asked !== null && room > ZERO && asked > (dec(most) ?? ZERO) ? room : asked;
  const asks = amount !== null && amount > ZERO;
  const fits = asks && compare(amount, dec(most) ?? ZERO) <= 0;
  if (onlyCancels(f)) stops('market', ...onlyCancelsWhy(f, `${coin} only lets you cancel orders right now.`));
  if (!asks) stops('size', 'next.no_amount', adds ? 'How much do you want to add?' : 'How much do you want to take out?');
  else if (places(str(amount)) > MARGIN_PLACES)
    stops('size', 'next.margin_places', `${now.asset} has at most ${MARGIN_PLACES} digits after the point.`);
  else if (!fits && adds) stops('size', 'next.margin_above_free', `You have ${limit(now.free, 'down')} free.`);
  else if (!fits)
    stops(
      'size',
      'next.margin_above_removable',
      (dec(now.removable) ?? ZERO) > ZERO
        ? `At most ${limit(now.removable, 'down')} can come out: the exchange wants ${limit(now.minimumMargin, 'up')} kept in this trade.`
        : `Nothing can come out now: the exchange wants ${limit(now.minimumMargin, 'up')} kept in this trade.`,
    );
  const before = endNow(now.liquidationPrice);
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
      words: `The exchange would then close this trade near ${shown(after!.at)}, before your stop at ${shown(late.trigger!.price)} can fill.`,
      weight: 'warns',
    });
  const change = adds ? amount : -(amount ?? ZERO);
  const own = { margin: now.margin, free: now.free };
  const said = dec(now.free)!;
  const was = said > ZERO ? said : belowZero(f, symbol, false);
  const account = blank(f).before;
  const used = dec(account.marginUsed);
  return {
    problems,
    order: problems.some((one) => one.weight === 'stops') ? null : { position, amount: str(amount!) },
    preview: figures({
      liquidation: {
        before: typeof before === 'object' ? before.at : null,
        after: after !== null && typeof after === 'object' ? after.at : null,
      },
      ...(after === 'none' ? { noLiquidationAfter: true } : {}),
      ...(fits
        ? {
            after: {
              ...account,
              free: freeAfter([freesIn(f, -change!)]),
              marginUsed: used === null ? null : str(add(used, change!)),
            },
          }
        : {}),
      ownMargin: {
        asset: now.asset,
        most,
        keeps: now.minimumMargin,
        ...(before === 'none' ? { safe: true as const } : {}),
        before: own,
        after: fits ? { margin: str(add(dec(own.margin)!, change!)), free: freeAfter([{ said, was, by: -change! }]) } : null,
      },
    }),
  };
}

const wordsOf = (
  { change, most }: Pick<Margin, 'change' | 'most'>,
  { amount, position }: MarginOrder,
  { liquidation, noLiquidationAfter, ownMargin }: Preview,
): string => {
  const { asset } = ownMargin!;
  const name = `your ${coinOf(position.symbol)} ${position.side}`;
  const { before, after: then } = liquidation;
  return [
    change === 'add'
      ? `Add ${shown(amount)} ${asset} of margin to ${name}.`
      : most
        ? `Take the most margin out of ${name}, up to ${shown(amount)} ${asset}.`
        : `Take ${shown(amount)} ${asset} of margin out of ${name}.`,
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
  const judged = judgeMargin(draft, f);
  const { problems, order, preview } = judged;
  if (!order) {
    const why = first(problems)!;
    return no(why.refused, why.words);
  }
  const { symbol } = f.market;
  const direction = draft.change === 'add' ? 'add' : 'remove';
  const { amount, position } = order;
  /** What was read and confirmed. Judged again it can only become less, and only where the most was asked for. */
  const reviewed: Margin = { ...draft, amount };
  const name = `${coinOf(symbol)} ${position.side}`;
  // One name for this one review: however often it goes out, it is one change.
  const changeKey = keys.isolatedMargin(f.owner, symbol, direction, newDraft());
  const said = (change: Pick<Margin, 'change' | 'most'>, its: MarginOrder, { preview: figures, problems: found }: Judged<MarginOrder>) =>
    [wordsOf(change, its, figures), ...found.map((one) => one.words)].join(' ');
  const stepOf = (goes: string): Step => {
    const what = `${shown(goes)} ${preview.ownMargin!.asset} of margin`;
    return {
      do: 'act',
      intent: { kind: 'update_isolated_margin', symbol, direction, amount: goes, changeKey },
      key: changeKey,
      gone: [],
      removesStop: false,
      words: draft.change === 'add' ? `${what} went into your ${name}` : `${what} came out of your ${name}`,
    };
  };
  return {
    ok: true,
    plan: {
      market: symbol,
      preview,
      words: said(draft, order, judged),
      steps: [stepOf(amount)],
      spends: true,
      closes: false,
      again: (now): Refusal | null => (same(position, positionIn(now)) ? first(judgeMargin(reviewed, now).problems) : CHANGED),
      ...(draft.most && draft.change === 'take'
        ? {
            goesNow: (now: Facts) => {
              const then = judgeMargin(reviewed, now);
              // Said as it goes, so that a lost answer is told with the amount that was sent.
              return then.order
                ? { steps: [stepOf(then.order.amount)], words: said({ change: 'take' }, then.order, then) }
                : first(then.problems)!;
            },
          }
        : {}),
    },
  };
}
