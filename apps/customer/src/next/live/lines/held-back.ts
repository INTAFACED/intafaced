/**
 * After a day at its limit, or a "done" (`held`): an order that only that rule of the person's own kept from leaving, and how much further the price has
 * gone against that order since.
 *
 * It compares two prices, like the sentence about a stop (`sold.ts`), and never says what the trade would have brought. Where the price hasn't gone
 * against the order, it says nothing: nobody hears from the app that their own limit cost them something.
 *
 * The browser keeps the newest such order alone, for this person and account. The same order tried again keeps the price of the first try.
 */
import type { VenueFill } from '../../../features/trade/plain';
import { dec, str, sub, times, ZERO } from '../../../data/decimal';
import { centsDown, usd } from '../../base/cents.ts';
import { price } from '../../base/format.ts';
import { heldBy, type HeldBy } from '../../base/held-by.ts';
import type { Dec, Draft, Known, Live, Market, MarketId, Preview, Quote, Refused, Reviewed, Side, Time } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import { metIn, type Count, type DayLoss, type Pause } from '../rest/met';
import { derive, has, type Answer, type Get } from '../store.ts';
import type { KeptValue } from './live.ts';
import { TOLD_FOR_MS } from './sold.ts';

export interface HeldBack {
  readonly rule: HeldBy;
  /** What was asked for, without the stop, which moves along with the price. The same again is the same order. */
  readonly asked: string;
  readonly market: MarketId;
  readonly side: Side;
  readonly size: Dec;
  /** The price then. For a limit that the price hadn't reached: the limit. */
  readonly price: Dec;
  readonly at: Time;
}

export interface Views {
  readonly loss: DayLoss;
  readonly pause: Pause;
  readonly count: Count;
}
export interface HeldBackDeps {
  readonly kept: KeptValue<HeldBack | null>;
  /** What the order would do now, with everything that is in its way. */
  readonly preview: (draft: Draft) => Preview;
  /** The person's own rules as our service told them. Null: one of them isn't read. */
  readonly rules: () => Views | null;
  readonly fills: (get: Get) => Answer<readonly VenueFill[]>;
  readonly quote: (market: MarketId) => Live<Quote>;
  readonly markets: Live<readonly Market[]>;
  /** Whose account this is now. Null: nobody's. */
  readonly whose: () => string | null;
  readonly now?: () => Time;
}

type Plain = Extract<Draft, { do: 'open' }>;
/** One order for a perpetual that opens something at one price, at once or from now on. What waits for a moment or comes in parts has no such price. */
const isPlain = (draft: Draft): draft is Plain =>
  draft.do === 'open' &&
  /-PERP$/i.test(draft.market) &&
  !draft.wait &&
  !draft.spread &&
  !draft.when &&
  !draft.closesOnly &&
  (draft.kind === 'market' || draft.lasts === undefined || draft.lasts === 'rests' || draft.lasts === 'maker only');

/** Whether this rule is met for certain, and no other one of theirs is in the way as well. */
function alone(rule: HeldBy, { loss, pause, count }: Views, told: boolean, now: Time): boolean {
  // While the loss can't be read the limit holds too, and then nobody knows that it was reached.
  if (rule === 'dayLoss' && !told && loss.today?.reached !== true && (loss.today?.loss ?? null) === null) return false;
  return metIn({ loss: null, pause: { ...pause, held: null }, count }, now)?.holds !== true;
}

/** The price its difference is counted from. A limit that the price hadn't reached counts from its own, so only once the price has gone past it. */
function startOf({ side, kind, price: limit }: Plain, mark: Dec): Dec | null {
  const [now, own] = [dec(mark), kind === 'limit' && limit !== undefined ? dec(limit) : null];
  if (now === null || now <= ZERO) return null;
  if (kind === 'market') return mark;
  if (own === null || own <= ZERO) return null;
  return str(side === 'long' ? (own < now ? own : now) : own > now ? own : now);
}

/** What the order comes to less now than then, or more for a short, rounded down to a cent. Null: it doesn't, or there is no price. */
function against({ side, size, price: then }: HeldBack, mark: Dec | null): Dec | null {
  const [now, amount, from] = [mark === null ? null : dec(mark), dec(size), dec(then)];
  if (now === null || now <= ZERO || amount === null || amount <= ZERO || from === null || from <= ZERO) return null;
  const by = centsDown(times(amount, side === 'short' ? sub(now, from) : sub(from, now)));
  return by > ZERO ? str(by) : null;
}

