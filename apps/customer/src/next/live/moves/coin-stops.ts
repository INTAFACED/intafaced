/**
 * The stop on a coin a person owns. The exchange has none for coins, so our service watches the price, also while no page is open, and
 * sells at the market when it gets there: at most what the person still has, once. Setting one again under the same name is the same stop,
 * so an answer that was lost never makes a second one. A target needs nothing of this: it is an order to sell that waits at the exchange.
 */
import { div, mul } from '@intafaced/money-math';
import { add, dec, str, sub, ZERO, type Scaled } from '../../../data/decimal';
import { canonical, onStep, protectionClientId, type Acting, type SpotConditionalView, type VenueApi } from '../../../features/trade/plain';
import type { ApiResult } from '../../../shared/api';
import type { Dec, Draft, Outcome, Preview, Problem, Short } from '../../plug';
import { refusedAs, shown, type Refusal } from '../orders/words';
import { downTo, getsCents, paysCents, refusal, upTo } from './coin-figures';
import { createRuleEngine, NOTHING, refused, sameAmount } from './rule-engine';

type Protect = Extract<Draft, { do: 'protect' }>;
const BPS = dec('10000')!;

/** One that will still sell when its price comes, or is selling now. */
const WATCHES: ReadonlySet<string> = new Set(['placing', 'open', 'armed', 'firing']);
export type StopRow = Pick<
  SpotConditionalView,
  'id' | 'kind' | 'symbol' | 'side' | 'quantity' | 'status' | 'triggerPrice' | 'failure' | 'cancelReason' | 'createdAt'
>;
const GONE: ReadonlySet<string> = new Set(['cancelled', 'cancelling']);
export const stands = (one: StopRow): boolean => one.side === 'sell' && one.triggerPrice !== null && WATCHES.has(one.status);
/** One that today's desk tied to a target of its own: moving either would touch the other. */
const tied = (one: StopRow): boolean => one.kind !== 'stop_market' && one.kind !== 'stop_limit';

/** What is known about the coin a stop is for. Null: that couldn't be read. */
export interface CoinNow {
  readonly base: string;
  readonly quote: string;
  readonly lot: string;
  readonly least: string | null;
  readonly step: (at: string) => string;
  /** What somebody pays for it now. */
  readonly bid: string | null;
  /** All of it that lies here, also what a sale that waits keeps aside. */
  readonly has: Scaled;
  /** What selling at the market takes, the exchange's fee and ours, in hundredths of a percent. */
  readonly bps: Scaled | null;
  /** What one of it cost, the fees of buying inside. */
  readonly cost: Scaled | null;
  readonly stops: readonly StopRow[] | null;
  /** The sale that waits nearest above. */
  readonly target: Dec | null;
  /** Whether our service may sell for this person. */
  readonly allowed: boolean | null;
  /** Whether they agreed to our fee, which is on what the stop sells. Null: that can't be read, and it stops nothing. */
  readonly agreed: boolean | null;
}
export interface CoinStopsDeps {
  readonly venue: () => VenueApi;
  readonly acting: () => Acting;
  readonly isCoin: (market: string) => boolean;
  /** What is known this moment, for a screen. */
  readonly glance: (market: string) => CoinNow | { readonly why: string };
  /** The same, asked again: for a review. */
  readonly fresh: (owner: string, market: string) => Promise<CoinNow | Refusal>;
  readonly standing: (market: string) => Short;
  readonly allow: (what: 'stops' | 'fee' | 'stops and fee') => { readonly words: string; readonly next: NonNullable<Problem['next']> };
  readonly moved?: () => void;
  readonly locks?: Pick<LockManager, 'request'>;
  readonly pause?: () => Promise<void>;
}

/** What selling this much at this price brings, every fee taken off, and that against what it cost. */
export function soldAt(size: Scaled, at: Scaled, { bps, cost }: Pick<CoinNow, 'bps' | 'cost'>) {
  const gross = mul(size, at, 'floor');
  const fee = bps === null ? null : div(mul(gross, bps, 'ceil'), BPS, 'ceil');
  const brings = fee === null ? null : sub(gross, fee);
  return { gross, fee, brings, made: brings === null || cost === null ? null : sub(brings, mul(size, cost, 'ceil')) };
}

// The same stop can be moved in place. The id alone would let a second tab remove a different price or size.
function sameStops(seen: readonly StopRow[], now: readonly StopRow[]) {
  return (
    seen.length === now.length &&
    seen.every((a) =>
      now.some(
        (b) =>
          a.id === b.id && a.kind === b.kind && a.triggerPrice === b.triggerPrice && a.quantity === b.quantity && a.status === b.status,
      ),
    )
  );
}

