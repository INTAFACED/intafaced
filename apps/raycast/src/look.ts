/**
 * The one way to an account. It reads what everybody can see about the one address this person pasted, once, and closes the line. Only this
 * file may load the app's reader of public accounts (held by tooling/ci/boundary-scan.mjs), and the reader itself can
 * ask nothing but its closed list of questions.
 */
import { cmp } from '../../customer/src/next/base/dec';
import { worstDayFromBars, type WorstDayMove } from '../../customer/src/next/base/worst-day';
import type { Reading } from '../../customer/src/next/night';
import { text } from '../../customer/src/next/night/sums';
import { Exchange } from '../../customer/src/next/public/exchange';
import { follow } from '../../customer/src/next/public/live';
import type { Notes } from './notes';

export interface Seen {
  readonly reading: Reading;
  /** The worst day of the primary coin that was asked for, in the past year. Null: nobody asked, or it couldn't be read. */
  readonly worstDay: WorstDayMove | null;
  /** Worst day for every bare coin that shares the same money, when requested. */
  readonly worstDays?: Readonly<Record<string, WorstDayMove>>;
}
/** It refuses when a part of the account never came, and never fills a gap. */
export type Look = (address: string, notes: Notes, coinOf: (reading: Reading) => string | readonly string[] | null) => Promise<Seen>;

const AGAIN = 300_000;
const YEAR = 365 * 86_400_000;
const LISTEN = 250;
const ON_ITS_WAY = 1_500;
/** The sentence has its own words for a history that doesn't come. */
const HISTORY_MOST = 5_000;

export const look: Look = async (address, notes, coinOf) => {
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
    const wanted = coinOf(reading);
    const coins = wanted === null ? [] : typeof wanted === 'string' ? [wanted] : [...new Set(wanted)];
    const worstDays: Record<string, WorstDayMove> = {};
    for (const coin of coins) {
      const move = await worstDayOf(exchange, notes, reading, coin);
      if (move !== null) worstDays[coin] = move;
    }
    const worstDay = coins.length > 0 ? (worstDays[coins[0]!] ?? null) : null;
    if (notes.short === 'busy') throw new Error('busy');
    return { reading, worstDay, ...(Object.keys(worstDays).length > 0 ? { worstDays } : {}) };
  } finally {
    done();
    source.close();
    exchange.reader.close();
  }
};

async function worstDayOf({ reader }: Exchange, notes: Notes, { look }: Reading, coin: string): Promise<WorstDayMove | null> {
  const { at, move: kept } = notes.worstDay(coin) ?? { at: 0, move: null };
  const today = look.live(coin)?.change ?? null;
  // Today may be the worst one. Then it is read again, as often as the app does.
  const was = today === null || kept === null ? null : today < 0n ? kept.down : kept.up;
  const isWorse = today !== null && was !== null && cmp(text(today < 0n ? -today : today), was) > 0;
  if (kept !== null && (!isWorse || look.now - at < AGAIN)) return kept;
  let late: NodeJS.Timeout | undefined;
  try {
    const days = await Promise.race([
      reader.candles({ coin, length: '1d', fromMs: look.now - YEAR, toMs: look.now }),
      new Promise<never>((_, no) => {
        late = setTimeout(() => no(new Error('no history')), HISTORY_MOST);
      }),
    ]);
    const bars = days.map(({ openMs, open, high, low, close }) => ({
      t: openMs,
      open: text(open),
      high: text(high),
      low: text(low),
      close: text(close),
    }));
    const move = worstDayFromBars(bars, look.now);
    notes.keepWorstDay(coin, move);
    return move;
  } catch {
    return kept;
  } finally {
    clearTimeout(late);
  }
}
