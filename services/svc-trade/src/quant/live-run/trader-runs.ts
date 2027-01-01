/**
 * A run that follows a trader: what it has to do now, worked out from what it holds and from what svc-follow says it should hold. It reads nothing,
 * keeps nothing and sends nothing. Whoever carries it out does one step, waits for what became of it, and asks again with what is held then.
 *
 * What nobody can know closes a position and never opens one.
 */
import { compare, formatAmount, isNegative, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';

/** What svc-follow said: how much to hold of each market. Below zero: a short. */
export interface TraderWants {
  readonly followId: string;
  /** Everything the trader did up to then is in it, by the exchange's time. */
  readonly asOfMs: number;
  readonly wants: readonly {
    readonly symbol: string;
    readonly size: Amount;
    /** The trader's own trade behind it. */
    readonly id: string;
    /** From then on, by the exchange's time, it only makes a position smaller. */
    readonly opensUntilMs: number;
    /** Why it isn't the trader's part of it. */
    readonly why: string | null;
  }[];
  /** It can't go on, in words for its person. */
  readonly over: string | null;
}

export interface TraderRunNow {
  readonly followId: string;
  readonly nowMs: number;
  /** Everything the run holds, once no order of its own is on its way. Below zero: a short. */
  readonly held: ReadonlyMap<string, Amount>;
  /** The last answer that fitted. Null: there was none yet. */
  readonly says: TraderWants | null;
  /** The first question that nobody has answered with anything new. The silence counts from here: before it nobody had asked. 0: there is none. */
  readonly askedMs: number;
  /** The trades of theirs that were answered already: something was opened for them, or a reason was noted why not. */
  readonly answered: ReadonlySet<string>;
  readonly markets: readonly string[];
  /** The smallest order the exchange takes in a market and its price now. Null: not known, and then the exchange itself decides. */
  readonly smallest: (symbol: string) => { readonly dollars: Amount; readonly price: Amount } | null;
}

export type TraderStep =
  /** Only ever makes a position smaller. `isAll`: nothing of it stays. */
  | {
      readonly does: 'close';
      readonly symbol: string;
      readonly side: 'buy' | 'sell';
      readonly size: Amount;
      readonly isAll: boolean;
      readonly id: string;
    }
  /** Opens or adds, with a stop of its own and inside every limit of the run. `id` allows one order. */
  | {
      readonly does: 'open';
      readonly symbol: string;
      readonly side: 'buy' | 'sell';
      readonly size: Amount;
      readonly id: string;
      readonly untilMs: number;
    }
  /** Nothing is sent for this trade of theirs, now or later. */
  | { readonly does: 'skip'; readonly symbol: string; readonly id: string; readonly why: string }
  /** The run is over: everything it holds is closed and nothing opens any more. */
  | { readonly does: 'end'; readonly why: 'trader_over' | 'trader_unread'; readonly words: string };

/** An answer older than this opens nothing: they may have closed since. */
export const OPENS_BY_MS = 60_000;
/** For so long nobody knows what they do, with something open: a way out may have been missed, so all of it goes. */
export const UNREAD_MS = 5 * 60_000;

export const UNREAD_WORDS =
  'We couldn’t read the trader’s account for five minutes. They may have closed since then, so your positions were closed and the copy ended.';

const sizeOf = (amount: Amount): Amount => (isNegative(amount) ? sub(ZERO, amount) : amount);
const isTurn = (from: Amount, to: Amount): boolean => from !== ZERO && to !== ZERO && isNegative(from) !== isNegative(to);

/**
 * Null: it doesn't fit the question, and then it counts as no answer at all. A market that is held and isn't in it is unknown, and never a zero.
 */
export function fitting(says: TraderWants, asked: Pick<TraderRunNow, 'followId' | 'held'>): TraderWants | null {
  const told = new Set(says.wants.map(({ symbol }) => symbol));
  const isWhole = told.size === says.wants.length && [...asked.held].every(([symbol, size]) => size === ZERO || told.has(symbol));
  return says.followId === asked.followId && isWhole ? says : null;
}

/** What to do now, in this order: ways out first, then what opens, the trader's oldest trade first. Empty: it holds what it should. */
export function traderSteps(run: TraderRunNow): readonly TraderStep[] {
  const { says, held, nowMs, answered } = run;
  const isOpen = [...held.values()].some((size) => size !== ZERO);
  if (says?.over) return [{ does: 'end', why: 'trader_over', words: says.over }];
  if (isOpen && nowMs - Math.max(says?.asOfMs ?? 0, run.askedMs) >= UNREAD_MS)
    return [{ does: 'end', why: 'trader_unread', words: UNREAD_WORDS }];
  if (!says) return [];
  const [out, less, more]: [TraderStep[], TraderStep[], { readonly untilMs: number; readonly step: TraderStep }[]] = [[], [], []];
  for (const { symbol, size: want, id, opensUntilMs } of says.wants) {
    const has = held.get(symbol) ?? ZERO;
    if (want === has) continue;
    const isBigger = compare(sizeOf(want), sizeOf(has)) > 0;
    // One order never turns a position: the old one goes first, whatever becomes of the new one.
    const closes = want === ZERO || isTurn(has, want) ? sizeOf(has) : isBigger ? ZERO : sub(sizeOf(has), sizeOf(want));
    if (closes !== ZERO) {
      const isAll = closes === sizeOf(has);
      // The exchange takes less than its smallest order only for all of a position. So this little stays until the next trade of theirs.
      if (!isAll && isTooSmall(run, symbol, closes)) {
        if (!answered.has(id))
          less.push({ does: 'skip', symbol, id, why: 'what they took off is less than the smallest order of this market' });
        continue;
      }
      (isAll ? out : less).push({ does: 'close', symbol, side: isNegative(has) ? 'buy' : 'sell', size: closes, isAll, id });
      continue;
    }
    if (answered.has(id)) continue;
    const size = sub(sizeOf(want), sizeOf(has));
    const skip = (why: string): number => more.push({ untilMs: opensUntilMs, step: { does: 'skip', symbol, id, why } });
    if (nowMs >= opensUntilMs) skip('too long after their trade');
    else if (!run.markets.includes(symbol)) skip(`${symbol} isn't one of the markets you allowed for it`);
    else if (isTooSmall(run, symbol, size)) skip('your part of it is less than the smallest order of this market');
    // It isn't answered by this: a newer reading may still come in time.
    else if (nowMs - says.asOfMs <= OPENS_BY_MS)
      more.push({
        untilMs: opensUntilMs,
        step: { does: 'open', symbol, side: isNegative(want) ? 'sell' : 'buy', size, id, untilMs: opensUntilMs },
      });
  }
  return [...out, ...less, ...more.toSorted((a, b) => a.untilMs - b.untilMs).map(({ step }) => step)];
}

const isTooSmall = ({ smallest }: Pick<TraderRunNow, 'smallest'>, symbol: string, size: Amount): boolean => {
  const market = smallest(symbol);
  return market !== null && compare(mul(size, market.price, 'floor'), market.dollars) < 0;
};

/** For the notes of the run. */
export const stepWords = (step: TraderStep): string =>
  step.does === 'end'
    ? step.words
    : step.does === 'skip'
      ? `${step.symbol}: not copied, ${step.why}.`
      : `${step.symbol}: ${step.does === 'open' ? 'opens' : step.isAll ? 'closes all of' : 'closes'} ${formatAmount(step.size)}.`;