interface Judged {
  readonly seen: readonly StopRow[];
  readonly problems: readonly Problem[];
  /** Null: it is taken away. */
  readonly at: string | null;
  readonly size: string;
  readonly preview: Preview;
  readonly words: string;
}
type No = Extract<ApiResult<StopRow>, { ok: false }>;
type HeardFn = (
  ask: () => Promise<ApiResult<StopRow>>,
  shows: (rows: readonly StopRow[]) => StopRow | undefined,
) => Promise<{ readonly row: StopRow } | { readonly no: No } | 'nothing'>;

const coinOf = (market: string): string => market.split('-')[0]!;

export function createCoinStops(deps: CoinStopsDeps) {
  const { venue } = deps;
  /** The name of a stop that was asked for and never answered: asking for the same one again is the same stop. */
  const open = new Map<string, string>();
  let clientSeq = 0;

  const isMine = (draft: Draft): draft is Protect => draft.do === 'protect' && deps.isCoin(draft.market);

  function judge(draft: Protect, now: CoinNow): Judged {
    const { base, quote, stops, bid } = now;
    const problems: Problem[] = [];
    const stop = (field: Problem['field'], words: string, more: Partial<Problem> = {}) =>
      void problems.push({ field, words, weight: 'stops', ...more });
    const size = downTo(now.has, now.lot);
    const old = (stops ?? []).filter(stands);
    const was = [...new Set(old.map((one) => canonical(one.triggerPrice!)))];
    const wasWords = was.map(shown).join(' and ');

    if (draft.target !== 'keep') stop('target', `A target on a coin is an order to sell that waits: “sell ${base.toLowerCase()} at …”.`);
    if (stops === null) stop('stop', 'Your stops on coins can’t be read right now, so none can be changed. Try again in a moment.');
    if (old.some(tied))
      stop(
        'stop',
        `Your ${base} has a stop and a target tied together from today’s desk. Cancel that pair there first, then set a new stop.`,
      );

    let at: string | null = null;
    if (draft.stop === 'keep') stop('stop', 'Say at which price it sells.');
    else if (draft.stop === 'none') {
      if (stops !== null && old.length === 0) stop('stop', `There is no stop on your ${base}.`);
    } else {
      const even = draft.stop === 'entry' ? evenAt(size, now) : null;
      if (draft.stop === 'entry' && even === null) stop('stop', `What your ${base} cost isn’t known here, so type the price.`);
      const asked = draft.stop === 'entry' ? even : draft.stop;
      const price = dec(asked ?? undefined);
      if (size <= ZERO)
        stop('market', now.has > ZERO ? `You have less than one step of ${shown(now.lot)} ${base}.` : `You have no ${base} here.`);
      if (asked !== null && (price === null || price <= ZERO)) stop('stop', 'Set a price above zero.');
      else if (asked !== null && price !== null) {
        const step = now.step(asked);
        if (!onStep(asked, step)) stop('stop', `Prices in ${base} move in steps of ${shown(step)}.`);
        const nearest = dec(bid);
        if (nearest === null) stop('stop', `There is no price for ${base} right now, so a stop can’t be checked. Try again in a moment.`);
        else if (price >= nearest)
          stop('stop', `${shown(asked)} is not below the price of now, ${shown(bid!)}. To sell now, sell it at the price of now.`);
        const least = dec(now.least);
        if (size > ZERO && least !== null && mul(size, price, 'floor') < least)
          stop(
            'stop',
            `At ${shown(asked)} all of it is worth less than ${shown(now.least!)} ${quote}, the smallest order the exchange takes.`,
          );
        at = canonical(asked);
      }
      // The sale is turned down when the stop is reached, unless the wallet agreed to our fee by then. So both are asked for now, at once.
      if (problems.length === 0 && (now.allowed === false || now.agreed === false)) {
        const { words, next } = deps.allow(now.allowed !== false ? 'fee' : now.agreed === false ? 'stops and fee' : 'stops');
        stop('account', words, { next });
      }
      if (problems.length === 0 && now.allowed === null)
        stop('account', 'It can’t be read right now whether we may sell for you. Try again in a moment.');
    }

    const sold = at === null || size <= ZERO ? null : soldAt(size, dec(at)!, now);
    const standing = deps.standing(draft.market);
    const words =
      at === null
        ? `Take the stop at ${wasWords} away. Nothing sells your ${shown(str(size))} ${base} then when its price falls.`
        : [
            `${was.length > 0 && was.join() !== at ? `Your stop goes from ${wasWords} to ${shown(at)}. ` : ''}As soon as ${base} trades at ${shown(at)} or lower, ${shown(str(size))} ${base} is sold at the market` +
              (sold?.brings ? `, for about ${getsCents(sold.brings)} ${quote} after fees of about ${paysCents(sold.fee!)} ${quote}` : '') +
              '.',
            'The exchange has no stops for coins: our service watches the price for you, also when this page is closed. If a sale of yours holds the coin by then, that sale is cancelled first.',
          ].join(' ');
    return {
      problems,
      seen: old.map((row) => ({ ...row })),
      at,
      size: str(size),
      words,
      preview: {
        ...NOTHING,
        problems,
        size: at === null ? null : str(size),
        value: sold ? str(sold.gross) : null,
        fee: sold?.fee ? str(sold.fee) : null,
        ...(sold?.brings ? { arrives: { asset: quote, amount: str(sold.brings) } } : {}),
        ifStop: sold?.made != null ? str(sold.made) : null,
        exits: { stop: at ?? (draft.stop === 'none' ? null : (was[0] ?? null)), target: now.target },
        before: standing,
        after: standing,
      },
    };
  }

  /** The first price on the market's step at which nothing is lost, every fee paid. */
  function evenAt(size: Scaled, { bps, cost, step }: CoinNow): string | null {
    if (bps === null || cost === null || size <= ZERO) return null;
    const exact = div(mul(cost, BPS, 'ceil'), sub(BPS, bps), 'ceil');
    return str(upTo(exact, step(str(exact))));
  }

  // ---------------------------------------------------------------- sending it

  interface Old {
    readonly owner: string;
    readonly coin: string;
    readonly old: readonly StopRow[];
    readonly heard: HeardFn;
  }
  /** Each of these is taken off. The ones that wouldn't go, in words. `sells`: one whose price was reached counts as well, because it sells. */
  async function drop({ coin, old, heard }: Old, sells: boolean): Promise<{ words: string; lost: boolean }[]> {
    const all = await Promise.all(
      old.map(async (one) => {
        const name = `The stop in ${coin} at ${shown(canonical(one.triggerPrice ?? '0'))}`;
        const over = sells ? { words: `${name} was over before that: its price was reached. Look at your ${coin}.`, lost: false } : null;
        const gone = await heard(
          () => venue().cancelSpotOrder(one.id),
          (rows) => {
            const there = rows.find((row) => row.id === one.id);
            return there && !stands(there) ? there : undefined;
          },
        );
        if (gone === 'nothing') return { words: `${name} may still stand: there was no answer. Look at your ${coin}.`, lost: true };
        if ('row' in gone) return GONE.has(gone.row.status) ? null : over;
        if (gone.no.code === 'trade.spot_conditional_unknown') return null;
        if (gone.no.code === 'trade.spot_conditional_final') return over;
        return { words: `${name} may still stand: ${refusedAs(gone.no).words}`, lost: false };
      }),
    );
    return all.filter((one) => one !== null);
  }

  async function takeAway(those: Old): Promise<Outcome> {
    const stays = await drop(those, true);
    if (stays.length === 0) return { result: 'accepted', filled: '0', price: null, orders: [], protected: false };
    const words = stays.map((one) => one.words).join(' ');
    return stays.some((one) => one.lost) ? { result: 'unanswered', words } : refused(refusal('next.stop_stays', words));
  }

  async function set(want: Old & { readonly market: string; readonly at: string; readonly size: string }): Promise<Outcome> {
    const { owner, market, coin, at, size, old, heard } = want;
    const stood = (id: string): Outcome => ({ result: 'accepted', filled: '0', price: null, orders: [id], protected: true });
    const unheard: Outcome = {
      result: 'unanswered',
      words: `No answer yet about the stop in ${coin} at ${shown(at)}. It may stand already: look at your ${coin} before you count on it.`,
    };
    const asWanted = (one: StopRow): boolean =>
      one.symbol === market && stands(one) && !tied(one) && sameAmount(one.triggerPrice, at) && sameAmount(one.quantity, size);
    const [only] = old;
    // The one that is there is moved: there is no moment without a stop, and none at which there are two.
    if (only && old.length === 1 && only.kind === 'stop_market' && only.status === 'armed' && sameAmount(only.quantity, size)) {
      if (asWanted(only)) return stood(only.id);
      const answer = await heard(
        () => venue().modifySpotOrder(only.id, { triggerPrice: at }),
        (rows) => rows.find((one) => one.id === only.id && asWanted(one)),
      );
      if (answer === 'nothing') return unheard;
      if ('row' in answer) return stood(answer.row.id);
      const why = refusedAs(answer.no);
      return refused({ ...why, words: `${why.words} Your stop at ${shown(canonical(only.triggerPrice ?? '0'))} is as it was.` });
    }
    // The new one first, then the old ones go. Two together sell no more than there is.
    const terms = [owner.toLowerCase(), market, at, size].join(' ');
    const name = open.get(terms) ?? protectionClientId(Date.now(), (clientSeq += 1));
    open.set(terms, name);
    const answer = await heard(
      async () => {
        const made = await venue().createSpotOrder({
          owner,
          symbol: market,
          kind: 'stop_market',
          side: 'sell',
          quantity: size,
          triggerPrice: at,
          clientOrderId: name,
        });
        if (!made.ok) return made;
        if (made.data.restsOn === 'engine') return { ok: true, data: made.data.conditional };
        return { ok: false, reason: 'error', message: 'Our service answered with something else than a stop. None stands.' };
      },
      (rows) => rows.find((one) => asWanted(one) && !old.some((each) => each.id === one.id)),
    );
    if (answer === 'nothing') return unheard;
    open.delete(terms);
    if ('no' in answer) return refused(refusedAs(answer.no));
    const { id, status } = answer.row;
    if (!WATCHES.has(status))
      return refused(refusal('next.stop_over', `The stop in ${coin} at ${shown(at)} is over already. Look at your ${coin}.`));
    const stays = await drop({ owner, coin, old: old.filter((one) => one.id !== id), heard }, false);
    const outcome = stood(id);
    if (stays.length === 0 || outcome.result !== 'accepted') return outcome;
    return {
      ...outcome,
      parts: [
        { market, words: `The stop in ${coin} at ${shown(at)} stands.`, state: 'done' },
        ...stays.map((one) => ({ market, words: one.words, state: one.lost ? ('unanswered' as const) : ('refused' as const) })),
      ],
    };
  }

  return createRuleEngine<Protect, CoinNow, Judged>({
    deps,
    isMine,
    judge,
    glanceField: 'account',
    notMine: refusal('next.not_for_coins', 'That can’t be done with a coin.'),
    rejectCode: 'next.no_coin_stop',
    idTag: 'stop',
    busyWords: (draft) => `Something else is being sent in ${coinOf(draft.market)} right now. Nothing was sent from here.`,
    unheard: (draft) => ({
      result: 'unanswered',
      words: `No answer yet about the stop on your ${coinOf(draft.market)}. Look at it before you set it again.`,
    }),
    async sendOnce({ draft, owner, judged, write, answered, askUncertain }) {
      const { market } = draft;
      const coin = coinOf(market);
      const read = await answered(() => venue().spotOrders(owner));
      if (!read.ok) return refused(refusedAs(read));
      const old = read.data.orders.filter((one) => one.symbol === market && stands(one));
      if (old.some(tied))
        return refused(
          refusal('next.tied_stop', `A pair of a stop and a target was set in ${coin} meanwhile. Nothing was sent. Review it again.`),
        );
      const firing = old.find((one) => one.status === 'firing');
      if (firing)
        return refused(
          refusal(
            'next.stop_over',
            `The stop in ${coin} at ${shown(canonical(firing.triggerPrice!))} is over already: its price was reached. Look at your ${coin}.`,
          ),
        );
      if (!sameStops(judged.seen, old))
        return refused(refusal('next.stop_changed', 'Your stops changed since this review. Nothing was sent. Review them again.'));
      return write(async () => {
        /** Once an answer was lost, a refusal of the next try proves nothing about the first one: the service's list decides. */
        const heard: HeardFn = async (ask, shows) => {
          const { last, doubt } = await askUncertain(ask);
          if (last.ok) return { row: last.data };
          if (!doubt) return { no: last };
          const now = await answered(() => venue().spotOrders(owner));
          const row = now.ok ? shows(now.data.orders) : undefined;
          return row ? { row } : 'nothing';
        };
        return judged.at === null
          ? takeAway({ owner, old, coin, heard })
          : set({ owner, market, coin, old, at: judged.at, size: judged.size, heard });
      });
    },
  });
}
export type CoinStops = ReturnType<typeof createCoinStops>;
/** For what a list shows: the sum of what these sell, never more than there is. */
export const sells = (rows: readonly StopRow[], has: Scaled): Scaled => {
  const sum = rows.reduce((all, one) => add(all, dec(one.quantity) ?? ZERO), ZERO);
  return sum < has ? sum : has;
};
