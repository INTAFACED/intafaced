/**
 * The one way to an account. It reads what everybody can see about the one address this person pasted, once, and closes the line. Only this
 * file may load the app's reader of public accounts (held by tooling/ci/boundary-scan.mjs), and the reader itself can
 * ask nothing but its closed list of questions.
 */
import { cmp } from '../../customer/src/next/base/dec';
import type { WorstDayMove } from '../../customer/src/next/base/worst-day';
import type { Reading } from '../../customer/src/next/night';
import { text } from '../../customer/src/next/night/sums';
import { Exchange, worstDayOf, yearOf } from '../../customer/src/next/public/exchange';
import { follow } from '../../customer/src/next/public/live';
import { openIn } from './engine/account';
import type { Compare } from './engine/compare';
import type { Notes } from './notes';

export interface Seen {
  readonly compare: Compare;
  /** The worst day in the past year of each coin that was asked for. Missing: it couldn't be read, or not yet. */
  readonly worstDays: ReadonlyMap<string, WorstDayMove>;
  /** One of them was asked for and didn't come. */
  readonly failed: boolean;
}
/** It refuses when a part of the account never came, and never fills a gap. */
export type Look = (address: string, notes: Notes, compareOf: (reading: Reading) => Compare) => Promise<Seen>;

const AGAIN = 300_000;
const LISTEN = 250;
const ON_ITS_WAY = 1_500;
/** The sentence has its own words for a history that doesn't come. */
const HISTORY_MOST = 5_000;
/** Each answer says which one is worth asking for next. One that takes longer isn't waited for. */
const HISTORY_NEXT = 750;
/** So many histories in one look. Somebody with more trades gets the rest with the next ones, and enough of the minute is left to ask again. */
const HISTORIES = 4;

export const look: Look = async (address, notes, compareOf) => {
  const exchange = new Exchange({ thrift: notes });
  const source = follow(exchange, address);
  let done = () => {};
  try {
    const reading = await new Promise<Reading>((take, no) => {
      const see = () => {
        const now = source.read();
        if (notes.short === 'busy') no(new Error('busy'));
        // What was asked before the minute was used up is on its way, and the next look goes on from it.
        else if (notes.short === 'minute') setTimeout(() => no(new Error('minute')), ON_ITS_WAY);
        else if (typeof now !== 'string') take(now);
        else if (now !== 'reading' && now !== 'reading again') no(new Error(now));
      };
      const off = source.onNews(see);
      const every = setInterval(see, LISTEN);
      done = () => {
        off();
        clearInterval(every);
      };
    });
    const compare = compareOf(reading);
    const days = await worstDaysOf(exchange, notes, reading, compare);
    if (notes.short === 'busy') throw new Error('busy');
    return { compare, ...days };
  } finally {
    done();
    source.close();
    exchange.reader.close();
  }
};

/** One after the other, the one that is most likely to be named first, until none of the rest can change the answer. */
async function worstDaysOf(exchange: Exchange, notes: Notes, reading: Reading, compare: Compare): Promise<Omit<Seen, 'compare'>> {
  const have = new Map<string, WorstDayMove>();
  const stale: string[] = [];
  for (const { coin } of openIn(reading.account)) {
    const { move, again } = keptOf(notes, reading, coin);
    if (move !== null) have.set(coin, move);
    if (move !== null && again && compare.coins.includes(coin)) stale.push(coin);
  }
  const asked = new Set<string>();
  const until = Date.now() + HISTORY_MOST;
  const under: Promise<void>[] = [];
  while (asked.size < HISTORIES && notes.short === null && Date.now() < until) {
    const coin = compare.next(have, asked) ?? stale.find((one) => !asked.has(one));
    if (coin === undefined) break;
    asked.add(coin);
    const one = freshOf(exchange, notes, reading, coin, until).then((move) => {
      if (move !== null) have.set(coin, move);
    });
    // Not sent, because the minute is used up. That is no failure of the exchange.
    if (notes.short !== null) asked.delete(coin);
    under.push(one);
    await Promise.race([one, new Promise((go) => setTimeout(go, HISTORY_NEXT))]);
  }
  await Promise.all(under);
  return { worstDays: have, failed: [...asked].some((coin) => !have.has(coin)) };
}

function keptOf(notes: Notes, { look }: Reading, coin: string): { move: WorstDayMove | null; again: boolean } {
  const { at, move: kept } = notes.worstDay(coin) ?? { at: 0, move: null };
  const today = look.live(coin)?.change ?? null;
  // Today may be the worst one. Then it is read again, as often as the app does.
  const was = today === null || kept === null ? null : today < 0n ? kept.down : kept.up;
  const isWorse = today !== null && was !== null && cmp(text(today < 0n ? -today : today), was) > 0;
  return { move: kept, again: kept === null || (isWorse && look.now - at >= AGAIN) };
}

async function freshOf({ reader }: Exchange, notes: Notes, { look }: Reading, coin: string, until: number): Promise<WorstDayMove | null> {
  let late: NodeJS.Timeout | undefined;
  try {
    const days = await Promise.race([
      reader.candles(yearOf(coin, look.now)),
      new Promise<never>((_, no) => {
        late = setTimeout(() => no(new Error('no history')), until - Date.now());
      }),
    ]);
    const move = worstDayOf(days, look.now);
    notes.keepWorstDay(coin, move);
    return move;
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}