export function heldLine(held: HeldBack, mark: Dec | null, market: Pick<Market, 'base' | 'priceStep'> | null): Line | null {
  const by = against(held, mark);
  if (by === null || mark === null || market === null) return null;
  const { rule, side, size, price: then, at } = held;
  const worth = usd(str(centsDown(times(dec(size)!, dec(then)!))));
  const order = `${market.base} ${side} of ${worth} at $${price(then, market.priceStep(then))}`;
  const less = side === 'short' ? `sells for ${usd(by)} more` : `costs ${usd(by)} less`;
  const what = rule === 'done' ? `You were done for now, so your ${order} didn’t go out.` : `Your daily limit held back your ${order}.`;
  return {
    id: `held:${at}`,
    moment: 'held',
    words: `${what} The price is now $${price(mark, market.priceStep(mark))}: the same size ${less}.`,
    button: 'OK',
    press: { open: 'dismiss' },
    stake: by,
    until: at + TOLD_FOR_MS,
    figures: [
      { name: 'price then', amount: then, unit: 'price' },
      { name: 'price now', amount: mark, unit: 'price' },
      { name: 'size', amount: size, unit: 'size' },
      { name: side === 'short' ? 'sells for more now' : 'costs less now', amount: by, unit: 'USDC' },
    ],
    market: held.market,
    side,
  };
}

export interface HeldBackPart {
  /**
   * They pressed to send this. It is kept only if it was complete and one rule of their own was all that stood in its way. `answer`: what its review
   * says, since our service can know of the rule before the app does.
   */
  tried(draft: Draft, answer?: Promise<Reviewed | Refused>): void;
  /** Our service turned it down at the last step, with this code. */
  refused(draft: Draft, code: string): void;
  readonly line: Live<Line | null>;
}
const NOTHING: Known<Line | null> = { is: 'known', value: null, at: 0 };

export function createHeldBack({ kept, preview, rules, fills, quote, markets, whose, now = Date.now }: HeldBackDeps): HeldBackPart {
  const last = (read: Known<HeldBack | null>, at: Time): HeldBack | null => {
    const one = 'value' in read ? read.value : null;
    return one && at - one.at < TOLD_FOR_MS ? one : null;
  };
  const keep = (draft: Draft, code?: string): void => {
    if (!isPlain(draft)) return;
    const seen = preview(draft);
    const inTheWay = seen.problems.filter((one) => one.weight === 'stops');
    const [first, ...others] = new Set(inTheWay.length ? inTheWay.map((one) => one.code) : [code]);
    const rule = others.length ? null : heldBy(first);
    // Where the market counts in another dollar coin, the amounts aren't exact dollars.
    if (!rule || !seen.size || seen.rate !== undefined) return;
    const views = rules();
    if (!views || !alone(rule, views, inTheWay.length === 0, now())) return;
    const priced = quote(draft.market).read();
    const from = priced.is === 'known' ? startOf(draft, priced.value.mark) : null;
    const size = dec(seen.size);
    if (from === null || size === null || size <= ZERO) return;
    const asked = JSON.stringify([rule, draft.market, draft.side, draft.kind, draft.kind === 'limit' ? draft.price : null, draft.size]);
    if (last(kept.read(), now())?.asked === asked) return;
    kept.set({ rule, asked, market: draft.market, side: draft.side, size: seen.size, price: from, at: now() });
  };
  return {
    tried(draft, answer) {
      keep(draft);
      const by = whose();
      void answer?.then(
        (now) => {
          if ('refused' in now && by !== null && whose() === by) keep(draft, now.refused);
        },
        () => undefined,
      );
    },
    refused: keep,
    line: derive((get): Known<Line | null> => {
      const held = last(get(kept), now());
      if (!held) return NOTHING;
      const read = fills(get);
      // Whoever went in the same way later has that trade: then nothing was held back. Without the whole list nobody can say.
      const into = held.side === 'short' ? 'sell' : 'buy';
      if (!has(read) || read.late) return NOTHING;
      if (read.value.some((one) => one.symbol === held.market && one.side === into && Date.parse(one.filledAt) >= held.at)) return NOTHING;
      const [one, listed] = [get(quote(held.market)), get(markets)];
      const market = 'value' in listed ? (listed.value.find((row) => row.id === held.market) ?? null) : null;
      return { is: 'known', value: heldLine(held, one.is === 'known' ? one.value.mark : null, market), at: held.at };
    }),
  };
}
